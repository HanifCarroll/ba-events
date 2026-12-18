#!/usr/bin/env bash
set -euo pipefail

# Check the exact staged Git index in a disposable checkout so unstaged working-tree
# changes cannot hide broken code or satisfy a failing check.
repo_root="$(git rev-parse --show-toplevel)"
staged_files="$(git diff --cached --name-only --diff-filter=ACMR)"
if [[ -z "$staged_files" ]]; then
  exit 0
fi

tmp_dir="$(mktemp -d "${TMPDIR:-/tmp}/ba-events-staged-XXXXXX")"
cleanup() {
  rm -rf "$tmp_dir"
}
trap cleanup EXIT

git checkout-index --all --prefix="$tmp_dir/"

if [[ -d "$repo_root/node_modules" ]]; then
  ln -s "$repo_root/node_modules" "$tmp_dir/node_modules"
fi
if [[ -d "$repo_root/src/lib/paraglide" ]]; then
  mkdir -p "$tmp_dir/src/lib"
  # A source symlink sends TypeScript's project service back to the live checkout.
  cp -R "$repo_root/src/lib/paraglide" "$tmp_dir/src/lib/paraglide"
fi

cd "$tmp_dir"

fmt_files=()
lint_files=()
while IFS= read -r file; do
  [[ -z "$file" ]] && continue
  [[ ! -f "$file" ]] && continue
  case "$file" in
    src/lib/paraglide/*|migrations/*|atlas/*) continue ;;
  esac
  case "$file" in
    *.ts|*.tsx|*.js|*.jsx|*.mts|*.cts|*.mjs|*.cjs|*.json)
      fmt_files+=("$file")
      ;;
  esac
  case "$file" in
    *.ts|*.tsx|*.mts|*.cts)
      lint_files+=("$file")
      ;;
  esac
done <<< "$staged_files"

if (( ${#fmt_files[@]} > 0 )); then
  bunx oxfmt --check "${fmt_files[@]}"
fi

if (( ${#lint_files[@]} > 0 )); then
  bunx effect-tsgo oxlint --type-aware --deny-warnings "${lint_files[@]}"
  bunx effect-language-service diagnostics --project tsconfig.json --strict --format text
  bunx tsc --noEmit
fi
