#!/bin/bash
# Tests run.sh without models, Apify, Slack, or alerts: stub pi, bun, ssh, caffeinate, and timeout go in
# $HOME/.local/bin of a temp HOME, which is first on run.sh's PATH. Works with bash 3.2 (the Pro's /bin/bash).
# Usage: bash scripts/instagram-intake-agent/test-run.sh
set -u
here=$(cd "$(dirname "$0")" && pwd)
run="$here/run.sh"
failures=0

check() { # check <description> <command...>
  if "${@:2}"; then echo "ok   $1"; else echo "FAIL $1"; failures=$((failures + 1)); fi
}

setup() { # setup <pending> <scenario> [stuck]: fresh temp HOME with stubs. $HOME/pending lists observation IDs,
  # oldest first; the [stuck] oldest ones can't be finished (like images that failed to save).
  t=$(mktemp -d)
  mkdir -p "$t/.local/bin" "$t/checkout/scripts/instagram-intake-agent" "$t/state"
  ln -s "$here/format-fixes-alert.py" "$t/checkout/scripts/instagram-intake-agent/format-fixes-alert.py"
  : >"$t/pending"; i=0
  while [ "$i" -lt "${3:-0}" ]; do echo "stuck-$i" >>"$t/pending"; i=$((i + 1)); done
  i=0; while [ "$i" -lt "$1" ]; do echo "obs-$i" >>"$t/pending"; i=$((i + 1)); done
  echo "$2" >"$t/scenario"
  : >"$t/pi-calls"; : >"$t/ssh-calls"

  cat >"$t/.local/bin/pi" <<'EOF'
#!/bin/bash
echo "$*" >>"$HOME/pi-calls"
echo "$INTAKE_PHASE ${INTAKE_FIXES:-}" >>"$HOME/pi-env"
case "$*" in *"--exclude-tools "*'*schedule*'*) ;; *) echo "scheduler tools not excluded" >&2; exit 3 ;; esac
scenario=$(cat "$HOME/scenario")
echo "NOTHING TO REPORT" # stdout must never become the report
case "$INTAKE_PHASE" in
  collect)
    case "$scenario" in
      heading-only) printf '\n[collect %sT09:00:00-03:00]  \n\t\n' "$INTAKE_DAY" >>"$INTAKE_NOTES" ;;
      one-line) echo "[collect ${INTAKE_DAY}T09:00:00-03:00] Collected 2 posts" >>"$INTAKE_NOTES" ;;
      *) printf '[collect %sT09:00:00-03:00]\nCharged USD 0.12\n' "$INTAKE_DAY" >>"$INTAKE_NOTES" ;;
    esac ;;
  review)
    case "$scenario" in *review-fails) echo "[review] crashed" >>"$INTAKE_NOTES"; exit 1 ;; esac
    taken=0
    if [ "$scenario" != stall ]; then
      if [ -n "${INTAKE_SLICE:-}" ] && [ -f "$INTAKE_SLICE" ]; then
        echo "slice:$INTAKE_SLICE:$(wc -l <"$INTAKE_SLICE" | tr -d ' ')" >>"$HOME/slices-seen"
        python3 - "$HOME/pending" "$INTAKE_SLICE" "$INTAKE_DEFERRED" <<'PY'
import fcntl, sys
pending_p, slice_p, def_p = sys.argv[1], sys.argv[2], sys.argv[3]
wanted = {l.strip() for l in open(slice_p) if l.strip()}
with open(pending_p + ".lock", "w") as lf:
    fcntl.flock(lf, fcntl.LOCK_EX)
    rows = [l.strip() for l in open(pending_p) if l.strip()]
    left = []
    for r in rows:
        oid = r.split("|")[0]
        if oid in wanted:
            if oid.startswith("stuck-"):
                with open(def_p, "a") as df: df.write(oid + "\n")
                left.append(r)
        else:
            left.append(r)
    with open(pending_p, "w") as pf:
        for r in left: pf.write(r + "\n")
