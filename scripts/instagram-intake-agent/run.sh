#!/bin/bash
# Daily BA Eventos Instagram intake on the MacBook Pro, run by the LaunchAgent com.hanif.ba-events-intake at 09:00.
# One run is several short, fresh headless Pi sessions in the dedicated intake checkout, each following one phase
# of prompt.md (the runbook's daily procedure): collect, then review batches while posts are pending and each batch
# makes progress, then venues, then report. Phases share a per-day notes file; the report phase writes the Slack
# exception report to a file, which goes to #alerts unless it is exactly NOTHING TO REPORT. A model's stdout is never
# the report. Review sessions list the observations they leave pending in a per-run deferral file, and later
# batches skip them. Every collect, review, and venues session writes a completion note to its own .done file.
# A failed phase, a missing phase or completion note, a failed pending count, or a missing report raises
# pro/ba-events-intake on the VPS's shared alert list, naming what failed; a good run clears it.
# The report phase also writes the fixes for Hermes (tool bugs and verified catalog errors the operator can't fix)
# to a per-run fixes file. When it isn't empty, run.sh raises the separate key pro/ba-events-intake/fixes, whose
# Hermes triage fixes them; otherwise it resolves that key quietly. The fixes key never fails the run, and a run
# without a report leaves it alone.
# State lives in ~/agents/ba-events-intake: memory.md (the agent's notes between runs), runs/ (logs, notes and
# reports, disposable) and sessions/ (Pi session files, which are kept).
# When the VPS can't be reached, alerts and the report are retried for about 20 minutes and then queued in
# $state/outbox for the next run (see `send`).
# Overrides: INTAKE_CHECKOUT, INTAKE_STATE, INTAKE_NO_POST=1 (log instead of posting or alerting; for tests and
# dry runs), INTAKE_MODEL, INTAKE_THINKING, INTAKE_POST_BUDGET_SECONDS, INTAKE_POST_BACKOFF_SECONDS, and the budgets below.
set -uo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

checkout="${INTAKE_CHECKOUT:-$HOME/projects/ba-events-instagram-intake}"
prompt="$checkout/scripts/instagram-intake-agent/prompt.md"
state="${INTAKE_STATE:-$HOME/agents/ba-events-intake}"
channel="C0CG3EGKKP1" # #alerts, including when replaying old outbox items
alert_key="pro/ba-events-intake"
model="${INTAKE_MODEL:-openai/gpt-6.2-sol}"
thinking="${INTAKE_THINKING:-medium}"
total_min="${INTAKE_TOTAL_MINUTES:-300}"     # the whole run
session_min="${INTAKE_SESSION_MINUTES:-45}"  # each collect, review and venues session
report_min="${INTAKE_REPORT_MINUTES:-20}"    # the report session
batch="${INTAKE_BATCH:-30}"                  # observations per review session
max_batches="${INTAKE_MAX_BATCHES:-25}"
workers="${INTAKE_WORKERS:-2}"               # parallel source-sharded review workers
triage_enabled="${INTAKE_TRIAGE:-1}"         # conservative caption-first triage before review
# Pi's scheduler tools (schedule_task, list_/cancel_/manage_scheduled_task) are excluded: a reminder that fired
# after the summary once replaced the report.
exclude='ask_user_question,herdr_*,computer_use_*,mcp__cua_repl__*,*schedule*'

day=$(TZ=America/Argentina/Buenos_Aires date +%F)
mkdir -p "$state/runs" "$state/sessions"
log="$state/runs/$day.log"
notes="$state/runs/$day.notes.md"
report="$state/runs/$day.report.md"
fixes="$state/runs/$day.fixes.md" # the report phase's fix list for Hermes, one item per line
deferred="$state/runs/$day.deferred" # observation IDs review sessions left pending this run, one per line
touch "$state/memory.md" "$notes"
: >"$deferred" # every run (and so every day) gives stuck observations one fresh attempt
started=$(date +%s)
failed="" # phases and raw reasons, for the last line of the alert
steps=""  # plain names, for the alert headline

