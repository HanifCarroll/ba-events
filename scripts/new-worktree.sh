#!/usr/bin/env bash
set -euo pipefail

# Creates an isolated git worktree under .worktrees/<slug> and installs locked dependencies.
# Compatible with macOS bash 3.2.
usage() {
  printf 'Usage: scripts/new-worktree.sh <slug> [branch] [base]\n' >&2
  exit 1
}

[[ $# -ge 1 && $# -le 3 ]] || usage
slug=$1
branch=${2:-"feat/$slug"}
base=${3:-origin/main}

if [[ ! "$slug" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]; then
  printf 'Invalid worktree slug: %s\n' "$slug" >&2
  exit 1
fi

common_dir=$(git rev-parse --path-format=absolute --git-common-dir)
repo_root=$(cd "$(dirname "$common_dir")" && pwd -P)
worktree_dir="$repo_root/.worktrees/$slug"

if [[ -e "$worktree_dir" ]]; then
  printf 'Worktree path already exists: %s\n' "$worktree_dir" >&2
  exit 1
fi

git -C "$repo_root" fetch origin
mkdir -p "$repo_root/.worktrees"

if git -C "$repo_root" show-ref --verify --quiet "refs/heads/$branch"; then
  git -C "$repo_root" worktree add "$worktree_dir" "$branch"
else
  git -C "$repo_root" worktree add --no-track "$worktree_dir" -b "$branch" "$base"
fi

(cd "$worktree_dir" && bun install --frozen-lockfile)
printf 'Ready: %s (%s)\n' "$worktree_dir" "$branch"
