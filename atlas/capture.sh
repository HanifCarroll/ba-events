#!/usr/bin/env bash
set -euo pipefail

usage() { printf 'Usage: atlas/capture.sh --out <dir> [--only <id,id,...>]\n' >&2; exit 1; }
out= only=
while (( $# )); do
  (( $# >= 2 )) && [[ -n $2 && $2 != --* ]] || usage
  case $1 in
    --out) [[ -z $out ]] || usage; out=$2 ;;
    --only) [[ -z $only ]] || usage; only=$2 ;;
    *) usage ;;
  esac
  shift 2
done
[[ -n $out ]] || usage
[[ $out == /* ]] || out="$(pwd -P)/$out"
root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root"
commit=$(git rev-parse --verify HEAD)
common=$(git rev-parse --path-format=absolute --git-common-dir)
private_dir=${ATLAS_ENV_DIR:-$(dirname "$common")}

umask 077
tmp=$(mktemp -d "${TMPDIR:-/tmp}/ba-events-atlas.XXXXXXXX")
child=
stop_child() {
  [[ -n $child ]] || return 0
  if kill -TERM -- "-$child" 2>/dev/null; then
    # Playwright handles TERM and closes Chromium, which has its own process group.
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 -- "-$child" 2>/dev/null || break
      sleep 0.2
    done
    kill -KILL -- "-$child" 2>/dev/null || true
  fi
  wait "$child" 2>/dev/null || true
  child=
}
cleanup() {
  stop_child
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Each phase has a process group so interrupting Bash also stops its children.
set -m
run() {
  "$@" >&2 &
  child=$!
  local status=0
  wait "$child" || status=$?
  stop_child
  return "$status"
}

# Keep the old harness's private copy outside both Bun and Vite's env search.
# Nothing in the current loopback fixture consumes it. Never move the original.
if [[ -f "$private_dir/.env" ]]; then
  install -m 600 "$private_dir/.env" "$tmp/.env.capture-unused"
fi

clean=(env -i "PATH=$PATH" "HOME=$HOME" "TMPDIR=$tmp" "XDG_CACHE_HOME=$tmp/cache"
  "XDG_CONFIG_HOME=$tmp/config" "XDG_DATA_HOME=$tmp/data" "XDG_STATE_HOME=$tmp/state"
  "BUN_INSTALL_CACHE_DIR=$tmp/bun" "ATLAS_COMMIT=$commit" "ATLAS_OUT=$out"
  "PLAYWRIGHT_BROWSERS_PATH=${PLAYWRIGHT_BROWSERS_PATH:-}" "ATLAS_CERT=$tmp/cert.pem" "ATLAS_KEY=$tmp/key.pem"
  "PUBLIC_POSTHOG_KEY=" "PUBLIC_POSTHOG_HOST=https://analytics.invalid")
if [[ -n $only ]]; then clean+=("ATLAS_ONLY=$only"); fi

status=0
run "${clean[@]}" node tests/atlas/capture.mjs --preflight || status=$?
if [[ $status != 3 ]]; then exit "$status"; fi

# Vite loads these independently of --no-env-file. Require a detached or
# otherwise clean capture checkout rather than moving files in the intake checkout.
for file in .env .env.* .dev.vars .dev.vars.*; do
  if [[ $file != .env.example && ( -e $file || -L $file ) ]]; then
    printf 'Atlas: use a clean capture checkout without local dotenv files.\n' >&2
    exit 1
  fi
done

printf 'Atlas: installing locked dependencies\n' >&2
run "${clean[@]}" bun --no-env-file install --frozen-lockfile || exit 1
printf 'Atlas: building SvelteKit\n' >&2
run "${clean[@]}" bun --no-env-file run build || exit 1
printf 'Atlas: preparing HTTPS loopback\n' >&2
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' \
  -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null || exit 1
status=0
run "${clean[@]}" bun --no-env-file tests/atlas/capture.mjs || status=$?
exit "$status"