PY
        taken=$(wc -l <"$INTAKE_SLICE" | tr -d ' ')
      else
        : >"$HOME/left"
        while read -r line; do
          id="${line%%|*}"
          if [ "$taken" -lt "$INTAKE_BATCH" ] && ! grep -qx "$id" "$INTAKE_DEFERRED"; then
            taken=$((taken + 1))
            case "$id" in stuck-*) echo "$id" >>"$INTAKE_DEFERRED"; echo "$line" >>"$HOME/left" ;; esac
          else echo "$line" >>"$HOME/left"; fi
        done <"$HOME/pending"
        mv "$HOME/left" "$HOME/pending"
      fi
    fi
    case "$scenario:$INTAKE_DONE" in
      heading-only-review:*.review-2.done) echo "[review ${INTAKE_DAY}T10:00:00-03:00]" >>"$INTAKE_NOTES" ;;
      *) echo "[review] took $taken" >>"$INTAKE_NOTES" ;;
    esac ;;
  venues)
    case "$scenario" in
      resolved-venues*)
        printf '%s\n' \
          'Resolved venue: Sala A and Sala B share Calle Ficticia 10; the official floor plan shows separate rooms.' \
          'Resolved venue: Sala C and Sala D have different street addresses according to their official sites.' >>"$INTAKE_NOTES" ;;
      missing-venues-note) ;;
      *) echo "[venues ${INTAKE_DAY}T11:00:00-03:00] No held venues" >>"$INTAKE_NOTES" ;;
    esac ;;
  report)
    echo "## Intake on test" >>"$INTAKE_MEMORY"
    case "$scenario" in
      resolved-venues*)
        grep '^Resolved venue:' "$INTAKE_NOTES" >>"$INTAKE_MEMORY"
        if [ "$scenario" = resolved-venues-decision ]; then
          echo 'Needs you: should intake list paid tango classes?' >"$INTAKE_REPORT"
        else
          echo 'NOTHING TO REPORT' >"$INTAKE_REPORT"
        fi ;;
      empty) : >"$INTAKE_REPORT" ;;
      sentinel|sentinel-review-fails) echo "NOTHING TO REPORT" >"$INTAKE_REPORT" ;;
      fix-only) printf 'FIX: an account needs follow-up\n' >"$INTAKE_FIXES"; echo "NOTHING TO REPORT" >"$INTAKE_REPORT" ;;
      fix-single) printf 'FIX: one tool needs a fix\n' >"$INTAKE_FIXES"; echo 'Run went fine.' >"$INTAKE_REPORT" ;;
      fixes-reordered)
        printf '  FIX: barrio of venue f98ce6e3 is Balvanera, Almagro per Nominatim\nFIX: venue rejects Gallo 238 with "geocodes outside the city ()"; blocks 3 events  \n' >"$INTAKE_FIXES"
        printf 'Run went fine.\n' >"$INTAKE_REPORT" ;;
      fixes-digit)
        printf 'FIX: venue rejects Gallo 239 with "geocodes outside the city ()"; blocks 3 events\nFIX: barrio of venue f98ce6e3 is Balvanera, Almagro per Nominatim\n' >"$INTAKE_FIXES"
        printf 'Run went fine.\n' >"$INTAKE_REPORT" ;;
      fixes*)
        printf 'FIX: venue rejects Gallo 238 with "geocodes outside the city ()"; blocks 3 events\n\nFIX: barrio of venue f98ce6e3 is Balvanera, Almagro per Nominatim\n' >"$INTAKE_FIXES"
        printf 'Run went fine.\n' >"$INTAKE_REPORT" ;;
      *) printf 'Needs you: is this event in scope?\n- notes: %s\n' "$(grep -c . "$INTAKE_NOTES")" >"$INTAKE_REPORT" ;;
    esac ;;
esac
# Every phase but report confirms it finished, unless this scenario's phase stops early.
[ "$INTAKE_PHASE" = report ] || [ "$scenario" = "no-done-$INTAKE_PHASE" ] || echo "$INTAKE_PHASE done" >"$INTAKE_DONE"
exit 0
EOF
  cat >"$t/.local/bin/bun" <<'EOF'
#!/bin/bash
if [ "$*" = "run instagram:intake triage" ]; then
  echo "triage" >>"$HOME/bun-calls"
  sc=$(cat "$HOME/scenario")
  [ "$sc" = triage-fails ] && { echo "deepseek timeout" >&2; exit 1; }
  if [ "$sc" = triage-skips ]; then
    # Drop first 5 observations from pending as auto-triaged
    tail -n +6 "$HOME/pending" >"$HOME/pending.tmp" && mv "$HOME/pending.tmp" "$HOME/pending"
    echo '{"evaluated":5,"skipped":5,"kept":0,"bypassed_guardrail":0,"errors":0,"by_category":{"recap_or_past":5},"skipped_ids":[]}'
  else
    echo '{"evaluated":0,"skipped":0,"kept":0,"bypassed_guardrail":0,"errors":0,"by_category":{},"skipped_ids":[]}'
  fi
  exit 0
fi
[ "$*" = "run instagram:intake pending" ] || { echo "unexpected bun $*" >&2; exit 2; }
[ "$(cat "$HOME/scenario")" = count-fails ] && { echo "db down" >&2; exit 1; }
printf '['; sep=''
while read -r line; do
  [ -n "$line" ] || continue
  id="${line%%|*}"
  src="${line#*|}"
  if [ "$src" != "$line" ]; then
    printf '%s{"id":"%s","source_username":"%s"}' "$sep" "$id" "$src"
  else
    printf '%s{"id":"%s"}' "$sep" "$id"
  fi
  sep=','
done <"$HOME/pending"
echo ']'
EOF
  cat >"$t/.local/bin/ssh" <<'EOF'
#!/bin/bash
input=$(cat)
if [ -f "$HOME/vps-down" ] || { [ -f "$HOME/vps-down-for" ] && case "${@: -1}" in *"$(cat "$HOME/vps-down-for")"*) true ;; *) false ;; esac; }; then
  echo "x" >>"$HOME/ssh-failed"; echo "ssh: connect to host hetzner port 22: Operation timed out" >&2; exit 255
fi
if [ -f "$HOME/ssh-sleep" ] && [ ! -f "$HOME/ssh-slept" ]; then touch "$HOME/ssh-slept"; sleep "$(cat "$HOME/ssh-sleep")"; fi
echo "${@: -1} <<< $input" >>"$HOME/ssh-calls"
case "$*" in *slack_api.py*) echo '{"ok": true, "ts": "1.2"}' ;; esac
case "$*" in *"alert raise"*) echo '{"action": "opened"}' ;; esac
exit 0
EOF
  cat >"$t/.local/bin/caffeinate" <<'EOF'
