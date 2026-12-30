#!/usr/bin/env bash
set -euo pipefail

# Removes only clean worktrees under .worktrees/ whose HEAD is already merged into origin/main.
# Never touches the main checkout, dirty worktrees, or unmerged branches. Compatible with bash 3.2.
dry_run=0
while (( $# > 0 )); do
  case "$1" in
    --dry-run) dry_run=1 ;;
    *)
      printf 'Usage: scripts/prune-worktrees.sh [--dry-run]\n' >&2
      exit 1
      ;;
  esac
  shift
done

common_dir=$(git rev-parse --path-format=absolute --git-common-dir)
repo_root=$(cd "$(dirname "$common_dir")" && pwd -P)
managed_prefix="$repo_root/.worktrees/"

git -C "$repo_root" fetch origin main >/dev/null 2>&1 || true

current_wt=""
removed=0
skipped=0

process_worktree() {
  local wt=$1
  [[ -n "$wt" ]] || return 0
  case "$wt" in
    "$managed_prefix"*) ;;
    *) return 0 ;;
  esac
  if [[ ! -d "$wt" ]]; then
    printf 'stale %s (directory missing; pruned metadata)\n' "$wt"
    return 0
  fi
  if [[ -n "$(git -C "$wt" status --porcelain 2>/dev/null)" ]]; then
    printf 'keep  %s (uncommitted changes)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  if git -C "$repo_root" merge-base --is-ancestor "$(git -C "$wt" rev-parse HEAD)" origin/main 2>/dev/null; then
    if (( dry_run == 1 )); then
      printf 'would remove %s (clean and merged into origin/main)\n' "$wt"
    else
      git -C "$repo_root" worktree remove "$wt"
      printf 'removed %s\n' "$wt"
    fi
    removed=$((removed + 1))
  else
    printf 'keep  %s (not merged into origin/main)\n' "$wt"
    skipped=$((skipped + 1))
  fi
}

while IFS= read -r line; do
  case "$line" in
    "worktree "*)
      process_worktree "$current_wt"
      current_wt="${line#worktree }"
      ;;
    "")
      process_worktree "$current_wt"
      current_wt=""
      ;;
  esac
done < <(git -C "$repo_root" worktree list --porcelain; printf '\n')
process_worktree "$current_wt"

if (( dry_run == 0 )); then
  git -C "$repo_root" worktree prune
fi

printf 'Summary: %d %s, %d kept.\n' "$removed" "$( (( dry_run == 1 )) && echo 'eligible' || echo 'removed' )" "$skipped"