# No lock file: launchd never starts a job while its previous run is still going, and manual runs go through
# `launchctl kickstart`. A lock left behind by a killed run would silently stop every later run.

# Delivery to the VPS (alerts and Slack) goes through `send`, which puts every message in $outbox first and then drains
# the outbox strictly oldest first, so nothing newer goes out while an older message waits. Each ssh attempt is cut off
# after INTAKE_SSH_SECONDS (120); an attempt that can't reach the VPS (exit 255) or is cut off is retried with backoff
# until about 20 minutes of wall time (INTAKE_POST_BUDGET_SECONDS, shared by the whole run) have gone to delivery.
# Whatever is still queued goes out at the start of the next run, oldest first, with a line saying it was delayed and
# from which run. A remote refusal (Slack's ok:false, a failed alert command) is not retried: it moves to
# $outbox/refused. A retry after an ambiguous failure can post a message twice; a duplicate beats a lost report.
# Posting problems never fail the run; only a refused report does, as before.
outbox="$state/outbox"
post_budget="${INTAKE_POST_BUDGET_SECONDS:-1200}"
post_delay="${INTAKE_POST_BACKOFF_SECONDS:-30}"
ssh_limit="${INTAKE_SSH_SECONDS:-120}"
post_spent=0 # seconds of wall time spent delivering, attempts and sleeps
queued=0
slack_cmd='f=$(mktemp); cat >"$f"; python3 -I ~/.hermes/skills/productivity/slack-workspace/scripts/slack_api.py chat.postMessage "@file=$f"; rm -f "$f"'

