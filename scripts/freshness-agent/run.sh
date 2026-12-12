#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.bun/bin:$HOME/.local/share/mise/shims:/opt/homebrew/bin:/usr/local/bin:$PATH"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG_DIR="$HOME/agents/ba-events-freshness"
mkdir -p "$LOG_DIR"

if [[ -f "$HOME/projects/ba-events-instagram-intake/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$HOME/projects/ba-events-instagram-intake/.env"
  set +a
fi

cd "$REPO_ROOT"
exec bun scripts/freshness-runner.ts "$@"