#!/bin/bash
[ "$1" = -i ] && shift
exec "$@"
EOF
  cat >"$t/.local/bin/timeout" <<'EOF'
#!/bin/bash
shift 2 # --kill-after=120 <limit>
exec "$@"
EOF
  cat >"$t/.local/bin/date" <<'EOF'
#!/bin/bash
if [ "$*" = '+%H:%M' ] && [ "${TZ:-}" = America/Argentina/Buenos_Aires ]; then echo 14:07; else exec /bin/date "$@"; fi
EOF
  chmod +x "$t/.local/bin/"*
}

go() { # runs run.sh in the current temp HOME; sets $rc
  HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_BATCH=30 /bin/bash "$run" </dev/null >/dev/null 2>&1
  rc=$?
}

phases() { grep -o 'Automation run, [a-z]* phase' "$t/pi-calls" | awk '{print $3}' | tr '\n' ' '; }
# The failure key is pro/ba-events-intake; the fix list's key is pro/ba-events-intake/fixes.
alerted() { grep -q 'alert raise pro/ba-events-intake ' "$t/ssh-calls" && grep -q "$1" "$t/ssh-calls"; }
posted() { grep -q 'slack_api.py' "$t/ssh-calls"; }
resolved() { grep -q 'alert resolve pro/ba-events-intake <<<' "$t/ssh-calls"; }
fixes_raised() { grep -q "alert raise pro/ba-events-intake/fixes --title 'BA Eventos intake fixes'" "$t/ssh-calls"; }
fixes_resolved_quietly() { grep -q 'alert resolve pro/ba-events-intake/fixes --quiet' "$t/ssh-calls"; }

group_prompt_and_forecast() {
  echo "# the report prompt allows only decision and budget triggers"
  report_prompt=$(awk '/^## Phase: report$/ {report=1; next} report && /^## / {exit} report' "$here/prompt.md")
  triggers=$(printf '%s\n' "$report_prompt" | awk '
    /unless at least one of these triggers holds/ {in_triggers=1; next}
    in_triggers && /^     - / {print; next}
    in_triggers {exit}
  ')
  check "closed trigger list: decision and refused reservation only" test "$triggers" = '     - Decision only Hanif can make.
     - Collection reservation forecast returns a refusal before a budget resets.'
  check "report prompt excludes resolved venue checks even in mixed reports" grep -Fq 'Do not include resolved venue checks in Slack even when another trigger fires' <<<"$report_prompt"
  check "prompt bans cryptic math symbol in report output" grep -q 'no math symbols like' <<<"$report_prompt"

  echo "# reservation forecast checks balances, not a percent of the cap"
  forecast() { python3 "$here/reservation-forecast.py"; }
  check "over 80% stays quiet when all remaining runs can reserve" test "$(forecast <<'JSON'
{"today":"2026-11-28","run_cap_usd":1.5,"recent_charges_usd":[0.2],"intake":{"limit_usd":18,"usage_usd":16},"apify":{"limit_usd":20,"usage_usd":17}}
JSON
)" = '[]'
  check "low percentage still triggers when the next reservation would be refused" test "$(forecast <<'JSON'
{"today":"2026-11-28","run_cap_usd":5,"recent_charges_usd":[1],"intake":{"limit_usd":7,"usage_usd":3}}
JSON
)" = '[{"budget": "intake", "run_date": "2026-11-29", "usage_usd": 3.0, "limit_usd": 7.0, "reservation_usd": 5.0}]'
  check "Apify requires two cents more than the intake reservation" test "$(forecast <<'JSON'
{"today":"2026-11-29","run_cap_usd":1.5,"recent_charges_usd":[],"intake":{"limit_usd":18,"usage_usd":16.5},"apify":{"limit_usd":20,"usage_usd":18.49}}
JSON
)" = '[{"budget": "apify", "run_date": "2026-11-30", "usage_usd": 18.49, "limit_usd": 20.0, "reservation_usd": 1.5}]'
  check "deducts average measured charge after each affordable run" test "$(forecast <<'JSON'
{"today":"2026-11-27","run_cap_usd":1.5,"recent_charges_usd":[0.2,null,0.8],"apify":{"limit_usd":20,"usage_usd":17.98}}
JSON
)" = '[{"budget": "apify", "run_date": "2026-11-30", "usage_usd": 17.98, "limit_usd": 20.0, "reservation_usd": 1.5}]'
  check "a reset before the otherwise-refused run suppresses the warning" test "$(forecast <<'JSON'
{"today":"2026-11-29","run_cap_usd":1.5,"recent_charges_usd":[0.5],"intake":{"limit_usd":18,"usage_usd":16.5},"apify":{"limit_usd":20,"usage_usd":18.48,"reset_date":"2026-12-01"}}
JSON
)" = '[]'
  check "unknown Apify reset forecasts only the next three runs" test "$(forecast <<'JSON'
{"today":"2026-11-25","run_cap_usd":1.5,"recent_charges_usd":[0.5],"apify":{"limit_usd":20,"usage_usd":17.48}}
JSON
)" = '[]'
}