bounded_ssh() { # bounded_ssh <input file> <remote command>: ssh's output, cut off after $ssh_limit seconds (then 255)
  # launchd's PATH has no `timeout` on macOS, so a background watcher kills the attempt. Output goes through a file, so
  # nothing the killed attempt left running can hold the caller's $(...) open.
  local pid watcher rc out
  out=$(mktemp)
  ssh -o BatchMode=yes -o ConnectTimeout=20 hetzner "$2" <"$1" >"$out" & pid=$!
  ( trap 'kill $sleeper 2>/dev/null; exit 0' TERM
    sleep "$ssh_limit" & sleeper=$!; wait "$sleeper"
    pkill -TERM -P "$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null && echo "ssh cut off after ${ssh_limit}s" >>"$log" ) </dev/null >/dev/null 2>&1 & watcher=$!
  wait "$pid"; rc=$?
  kill -TERM "$watcher" 2>/dev/null; wait "$watcher" 2>/dev/null
  cat "$out"; rm -f "$out"
  [ "$rc" -ge 128 ] && rc=255 # killed by a signal: treat as unreachable
  return "$rc"
}

deliver() { # deliver <item> [delayed]: one attempt; returns 255 when the VPS wasn't reached and 1 when it refused
  local kind from cmd body input out rc
  kind=$(sed -n 1p "$1"); from=$(sed -n 2p "$1"); cmd=$(sed -n 3p "$1"); body=$(tail -n +4 "$1")
  if [ -n "${2:-}" ] && [ -n "$body" ]; then
    if [ "$kind" = slack ]; then
      body="$body

⏳ Delayed from the ${from%% *} run (couldn't reach the server earlier)."
    else
      # Keep the alert verdict first, including when this is a replay.
      body="$body · Delayed from the ${from%% *} intake run."
    fi
  fi
  input=$(mktemp)
  if [ "$kind" = slack ]; then
    python3 -I -c 'import json,sys; print(json.dumps({"channel": sys.argv[1], "text": sys.argv[2], "unfurl_links": False}))' "$channel" "$body" >"$input"
  elif [ -n "$body" ]; then printf '%s\n' "$body" >"$input"; fi
  out=$(bounded_ssh "$input" "$cmd" 2>>"$log"); rc=$?
  rm -f "$input"
  [ -n "$out" ] && printf '%s\n' "$out" >>"$log"
  [ "$rc" -eq 255 ] && return 255
  if [ "$kind" = slack ]; then
    printf '%s' "$out" | python3 -I -c 'import json,sys; d=json.load(sys.stdin); print("slack", d.get("ok"), d.get("error") or d.get("ts")); sys.exit(0 if d.get("ok") else 1)' >>"$log" 2>&1 || return 1
  fi
  return "$rc"
}

enqueue() { # enqueue <kind> <remote command> [text]: add a message to the outbox; sets $enqueued to its path
  local tmp item
  enqueued=""
  mkdir -p "$outbox" || return 1
  tmp=$(mktemp "$outbox/.new.XXXXXX") || return 1
  printf '%s\n%s\n%s\n' "$1" "$day $started" "$2" >"$tmp" # line 2: the run's day and start, to tell later runs' messages apart
  [ -n "${3:-}" ] && printf '%s\n' "$3" >>"$tmp"
  queued=$(( queued + 1 ))
  item="$outbox/$(date -u +%Y%m%dT%H%M%SZ)-$$-$(printf %04d "$queued")"
  mv "$tmp" "$item" && enqueued="$item"
}

drain() { # drain [mine]: deliver queued messages strictly oldest first. Returns 1 when `mine` (the caller's item) was
  # refused, 2 when the VPS stopped taking messages before it, and 0 otherwise.
  local item rc delay="$post_delay" t0 mark
  for item in "$outbox"/*; do
    [ -f "$item" ] || continue
    while :; do
      # Budget spent: leave everything queued for the next run rather than spend up to $ssh_limit more per message.
      if [ "$post_spent" -ge "$post_budget" ]; then echo "delivery budget spent; $(ls "$outbox" | grep -vc '^refused$') message(s) stay queued" >>"$log"; return 2; fi
      t0=$(date +%s)
      mark=""; [ "$(sed -n 2p "$item")" != "$day $started" ] && mark=delayed
      deliver "$item" $mark; rc=$?
      post_spent=$(( post_spent + $(date +%s) - t0 ))
      [ "$rc" -eq 255 ] || break
      if [ "$delay" -le 0 ] || [ $(( post_spent + delay )) -gt "$post_budget" ]; then
        echo "VPS unreachable; $(ls "$outbox" | grep -vc '^refused$') message(s) stay queued in $outbox" >>"$log"
        return 2
      fi
      echo "VPS unreachable; retrying in ${delay}s" >>"$log"
      sleep "$delay"; post_spent=$(( post_spent + delay ))
      delay=$(( delay * 2 > 300 ? 300 : delay * 2 ))
    done
    if [ "$rc" -eq 0 ]; then echo "delivered $(basename "$item")" >>"$log"; rm -f "$item"
    else
      mkdir -p "$outbox/refused"; mv "$item" "$outbox/refused/"; echo "message $(basename "$item") refused; kept in $outbox/refused" >>"$log"
      [ "$item" = "${1:-}" ] && return 1
    fi
  done
  return 0
}

send() { # send slack|ssh <remote command> [text]: 0 delivered, 1 refused, 2 queued, 3 could not queue
  enqueue "$@" || { echo "could not queue a message in $outbox" >>"$log"; return 3; }
  drain "$enqueued"
}

vps_alert() { # vps_alert raise|resolve [text]
  if [ "${INTAKE_NO_POST:-}" = 1 ]; then echo "no-post: alert $1 ${2:-}" >>"$log"; return 0; fi
  if [ "$1" = raise ]; then
    send ssh "~/.local/bin/alert raise $alert_key --title 'BA Eventos intake' --text-file /dev/stdin --workdir /home/hanif/projects/ba-events" "$2"
  else
    send ssh "~/.local/bin/alert resolve $alert_key" || true
  fi
}

fix_alert() { # raise pro/ba-events-intake/fixes with the fix list, or resolve it quietly; never fails the run.
  # A raise on a key that is still open only replies in its thread, so a changed list ("updated") queues triage again
  # with --re-triage (or --auto fallback), which respects triage's rate limits. The fingerprint hashes the sorted, trimmed
  # items, so the same list stays quiet across days and a change in any digit (a street number, an error code) still counts.
  local key="$alert_key/fixes" text fp count heading rc
  if [ -z "$(tr -d '[:space:]' <"$fixes" 2>/dev/null)" ]; then
    if [ "${INTAKE_NO_POST:-}" = 1 ]; then echo "no-post: alert resolve $key" >>"$log"; return 0; fi
    send ssh "~/.local/bin/alert resolve $key --quiet" || true
    return 0
  fi
  text=$(python3 -I "$checkout/scripts/instagram-intake-agent/format-fixes-alert.py" "$fixes" 2>>"$log") || text=""
  if [ -z "$text" ]; then
    count=$(sed -e '/^[[:space:]]*$/d' "$fixes" | wc -l | tr -d ' ')
    if [ "$count" -eq 1 ]; then heading="1 fix"; else heading="$count fixes"; fi
    text="⚠️ *BA Eventos daily intake queued $heading for Hermes*. {triage}
Affected events stay held until Hermes fixes the underlying venue or tool issues.
Fixes file: $fixes on the Pro"
  fi
  fp=$(python3 -I -c '
import hashlib, sys
items = sorted({l.strip() for l in open(sys.argv[1]) if l.strip()})
print(hashlib.sha256("\n".join(items).encode()).hexdigest()[:16])' "$fixes") || fp=""
  if [ "${INTAKE_NO_POST:-}" = 1 ]; then echo "no-post: alert raise $key fingerprint=$fp $text" >>"$log"; return 0; fi
  send ssh "out=\$(~/.local/bin/alert raise $key --title 'BA Eventos intake fixes' --manual --re-triage --text-file /dev/stdin --workdir /home/hanif/projects/ba-events${fp:+ --fingerprint $fp}) && echo \"\$out\"" "$text"
  rc=$?
  case "$rc" in 1|3) echo "fix alert failed" >>"$log" ;; esac
  return 0
}

slack_post() { # slack_post <file>: post the file's text to #alerts as the Chipa bot; returns send's status
  if [ "${INTAKE_NO_POST:-}" = 1 ]; then echo "no-post: slack $(wc -c <"$1" | tr -d ' ') bytes" >>"$log"; return 0; fi
  send slack "$slack_cmd" "$(cat "$1")"
}

minutes_left() { echo $(( total_min - ($(date +%s) - started) / 60 )); }

note() { printf '[run.sh %s] %s\n' "$(date -u +%FT%TZ)" "$1" >>"$notes"; }

fail() { # fail <phase> <why>: record a failure for the alert and for the report
  local step
  case "$1" in
    collect) step="collecting posts" ;;
    review|review\ *) step="reviewing posts" ;;
    venues) step="matching new venues" ;;
    report) step="writing the report" ;;
    "pending count") step="checking queued posts" ;;
    *) step="running $1" ;;
  esac
  steps="${steps:+$steps, }$step"
  failed="${failed:+$failed; }$1 ($2)"
  note "$1 failed: $2."
}

ba_time() { TZ=America/Argentina/Buenos_Aires date +%H:%M; }

has_phase_note() { # has_phase_note <phase> <notes file> <first new byte>
  # Read the whole append: grep -q could close the pipe early and fail tail under pipefail.
  tail -c "+$3" "$2" | grep -Ev \
    -e '^[[:space:]]*$' -e "^[[:space:]]*\[$1([[:space:]][^]]*)?\][[:space:]]*$" >/dev/null
}

phase() { # phase <name> <minutes> [batch number] [slice file] [notes override] [deferred override] [export out]
  local name="$1" minutes="$2" label="$1${3:+ $3}" rc first_byte
  local done_file="$state/runs/$day.$name${3:+-$3}.done"
  local slice_file="${4:-}" notes_file="${5:-$notes}" deferred_file="${6:-$deferred}" export_out="${7:-}"
  rm -f "$done_file"
  first_byte=$(( $(wc -c <"$notes_file") + 1 ))
  echo "phase $label start $(date -u +%FT%TZ) limit=${minutes}m" >>"$log"
  INTAKE_PHASE="$name" INTAKE_DAY="$day" INTAKE_BATCH="$batch" INTAKE_MEMORY="$state/memory.md" \
    INTAKE_NOTES="$notes_file" INTAKE_REPORT="$report" INTAKE_FIXES="$fixes" INTAKE_DEFERRED="$deferred_file" \
    INTAKE_DONE="$done_file" INTAKE_SLICE="$slice_file" INTAKE_EXPORT_OUT="$export_out" \
    caffeinate -i timeout --kill-after=120 "${minutes}m" \
    pi -p --approve --model "$model" --thinking "$thinking" --session-dir "$state/sessions" --exclude-tools "$exclude" \
    "Automation run, $name phase: follow the instructions in $prompt for the $name phase exactly. Read that file first." \
    >>"$log" 2>&1
  rc=$?
  echo "phase $label end $(date -u +%FT%TZ) rc=$rc" >>"$log"
  if [ "$rc" -eq 124 ]; then fail "$label" "hit the ${minutes}-minute limit"
  elif [ "$rc" -ne 0 ]; then fail "$label" "exited with code $rc"
  # Pi can exit 0 without finishing (an early stop or a failed context recovery). The report phase is checked
  # through its report file instead.
  elif [ "$name" != report ] && [ -z "$(tr -d '[:space:]' <"$done_file" 2>/dev/null)" ]; then
    fail "$label" "no completion note"; rc=1
  elif [ "$name" != report ] && ! has_phase_note "$name" "$notes_file" "$first_byte"; then
    fail "$label" "no phase note"; rc=1
  fi
  return "$rc"
}

pending_cache="$state/runs/$day.pending.json"

pending_count() { # saves pending JSON to $pending_cache and prints "<eligible> <deferred>".
  # Fails if the CLI or its output fails.
  local out
  out=$(bun run instagram:intake pending 2>>"$log") || return 1
  printf '%s' "$out" >"$pending_cache"
  python3 -I -c '
import json, sys
d = json.load(open(sys.argv[1]))
assert isinstance(d, list)
deferred = {line.strip() for line in open(sys.argv[2]) if line.strip()}
ids = [o["id"] for o in d]
held = sum(1 for i in ids if i in deferred)
print(len(ids) - held, held)' "$pending_cache" "$deferred" 2>>"$log"
}

shard_pending() { # shard_pending <num_workers> <first_batch_num> <prefix>: writes disjoint source-sharded .ids files; prints count written
  python3 -I -c '
import json, sys
pending_path, deferred_path, max_w, batch_size, first_b, prefix = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
rows = json.load(open(pending_path))
deferred = {l.strip() for l in open(deferred_path) if l.strip()}
eligible = [r for r in rows if r["id"] not in deferred]
if not eligible:
    print(0); sys.exit(0)
# Group by source_username (unknown source stays in one group), preserving oldest-first order.
groups = []
by_src = {}
for r in eligible:
    src = r.get("source_username") or "_unknown"
    if src not in by_src:
        by_src[src] = []
        groups.append(by_src[src])
    by_src[src].append(r["id"])
buckets = [[] for _ in range(max_w)]
for g in groups:
    # Pick the bucket with fewest items that still has room below batch_size.
    candidates = [i for i in range(max_w) if len(buckets[i]) < batch_size]
    if not candidates:
        break
    idx = min(candidates, key=lambda i: len(buckets[i]))
    room = batch_size - len(buckets[idx])
    buckets[idx].extend(g[:room])
written = 0
for b in buckets:
    if not b:
        continue
    bnum = first_b + written
    with open(f"{prefix}.{bnum}.ids", "w") as f:
        for oid in b:
            f.write(oid + "\n")
    written += 1
print(written)' "$pending_cache" "$deferred" "$1" "$batch" "$2" "$3" 2>>"$log"
}

run_triage() { # fail-open caption-first pre-filter for obvious recaps/non-events/out-of-scope posts
  [ "$triage_enabled" = 1 ] || return 0
  local out summary
  echo "phase triage start $(date -u +%FT%TZ)" >>"$log"
  if out=$(bun run instagram:intake triage 2>>"$log"); then
    summary=$(printf '%s' "$out" | python3 -I -c '
import json, sys
d = json.load(sys.stdin)
cats = ", ".join(f"{k}={v}" for k, v in sorted((d.get("by_category") or {}).items()))
ev = d.get("evaluated", 0); sk = d.get("skipped", 0); kp = d.get("kept", 0)
bg = d.get("bypassed_guardrail", 0); er = d.get("errors", 0)
suffix = f" ({cats})" if cats else ""
print(f"evaluated={ev} skipped={sk} kept={kp} guardrail={bg} errors={er}{suffix}")' 2>>"$log") || summary="completed"
    echo "phase triage end $(date -u +%FT%TZ) $summary" >>"$log"
    note "Caption triage: $summary."
  else
    echo "phase triage end $(date -u +%FT%TZ) failed (continuing with full review)" >>"$log"
    note "Caption triage failed; continuing with full multimodal review."
  fi
}

# Messages an earlier run couldn't deliver go first, oldest first; an interrupted run's half-written messages join them.
if [ "${INTAKE_NO_POST:-}" != 1 ]; then
  # Named by when they were written, so they take their place in the order.
  mkdir -p "$outbox"
  for tmp in "$outbox"/.new.* "$state"/runs/.send.*; do
    [ -f "$tmp" ] || continue
    if [ -s "$tmp" ]; then
      mv "$tmp" "$outbox/$(python3 -I -c 'import os,sys,time; print(time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(os.path.getmtime(sys.argv[1]))))' "$tmp")-replayed-$(basename "$tmp")"
    else rm -f "$tmp"; fi
  done
  drain
fi
echo "start $(date -u +%FT%TZ) model=$model thinking=$thinking total=${total_min}m session=${session_min}m batch=$batch max_batches=$max_batches workers=$workers triage=$triage_enabled" >>"$log"
cd "$checkout" || {
  vps_alert raise "🚨 *BA Eventos daily intake didn't run* at $(ba_time). {triage}
Its project folder is missing on the Pro, so nothing was collected today. The live site is unaffected, and tomorrow's 09:00 run will fail the same way until it is restored.
$checkout"
  exit 1
}
printf '\n## run.sh: run started at %s\n' "$(date -u +%FT%TZ)" >>"$notes"
rm -f "$fixes" # only this run's fixes are queued

phase collect "$session_min"

# Review in fresh sessions while posts are pending, each wave makes progress, and enough time is left for one
# more review plus venues and report. When multiple sources are pending, up to $workers disjoint source-sharded
# review sessions run concurrently.
# Progress is measured on pending minus deferred: posts a batch deliberately leaves pending don't block newer ones.
batches=0
if counts=$(pending_count); then
  set -- $counts; count=$1; held=$2
  if [ "$count" -gt 0 ]; then
    run_triage
    if counts=$(pending_count); then
      set -- $counts; count=$1; held=$2
    else
      fail "pending count" "bun run instagram:intake pending failed after triage"
      count=0
    fi
  fi
  echo "pending $count deferred $held" >>"$log"
  while [ "$count" -gt 0 ]; do
    if [ "$batches" -ge "$max_batches" ]; then note "Review stopped at the $max_batches-batch cap with $count observations pending."; break; fi
    if [ "$(minutes_left)" -lt $(( 2 * session_min + report_min )) ]; then note "Review stopped for time with $count observations pending."; break; fi
    remaining_batches=$(( max_batches - batches ))
    wave_max="$workers"
    [ "$count" -le "$batch" ] && wave_max=1
    [ "$wave_max" -gt "$remaining_batches" ] && wave_max="$remaining_batches"
    [ "$wave_max" -lt 1 ] && wave_max=1
    slice_prefix="$state/runs/$day.slice"
    if [ "$wave_max" -eq 1 ]; then
      batches=$(( batches + 1 ))
      phase review "$session_min" "$batches"
    else
      wave_n=$(shard_pending "$wave_max" $(( batches + 1 )) "$slice_prefix") || wave_n=1
      if [ "${wave_n:-0}" -le 1 ]; then
        rm -f "$slice_prefix.$(( batches + 1 )).ids"
        batches=$(( batches + 1 ))
        phase review "$session_min" "$batches"
      else
        pids=""
        first_b=$(( batches + 1 ))
        first_byte=$(( $(wc -c <"$notes") + 1 )) # every worker starts with a copy of these notes
        idx=0
        while [ "$idx" -lt "$wave_n" ]; do
          bnum=$(( first_b + idx ))
          sfile="$slice_prefix.$bnum.ids"
          nfile="$state/runs/$day.notes.$bnum.part"
          dfile="$state/runs/$day.deferred.$bnum.part"
          efile="$state/runs/$day.export.$bnum.json"
          rm -f "$state/runs/$day.review-$bnum.done"
          cp "$notes" "$nfile" 2>/dev/null || : >"$nfile"
          : >"$dfile"
          (
            INTAKE_PHASE="review" INTAKE_DAY="$day" INTAKE_BATCH="$batch" INTAKE_MEMORY="$state/memory.md" \
              INTAKE_NOTES="$nfile" INTAKE_REPORT="$report" INTAKE_FIXES="$fixes" INTAKE_DEFERRED="$dfile" \
              INTAKE_DONE="$state/runs/$day.review-$bnum.done" INTAKE_SLICE="$sfile" INTAKE_EXPORT_OUT="$efile" \
              caffeinate -i timeout --kill-after=120 "${session_min}m" \
              pi -p --approve --model "$model" --thinking "$thinking" --session-dir "$state/sessions" --exclude-tools "$exclude" \
              "Automation run, review phase: follow the instructions in $prompt for the review phase exactly. Read that file first." \
              >>"$log" 2>&1
            echo "$?" >"$state/runs/$day.review-$bnum.rc"
          ) &
          pids="$pids $!"
          echo "phase review $bnum start $(date -u +%FT%TZ) limit=${session_min}m (parallel)" >>"$log"
          idx=$(( idx + 1 ))
        done
        for pid in $pids; do wait "$pid"; done
        idx=0
        while [ "$idx" -lt "$wave_n" ]; do
          bnum=$(( first_b + idx ))
          rc=$(cat "$state/runs/$day.review-$bnum.rc" 2>/dev/null || echo 1)
          done_file="$state/runs/$day.review-$bnum.done"
          nfile="$state/runs/$day.notes.$bnum.part"
          dfile="$state/runs/$day.deferred.$bnum.part"
          sfile="$slice_prefix.$bnum.ids"
          efile="$state/runs/$day.export.$bnum.json"
          echo "phase review $bnum end $(date -u +%FT%TZ) rc=$rc" >>"$log"
          if [ -f "$nfile" ]; then
            tail -c "+$first_byte" "$nfile" >>"$notes"
          fi
          if [ -s "$dfile" ]; then
            cat "$dfile" >>"$deferred"
          fi
          if [ "$rc" -eq 124 ]; then fail "review $bnum" "hit the ${session_min}-minute limit"
          elif [ "$rc" -ne 0 ]; then fail "review $bnum" "exited with code $rc"
          elif [ -z "$(tr -d '[:space:]' <"$done_file" 2>/dev/null)" ]; then fail "review $bnum" "no completion note"
          elif ! has_phase_note review "$nfile" "$first_byte"; then fail "review $bnum" "no phase note"
          fi
          rm -f "$nfile" "$dfile" "$sfile" "$efile" "$state/runs/$day.review-$bnum.rc"
          idx=$(( idx + 1 ))
        done
        batches=$(( batches + wave_n ))
      fi
    fi
    before=$count
    if ! counts=$(pending_count); then fail "pending count" "bun run instagram:intake pending failed after review $batches"; break; fi
    set -- $counts; count=$1; held=$2
    echo "pending $count deferred $held" >>"$log"
    if [ "$count" -ge "$before" ]; then note "Review stopped: batch $batches left $count observations pending that weren't deferred."; break; fi
  done
  [ "$held" -gt 0 ] && note "$held observations were deferred this run and stay pending (IDs in $deferred)."
  note "After review: $count observations pending and not deferred, $held deferred, in $batches batches."
else
  fail "pending count" "bun run instagram:intake pending failed after collect, so no review ran"
fi
rm -f "$pending_cache"

left=$(minutes_left)
if [ $(( left - report_min )) -ge 10 ]; then
  venues_min=$(( left - report_min < session_min ? left - report_min : session_min ))
  phase venues "$venues_min"
else
  note "Venues skipped: only $left minutes left."
fi

rm -f "$report"
phase report "$report_min"

# Only the explicit sentinel means "quiet day". A missing or empty report is a failure.
if [ -f "$report" ]; then body=$(tr -d '[:space:]' <"$report"); else body=""; fi
echo "end $(date -u +%FT%TZ) batches=$batches report_bytes=$(wc -c <"$report" 2>/dev/null | tr -d ' ') failed=${failed:-none}" >>"$log"
rc=0
post_status=0
if [ -z "$body" ]; then
  vps_alert raise "🚨 *BA Eventos daily intake stopped before its report* at $(ba_time). {triage}
The live site is unaffected. Any unfinished posts stay queued for tomorrow's 09:00 run.
${failed:+Failed: $failed · }log $log on the Pro"
  rc=1
elif [ "$body" = "NOTHINGTOREPORT" ]; then
  echo "nothing to report" >>"$log"
  report_outcome="It had no updates to post."
else
  slack_post "$report"; post_status=$?
  case "$post_status" in
    0) report_outcome="Its report was posted."
       [ "${INTAKE_NO_POST:-}" != 1 ] || report_outcome="This was a dry run, so its report wasn't posted." ;;
    1) report_outcome="Slack rejected the report, so it won't retry on its own."; rc=1 ;;
    2) report_outcome="The report is saved and will send automatically at tomorrow's 09:00 run." ;;
    3) report_outcome="It couldn't save the report for retry, so it won't go out on its own." ;;
  esac
  if [ "$post_status" -ne 0 ]; then
    vps_alert raise "⚠️ *BA Eventos daily intake finished, but its report didn't reach #alerts*. {triage}
$report_outcome
${failed:+Failed: $failed · }report $report on the Pro"
  fi
fi
[ -n "$body" ] && fix_alert # without a report the fix list is unknown, so the fixes key is left as it is
if [ "$rc" -eq 0 ] && [ -n "$failed" ]; then
  if [ "$post_status" -eq 0 ]; then
    vps_alert raise "⚠️ *BA Eventos daily intake hit an error* while $steps. {triage}
$report_outcome The live site is unaffected, and unfinished posts stay queued for tomorrow's 09:00 run.
$failed · log $log on the Pro"
  fi
  rc=1
fi
[ "$rc" -eq 0 ] && [ "$post_status" -eq 0 ] && vps_alert resolve
exit "$rc"
