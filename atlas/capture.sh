#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf 'Usage: atlas/capture.sh --out <dir> [--only <id,id,...>] [--skip-install] [--skip-build]\n' >&2
  exit 1
}
out= only= skip_install=0 skip_build=0
while (( $# )); do
  case $1 in
    --out)
      (( $# >= 2 )) && [[ -n $2 && $2 != --* && -z $out ]] || usage
      out=$2
      shift 2
      ;;
    --only)
      (( $# >= 2 )) && [[ -n $2 && $2 != --* && -z $only ]] || usage
      only=$2
      shift 2
      ;;
    --skip-install)
      skip_install=1
      shift
      ;;
    --skip-build)
      skip_build=1
      shift
      ;;
    *) usage ;;
  esac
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

bun_cache="${ATLAS_BUN_CACHE:-$HOME/.bun/install/cache}"
clean=(env -i "PATH=$PATH" "HOME=$HOME" "TMPDIR=$tmp" "XDG_CACHE_HOME=$tmp/cache"
  "XDG_CONFIG_HOME=$tmp/config" "XDG_DATA_HOME=$tmp/data" "XDG_STATE_HOME=$tmp/state"
  "BUN_INSTALL_CACHE_DIR=$bun_cache" "ATLAS_COMMIT=$commit" "ATLAS_OUT=$out"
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

if (( skip_install == 0 )); then
  printf 'Atlas: installing locked dependencies\n' >&2
  run "${clean[@]}" bun --no-env-file install --frozen-lockfile || exit 1
elif [[ ! -d node_modules ]]; then
  printf 'Atlas: --skip-install requires node_modules to exist.\n' >&2
  exit 1
elif ! run "${clean[@]}" node --input-type=module -e 'import.meta.resolve("playwright"); import.meta.resolve("miniflare"); import.meta.resolve("wrangler");'; then
  printf 'Atlas: --skip-install requires resolvable playwright, miniflare, and wrangler packages.\n' >&2
  exit 1
fi
if (( skip_build == 0 )); then
  printf 'Atlas: building Effect UI app\n' >&2
  run "${clean[@]}" bun --no-env-file run build || exit 1
elif [[ ! -s dist/server/index.js || ! -d dist/client ]]; then
  printf 'Atlas: --skip-build requires dist/server/index.js and dist/client.\n' >&2
  exit 1
elif ! run "${clean[@]}" node --check dist/server/index.js; then
  printf 'Atlas: --skip-build found an invalid dist/server/index.js.\n' >&2
  exit 1
fi
printf 'Atlas: preparing HTTPS loopback\n' >&2
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=127.0.0.1' \
  -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null || exit 1
status=0
run "${clean[@]}" node tests/atlas/capture.mjs || status=$?
exit "$status"
