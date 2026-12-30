#!/usr/bin/env bash
set -euo pipefail

# Removes only clean, unlocked, non-nested worktrees under .worktrees/ without local env files
# whose HEAD is already merged into origin/main. Never touches the main checkout, current worktree,
# dirty/untracked worktrees, or unmerged branches.
# Note: newly branched worktrees with zero commits of their own have HEAD as an ancestor of
# origin/main and count as eligible; run with --dry-run first. Compatible with bash 3.2.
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
current_top=$(git rev-parse --show-toplevel 2>/dev/null || true)
if [[ -n "$current_top" && -d "$current_top" ]]; then
  current_top=$(cd "$current_top" && pwd -P)
fi

git -C "$repo_root" fetch origin main >/dev/null 2>&1 || true

all_worktrees=()
all_real_paths=()
all_locked=()
current_wt=""
current_locked=0

record_worktree() {
  local wt=$1
  local locked=$2
  [[ -n "$wt" ]] || return 0
  local real="$wt"
  if [[ -d "$wt" ]]; then
    real=$(cd "$wt" && pwd -P)
  fi
  all_worktrees+=("$wt")
  all_real_paths+=("$real")
  all_locked+=("$locked")
}

while IFS= read -r line; do
  case "$line" in
    "worktree "*)
      record_worktree "$current_wt" "$current_locked"
      current_wt="${line#worktree }"
      current_locked=0
      ;;
    "locked"|"locked "*)
      current_locked=1
      ;;
    "")
      record_worktree "$current_wt" "$current_locked"
      current_wt=""
      current_locked=0
      ;;
  esac
done < <(git -C "$repo_root" worktree list --porcelain; printf '\n')
record_worktree "$current_wt" "$current_locked"

removed=0
skipped=0

has_nested_worktree() {
  local wt_real=$1
  local other
  for other in ${all_real_paths[@]+"${all_real_paths[@]}"}; do
    if [[ "$other" != "$wt_real" && "$other" == "$wt_real/"* ]]; then
      return 0
    fi
  done
  return 1
}

process_worktree() {
  local wt=$1
  local wt_real=$2
  local locked=$3
  local rel="${wt#"$managed_prefix"}"
  if [[ "$wt" != "$managed_prefix"* || -z "$rel" || "$rel" == */* ]]; then
    return 0
  fi
  if [[ ! -d "$wt" ]]; then
    if (( dry_run == 1 )); then
      printf 'stale %s (directory missing; would prune metadata)\n' "$wt"
    else
      printf 'stale %s (directory missing; pruned metadata)\n' "$wt"
    fi
    return 0
  fi
  if [[ -n "$current_top" && "$wt_real" == "$current_top" ]]; then
    printf 'keep  %s (current worktree)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  if (( locked == 1 )); then
    printf 'keep  %s (locked worktree)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  if has_nested_worktree "$wt_real"; then
    printf 'keep  %s (contains nested worktree)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  local wt_status
  if ! wt_status=$(git -C "$wt" status --porcelain --untracked-files=all 2>/dev/null); then
    printf 'keep  %s (could not inspect status)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  if [[ -n "$wt_status" ]]; then
    printf 'keep  %s (uncommitted or untracked changes)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  local env_out=""
  local env_rc=0
  env_out=$(find "$wt" \
    \( -name .git -o -name node_modules \) -prune -o \
    \( -iname '.env' -o -iname '.env.*' -o -iname '.dev.vars' -o -iname '.dev.vars.*' \) \
    ! -iname '.env.example' \
    -print -quit 2>/dev/null) || env_rc=$?
  if (( env_rc != 0 )); then
    printf 'keep  %s (could not scan for local env files)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  if [[ -n "$env_out" ]]; then
    printf 'keep  %s (contains local env file %s)\n' "$wt" "${env_out#"$wt/"}"
    skipped=$((skipped + 1))
    return 0
  fi
  local wt_head
  if ! wt_head=$(git -C "$wt" rev-parse --verify HEAD 2>/dev/null); then
    printf 'keep  %s (could not resolve HEAD)\n' "$wt"
    skipped=$((skipped + 1))
    return 0
  fi
  if git -C "$repo_root" merge-base --is-ancestor "$wt_head" origin/main 2>/dev/null; then
    if (( dry_run == 1 )); then
      printf 'would remove %s (clean and merged into origin/main)\n' "$wt"
      removed=$((removed + 1))
    elif git -C "$repo_root" worktree remove "$wt" >/dev/null 2>&1; then
      printf 'removed %s\n' "$wt"
      removed=$((removed + 1))
    else
      printf 'keep  %s (could not remove worktree)\n' "$wt"
      skipped=$((skipped + 1))
    fi
  else
    printf 'keep  %s (not merged into origin/main)\n' "$wt"
    skipped=$((skipped + 1))
  fi
}

count=${#all_worktrees[@]}
idx=0
while (( idx < count )); do
  process_worktree "${all_worktrees[$idx]}" "${all_real_paths[$idx]}" "${all_locked[$idx]}"
  idx=$((idx + 1))
done

if (( dry_run == 0 )); then
  git -C "$repo_root" worktree prune
fi

printf 'Summary: %d %s, %d kept.\n' "$removed" "$( (( dry_run == 1 )) && echo 'eligible' || echo 'removed' )" "$skipped"