group_basic_runs() {
  echo "# a fix for Hermes is not an operator report"
  setup 0 fix-only; go
  check "fix-only run succeeds" test "$rc" -eq 0
  check "fix-only run opens the Hermes triage key" fixes_raised
  check "fix-only run sends no Slack report" eval '! posted'
  rm -rf "$t"

  echo "# backlog cleared over several batches"
  setup 75 report; go
  check "exit 0" [ "$rc" -eq 0 ]
  check "collect, 3 reviews, venues, report" [ "$(phases)" = "collect review review review venues report " ]
  check "backlog cleared" [ ! -s "$t/pending" ]
  check "report posted, not stdout" posted
  check "new report goes to #alerts" grep -Eq 'slack_api.py.*<<< \{"channel": "C0CG3EGKKP1",' "$t/ssh-calls"
  check "posted text is the report file" grep -q 'Needs you: is this event in scope?' "$t/ssh-calls"
  check "alert resolved" resolved
  check "no alert raised" eval '! grep -q "alert raise" "$t/ssh-calls"'
  check "no fixes: fixes key resolved quietly" fixes_resolved_quietly
  check "log has pending counts" grep -q '^pending 0 deferred 0$' "$t"/state/runs/*.log
  check "every pi call excludes the scheduler tools" [ "$(grep -c -- "--exclude-tools .*\*schedule\*" "$t/pi-calls")" -eq "$(wc -l <"$t/pi-calls")" ]
  check "memory appended once" [ "$(grep -c '^## Intake on' "$t/state/memory.md")" -eq 1 ]
  rm -rf "$t"

  echo "# a batch without progress stops the loop"
  setup 40 stall; go
  check "one review, then venues and report" [ "$(phases)" = "collect review venues report " ]
  check "stop is noted" grep -q 'left 40 observations pending' "$t"/state/runs/*.notes.md
  check "backlog is noted for the report" grep -q 'After review: 40 observations pending and not deferred, 0 deferred, in 1 batches' "$t"/state/runs/*.notes.md
  check "a batch that took nothing still exits 0 with its note" [ "$rc" -eq 0 ]
  rm -rf "$t"

  echo "# missing checkout tells Hanif the run didn't start"
  setup 0 report; rm -rf "$t/checkout"; go
  check "exit 1" [ "$rc" -eq 1 ]
  check "missing-checkout headline" alerted "🚨 \\*BA Eventos daily intake didn't run\\* at 14:07\\. {triage}$"
  check "missing-checkout notes live site unaffected" grep -q "The live site is unaffected" "$t/ssh-calls"
  check "checkout path last" grep -Fxq "$t/checkout" "$t/ssh-calls"
  rm -rf "$t"

  echo "# a failed review still reports and alerts"
  setup 40 review-fails; go
  check "report still runs" [ "$(phases)" = "collect review venues report " ]
  check "report posted" posted
  check "failed-step headline" alerted '⚠️ \*BA Eventos daily intake hit an error\* while reviewing posts\. {triage}$'
  check "raw phase and log path last" grep -q '^review 1 (exited with code 1) · log .* on the Pro$' "$t/ssh-calls"
  check "no resolve" eval '! resolved'
  check "exit 1" [ "$rc" -eq 1 ]
  rm -rf "$t"

  echo "# an empty report raises the alert"
  setup 0 empty; go
  check "no review when nothing pending" [ "$(phases)" = "collect venues report " ]
  check "missing-report headline" alerted '🚨 \*BA Eventos daily intake stopped before its report\* at 14:07\. {triage}$'
  check "log path last" grep -q '^log .* on the Pro$' "$t/ssh-calls"
  check "nothing posted" eval '! posted'
  check "exit 1" [ "$rc" -eq 1 ]
  rm -rf "$t"
}

group_delivery_and_counts() {
  echo "# delivery with stubbed report output: resolved venues alone or alongside a decision"
  for scenario in resolved-venues resolved-venues-decision; do
    setup 0 "$scenario"; go
    if [ "$scenario" = resolved-venues ]; then
      check "resolved venues only: nothing posted" eval '! posted'
    else
      check "mixed run posts only the decision" grep -Eq 'slack_api.py.*"text": "Needs you: should intake list paid tango classes\?", "unfurl_links": false\}$' "$t/ssh-calls"
    fi
    check "$scenario: both resolved venue checks stay in notes" test "$(grep -c '^Resolved venue:' "$t"/state/runs/*.notes.md)" -eq 2
    check "$scenario: memory retains the same evidence" diff -u <(grep '^Resolved venue:' "$t"/state/runs/*.notes.md) <(grep '^Resolved venue:' "$t/state/memory.md")
    check "$scenario: alert resolved" resolved
    check "$scenario: exit 0" test "$rc" -eq 0
    rm -rf "$t"
  done

  echo "# a failed step with the sentinel does not claim a report was posted"
  setup 10 sentinel-review-fails; go
  check "no Slack report" eval '! posted'
  check "headline still names reviewing" alerted '⚠️ \*BA Eventos daily intake hit an error\* while reviewing posts\. {triage}$'
  check "no updates, with retry guidance" grep -Fxq "It had no updates to post. The live site is unaffected, and unfinished posts stay queued for tomorrow's 09:00 run." "$t/ssh-calls"
  rm -rf "$t"

  echo "# a failed pending count is a failure, not zero"
  setup 10 count-fails; go
  check "no review, still venues and report" [ "$(phases)" = "collect venues report " ]
  check "alert names the count in plain words" alerted 'while checking queued posts\. {triage}$'
  check "alert keeps raw pending count reason" alerted 'pending count'
  check "exit 1" [ "$rc" -eq 1 ]
  rm -rf "$t"

  echo "# the batch cap stops the loop"
  setup 500 report; HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_BATCH=30 INTAKE_MAX_BATCHES=2 /bin/bash "$run" </dev/null >/dev/null 2>&1
  check "two reviews" [ "$(phases)" = "collect review review venues report " ]
  check "cap is noted" grep -q '2-batch cap with 440' "$t"/state/runs/*.notes.md
  rm -rf "$t"

  echo "# no time left for review"
  setup 50 report; HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_TOTAL_MINUTES=60 /bin/bash "$run" </dev/null >/dev/null 2>&1
  check "no review when time is short" [ "$(phases)" = "collect venues report " ]
  rm -rf "$t"
}

group_deferrals_and_done_checks() {
  echo "# stuck observations are deferred, and later batches review newer ones"
  setup 50 report 35; go
  check "batches 1 and 2 defer the 35 stuck ones, then 2 and 3 clear the rest" [ "$(phases)" = "collect review review review venues report " ]
  check "only stuck observations remain" eval '[ "$(grep -c . "$t/pending")" -eq 35 ] && ! grep -q obs- "$t/pending"'
  check "each stuck one deferred once" eval '[ "$(sort -u "$t"/state/runs/*.deferred | grep -c .)" -eq 35 ] && [ "$(grep -c . "$t"/state/runs/*.deferred)" -eq 35 ]'
  check "deferrals noted for the report" grep -q '35 observations were deferred' "$t"/state/runs/*.notes.md
  check "no alert, resolved" eval '! grep -q "alert raise" "$t/ssh-calls" && resolved'
  check "exit 0" [ "$rc" -eq 0 ]
  rm -rf "$t"

  echo "# a new run starts with an empty deferral file"
  setup 0 report 5
  mkdir -p "$t/state/runs"; for i in 0 1 2 3 4; do echo "stuck-$i"; done >"$t/state/runs/$(TZ=America/Argentina/Buenos_Aires date +%F).deferred"
  go
  check "stuck observations get a fresh attempt" [ "$(phases)" = "collect review venues report " ]
  rm -rf "$t"

  for p in collect review venues; do
    echo "# $p exits 0 without its completion note"
    setup 10 "no-done-$p"; go
    check "report still posted" posted
    case "$p" in collect) label='collecting posts' ;; review) label='reviewing posts' ;; venues) label='matching new venues' ;; esac
    check "headline names $p in plain words" alerted "hit an error\\* while $label\\. {triage}$"
    check "alert keeps the raw reason" alerted "$p.*(no completion note)"
    check "no resolve" eval '! resolved'
    check "exit 1" [ "$rc" -eq 1 ]
    rm -rf "$t"
  done
}

group_phase_notes() {
  echo "# a completion note cannot substitute for this session's phase note"
  setup 0 report; go
  check "collect accepts a body below the heading" [ "$rc" -eq 0 ]
  echo heading-only >"$t/scenario"; echo obs-0 >"$t/pending"; : >"$t/pi-calls"; go
  check "an earlier note on the same day cannot cover a heading and whitespace" [ "$rc" -eq 1 ]
  check "the report sees the missing collect body" grep -Fq 'collect failed: no phase note.' "$t"/state/runs/*.notes.md
  check "the alert names collect" alerted 'collect (no phase note)'
  check "review, venues, and report still run" [ "$(phases)" = "collect review venues report " ]
  rm -rf "$t"

  setup 0 one-line; go
  check "collect accepts text on the heading line" [ "$rc" -eq 0 ]
  rm -rf "$t"

  setup 0 missing-venues-note; go
  check "venues must append a note even if collect wrote one" alerted 'venues (no phase note)'
  check "the run fails but still posts the report" eval '[ "$rc" -eq 1 ] && posted'
  rm -rf "$t"

  for mode in serial parallel; do
    setup 30 heading-only-review
    if [ "$mode" = parallel ]; then echo 'last|other_source' >>"$t/pending"; else echo last >>"$t/pending"; fi
    go
    if [ "$mode" = parallel ]; then check "both batches used their own files" [ "$(grep -c '^slice:' "$t/slices-seen")" -eq 2 ]; fi
    check "$mode: only the second batch lacks a note" alerted '^review 2 (no phase note) · log '
    check "$mode: the run fails but review finishes and the report posts" eval '[ "$rc" -eq 1 ] && [ ! -s "$t/pending" ] && posted'
    rm -rf "$t"
  done
}

group_fixes() {
  echo "# fixes for Hermes raise their own key and leave the failure key alone"
  setup 10 fixes; go
  check "exit 0" [ "$rc" -eq 0 ]
  check "report posted" posted
  check "fixes key raised" fixes_raised
  check "fixes alert uses --manual and --re-triage" grep -q "alert raise pro/ba-events-intake/fixes --title 'BA Eventos intake fixes' --manual --re-triage" "$t/ssh-calls"
  check "alert groups fixes into plain-English bullets without raw FIX prefixes" eval 'grep -q "^• \*Venue data (2, 3 events held):\*" "$t/ssh-calls" && ! grep -q "FIX:" "$t/ssh-calls"'
  check "blank lines dropped" eval '! grep -q "^• *$" "$t/ssh-calls"'
  check "fix-list headline with held count" grep -q '⚠️ \*BA Eventos daily intake queued 2 fixes for Hermes\* (3 events held)\. {triage}$' "$t/ssh-calls"
  check "fixes file is last" grep -q '^Fixes file: .*fixes.md on the Pro$' "$t/ssh-calls"
  check "every phase gets INTAKE_FIXES" [ "$(grep -c ' /.*/runs/.*\.fixes\.md$' "$t/pi-env")" -eq 4 ]
  check "failure key not raised, and resolved" eval '! alerted . && resolved'
  check "fixes key not resolved" eval '! fixes_resolved_quietly'
  check "fingerprint passed without external triage wrapper" eval 'grep -q -- "--fingerprint [0-9a-f]\{16\})" "$t/ssh-calls" && ! grep -q "alert triage pro/ba-events-intake/fixes --auto" "$t/ssh-calls"'
  fp1=$(grep -o -- '--fingerprint [0-9a-f]*' "$t/ssh-calls")
  rm -rf "$t"

  echo "# a single fix uses the singular"
  setup 0 fix-single; go
  check "single-fix headline" grep -q '⚠️ \*BA Eventos daily intake queued 1 fix for Hermes\*\. {triage}$' "$t/ssh-calls"
  check "single-fix plain-English bullet" grep -q '^• \*Collection & tools (1):\* one tool needs a fix\.$' "$t/ssh-calls"
  rm -rf "$t"

  echo "# the fingerprint follows the items: same list in another order matches, a changed digit doesn't"
  setup 10 fixes-reordered; go
  check "same items reordered, with stray spaces: same fingerprint" [ "$(grep -o -- '--fingerprint [0-9a-f]*' "$t/ssh-calls")" = "$fp1" ]
  rm -rf "$t"
  setup 10 fixes-digit; go
  check "one digit changed: new fingerprint" eval '[ -n "$(grep -o -- "--fingerprint [0-9a-f]*" "$t/ssh-calls")" ] && [ "$(grep -o -- "--fingerprint [0-9a-f]*" "$t/ssh-calls")" != "$fp1" ]'
  rm -rf "$t"

  echo "# an earlier run's fixes file is cleared, so a run with none resolves the key"
  setup 0 report
  mkdir -p "$t/state/runs"; echo "FIX: stale" >"$t/state/runs/$(TZ=America/Argentina/Buenos_Aires date +%F).fixes.md"
  go
  check "fixes key resolved quietly" fixes_resolved_quietly
  check "fixes key not raised" eval '! fixes_raised'
  rm -rf "$t"

  echo "# fixes plus a failed phase: both keys, exit 1"
  setup 10 fixes-review-fails; go
  check "fixes key raised" fixes_raised
  check "failure key names the phase" alerted 'review 1 (exited with code 1)'
  check "failure key not resolved" eval '! resolved'
  check "exit 1" [ "$rc" -eq 1 ]
  rm -rf "$t"

  echo "# no report: the fixes key is left alone"
  setup 0 empty; go
  check "failure key raised" alerted 'stopped before its report'
  check "fixes key untouched" eval '! grep -q "pro/ba-events-intake/fixes" "$t/ssh-calls"'
  rm -rf "$t"

  echo "# INTAKE_NO_POST logs the fixes alert instead of sending it"
  setup 0 fixes; HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_NO_POST=1 /bin/bash "$run" </dev/null >/dev/null 2>&1
  check "no ssh at all" [ ! -s "$t/ssh-calls" ]
  check "log has the fixes alert" grep -q 'no-post: alert raise pro/ba-events-intake/fixes' "$t"/state/runs/*.log
  rm -rf "$t"
}

group_outbox_and_retries() {
  echo "# an unreachable VPS: retries with backoff, then queues; the next run delivers oldest first, marked delayed"
  setup 10 report; touch "$t/vps-down"
  HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_POST_BACKOFF_SECONDS=1 INTAKE_POST_BUDGET_SECONDS=3 /bin/bash "$run" </dev/null >/dev/null 2>&1; rc=$?
  check "posting problems don't fail the run" [ "$rc" -eq 0 ]
  check "retried with backoff, then stopped at the budget" eval 'grep -q "retrying in 1s" "$t"/state/runs/*.log && ! grep -q "retrying in 4s" "$t"/state/runs/*.log && grep -q "delivery budget spent\|stay queued" "$t"/state/runs/*.log'
  check "report, delivery alert, and fixes resolve queued; nothing delivered" eval '[ "$(ls "$t/state/outbox" | grep -c .)" -eq 3 ] && [ ! -s "$t/ssh-calls" ]'
  check "queued report is the report file" eval 'grep -l "^slack$" "$t"/state/outbox/* | xargs grep -q "Needs you: is this event in scope?"'
  rm -f "$t/vps-down"; : >"$t/pending"; echo sentinel >"$t/scenario"
  go
  check "second run exits 0" [ "$rc" -eq 0 ]
  check "queued report delivered first to #alerts, keeping headline before delay line" eval 'head -1 "$t/ssh-calls" | grep -q "slack_api.py.*C0CG3EGKKP1.*Needs you: is this event in scope?.*Delayed from the $(TZ=America/Argentina/Buenos_Aires date +%F) run"'
  check "queued alert keeps its headline on line one" eval 'grep "^~/.local/bin/alert raise pro/ba-events-intake " "$t/ssh-calls" | grep -q "<<< ⚠️ .*its report didn.t reach #alerts.*{triage}$"'
  check "queued message names the next attempt, not a refusal" grep -Fxq "The report is saved and will send automatically at tomorrow's 09:00 run." "$t/ssh-calls"
  check "delay notice stays on the last line" grep -Eq '^report .* on the Pro · Delayed from the .* intake run\.$' "$t/ssh-calls"
  check "clean run clears the replayed alert" eval '[ "$(grep -c "alert resolve pro/ba-events-intake <<<" "$t/ssh-calls")" -eq 1 ] && grep -q "alert resolve pro/ba-events-intake <<<" "$t/ssh-calls"'
  check "outbox empty" eval '[ -z "$(ls -A "$t/state/outbox" 2>/dev/null)" ]'
  rm -rf "$t"

  echo "# a message still undeliverable at the next start stays queued"
  setup 0 sentinel; mkdir -p "$t/state/outbox"; printf 'slack\n2026-11-16\ncmd slack_api.py\nOld report\n' >"$t/state/outbox/20261116T120000Z-0001"; touch "$t/vps-down"
  HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_POST_BACKOFF_SECONDS=0 /bin/bash "$run" </dev/null >/dev/null 2>&1; rc=$?
  check "exit 0" [ "$rc" -eq 0 ]
  check "old message still queued, and this run's messages queued behind it" eval '[ "$(ls "$t/state/outbox" | head -1)" = 20261116T120000Z-0001 ] && [ "$(ls "$t/state/outbox" | grep -c .)" -eq 3 ]'
  rm -f "$t/vps-down"; go
  check "pre-cutover report goes to #alerts with its own run date after the report text" eval 'head -1 "$t/ssh-calls" | grep -q "C0CG3EGKKP1.*Old report.*Delayed from the 2026-11-16 run"'
  rm -rf "$t"

  echo "# a refused report is not retried or queued, and still fails the run"
  setup 10 report
  sed -i.bak 's/echo .{"ok": true, "ts": "1.2"}./echo "{\"ok\": false, \"error\": \"channel_not_found\"}"/' "$t/.local/bin/ssh"
  go
  check "exit 1 with the post alert" eval '[ "$rc" -eq 1 ] && alerted "report didn.t reach #alerts"'
  check "undelivered-report headline" alerted '⚠️ \*BA Eventos daily intake finished, but its report didn.t reach #alerts\*\. {triage}$'
  check "refusal does not promise retry" grep -Fxq "Slack rejected the report, so it won't retry on its own." "$t/ssh-calls"
  check "nothing left to send; the refusal is kept in refused/" eval '[ -z "$(ls "$t/state/outbox" | grep -v "^refused$")" ] && [ "$(ls "$t/state/outbox/refused" | grep -c .)" -eq 1 ]'
  rm -rf "$t"

  echo "# an older raise waits for the VPS, and a newer resolve never overtakes it"
  setup 10 report; echo "alert raise pro/ba-events-intake " >"$t/vps-down-for"
  mkdir -p "$t/state/outbox"; printf "ssh\n2026-11-16 1\n~/.local/bin/alert raise pro/ba-events-intake --title x\nOld failure\n" >"$t/state/outbox/20261116T120000Z-1-0001"
  HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_POST_BACKOFF_SECONDS=0 /bin/bash "$run" </dev/null >/dev/null 2>&1; rc=$?
  check "exit 0" [ "$rc" -eq 0 ]
  check "nothing sent while the old raise waits" [ ! -s "$t/ssh-calls" ]
  check "old raise first, then this run's report and resolves" eval '[ "$(ls "$t/state/outbox" | head -1)" = 20261116T120000Z-1-0001 ] && [ "$(ls "$t/state/outbox" | grep -c .)" -eq 4 ]'
  rm -f "$t/vps-down-for"; : >"$t/pending"; echo sentinel >"$t/scenario"; go
  check "the raise is delivered before any resolve" eval 'head -1 "$t/ssh-calls" | grep -q "alert raise pro/ba-events-intake .*Old failure.*Delayed" && [ "$(grep -n "alert resolve pro/ba-events-intake <<<" "$t/ssh-calls" | head -1 | cut -d: -f1)" -gt 1 ]'
  check "outbox drained" eval '[ -z "$(ls -A "$t/state/outbox" 2>/dev/null)" ]'
  rm -rf "$t"

  echo "# a stalled ssh is cut off and retried within the budget"
  setup 0 sentinel; echo 30 >"$t/ssh-sleep"
  start=$(date +%s)
  HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_SSH_SECONDS=2 INTAKE_POST_BACKOFF_SECONDS=1 /bin/bash "$run" </dev/null >/dev/null 2>&1; rc=$?
  check "exit 0, well before the stalled ssh would end" eval '[ "$rc" -eq 0 ] && [ $(( $(date +%s) - start )) -lt 20 ]'
  check "cut off, retried, and delivered" eval 'grep -q "ssh cut off after 2s" "$t"/state/runs/*.log && grep -q "retrying in 1s" "$t"/state/runs/*.log && grep -q "alert resolve pro/ba-events-intake <<<" "$t/ssh-calls"'
  check "nothing left queued" eval '[ -z "$(ls -A "$t/state/outbox" 2>/dev/null)" ]'
  rm -rf "$t"

  echo "# the budget counts attempt time, not only sleeps"
  setup 0 sentinel; echo 30 >"$t/ssh-sleep"
  HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_SSH_SECONDS=3 INTAKE_POST_BACKOFF_SECONDS=1 INTAKE_POST_BUDGET_SECONDS=3 /bin/bash "$run" </dev/null >/dev/null 2>&1
  check "no retry once the cut-off attempt used the budget" eval '! grep -q "retrying in" "$t"/state/runs/*.log && [ "$(ls "$t/state/outbox" | grep -c .)" -ge 1 ]'
  rm -rf "$t"

  echo "# an interrupted run's unsent message is replayed at the next start, in order"
  setup 0 sentinel; mkdir -p "$t/state/runs"
  printf "slack\n2026-11-16\ncmd slack_api.py\nInterrupted report\n" >"$t/state/runs/.send.abc123"; touch -t 202611161200 "$t/state/runs/.send.abc123"
  go
  check "replayed first, keeping report text before delayed note" eval 'head -1 "$t/ssh-calls" | grep -q "slack_api.py.*Interrupted report.*Delayed from the 2026-11-16 run"'
  check "no leftover file" eval '! ls "$t"/state/runs/.send.* >/dev/null 2>&1'
  rm -rf "$t"
}

group_triage_and_parallel() {
  echo "# caption triage skips obvious non-events before review and fails open on error"
  setup 10 triage-skips; go
  check "triage-skips exits 0 and drains remaining 5 in 1 review batch" eval '[ "$rc" -eq 0 ] && [ ! -s "$t/pending" ] && grep -q "Caption triage:.*skipped=5" "$t"/state/runs/*.notes.md'
  rm -rf "$t"
  setup 5 triage-fails; go
  check "triage-fails still reviews all 5 posts and exits 0" eval '[ "$rc" -eq 0 ] && [ ! -s "$t/pending" ] && grep -q "Caption triage failed" "$t"/state/runs/*.notes.md'
  rm -rf "$t"

  echo "# parallel workers shard pending posts by source_username without overlapping"
  setup 0 sentinel
  i=0; while [ "$i" -lt 25 ]; do echo "a-$i|venue_a" >>"$t/pending"; i=$((i + 1)); done
  i=0; while [ "$i" -lt 25 ]; do echo "b-$i|venue_b" >>"$t/pending"; i=$((i + 1)); done
  cp "$t/pending" "$t/two-sources"
  HOME="$t" INTAKE_CHECKOUT="$t/checkout" INTAKE_STATE="$t/state" INTAKE_BATCH=30 INTAKE_WORKERS=2 /bin/bash "$run" </dev/null >/dev/null 2>&1; rc=$?
  check "parallel workers exit 0 and drain both sources in one wave of 2 slices" eval '[ "$rc" -eq 0 ] && [ ! -s "$t/pending" ] && [ "$(wc -l <"$t/slices-seen" | tr -d " ")" -eq 2 ]'
  check "both workers recorded notes cleanly" eval '[ "$(grep -c "\[review\] took 25" "$t"/state/runs/*.notes.md)" -eq 2 ]'
  mv "$t/two-sources" "$t/pending"; echo no-done-review >"$t/scenario"; INTAKE_WORKERS=2 go
  check "a parallel rerun cannot reuse earlier completion notes" alerted 'review 1 (no completion note); review 2 (no completion note)'
  rm -rf "$t"
}

outdir=$(mktemp -d)
trap 'rm -rf "$outdir"' EXIT
pids=""
idx=0
for group_fn in \
  group_prompt_and_forecast \
  group_basic_runs \
  group_delivery_and_counts \
  group_deferrals_and_done_checks \
  group_phase_notes \
  group_fixes \
  group_outbox_and_retries \
  group_triage_and_parallel
do
  idx=$((idx + 1))
  (
    failures=0
    "$group_fn"
    echo "$failures" >"$outdir/$idx.fails"
  ) >"$outdir/$idx.out" 2>&1 &
  pids="$pids $!"
done

for pid in $pids; do
  wait "$pid" || true
done

i=1
while [ "$i" -le "$idx" ]; do
  cat "$outdir/$i.out"
  group_fails=$(cat "$outdir/$i.fails" 2>/dev/null || echo 1)
  failures=$((failures + group_fails))
  i=$((i + 1))
done

[ "$failures" -eq 0 ] && echo "all passed" || { echo "$failures failed"; exit 1; }
