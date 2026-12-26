#!/usr/bin/env bash
# Writes hit and files to GITHUB_OUTPUT. Every doubt ends in hit=true: a check that runs for nothing
# costs seconds, a check that is skipped by mistake costs a bug.
set -uo pipefail

files=$(mktemp "$RUNNER_TEMP/affected.XXXXXX") || exit 1
answer() {
  echo "affected: $1 ($2)"
  { echo "hit=$1"; echo "files=$files"; } >> "$GITHUB_OUTPUT"
  exit 0
}
unsure() {
  : > "$files"
  echo "::warning title=affected::$1. Answering yes, so nothing is skipped."
  answer true "$1"
}

include=() exclude=()
while IFS= read -r line || [ -n "$line" ]; do
  line="${line#"${line%%[![:space:]]*}"}"
  line="${line%"${line##*[![:space:]]}"}"
  case "$line" in
    '' | '#'*) ;;
    '!'*) exclude+=(":(top,glob,exclude)${line#!}") ;;
    *) include+=(":(top,glob)$line") ;;
  esac
done <<< "$AFFECTED_PATHS"
[ "${#include[@]}" -gt 0 ] || { echo "::error title=affected::paths names nothing to look for"; exit 1; }

case "$GITHUB_EVENT_NAME" in
  pull_request | pull_request_target) ;;
  *) answer true "not a pull request" ;;
esac

has() { git rev-parse --verify --quiet "$1^{commit}" > /dev/null; }
head=$(git rev-parse HEAD) || unsure "there is no checkout"
if [ "$GITHUB_EVENT_NAME" = pull_request ] && [ "$head" = "$GITHUB_SHA" ]; then
  # GitHub's merge commit: its first parent is the base branch, so one more commit is all we need.
  has HEAD^1 || git fetch --quiet --no-tags --depth=2 origin "$head" || true
  has HEAD^2 || unsure "the parents of the merge commit could not be fetched"
  base=$(git rev-parse HEAD^1)
else
  for depth in 0 50 500; do
    [ "$depth" = 0 ] || git fetch --quiet --no-tags --depth="$depth" origin "$AFFECTED_BASE" "$head" || true
    base=$(git merge-base "$AFFECTED_BASE" HEAD 2> /dev/null) && break
  done
  [ -n "$base" ] || unsure "no common commit with the base branch"
fi

# A renamed file counts under both names.
git diff --name-only --no-renames "$base" HEAD -- "${include[@]}" ${exclude[@]+"${exclude[@]}"} > "$files" ||
  unsure "git diff failed"
if [ -s "$files" ]; then
  sed 's/^/  /' "$files" | head -50
  answer true "$(wc -l < "$files" | tr -d ' ') matching files changed"
fi
# A path that matches no file, here or on the base, is a typo or was moved: it would skip the check forever.
for path in "${include[@]}"; do
  [ -n "$(git ls-files -- "$path" | head -1)" ] || unsure "no file matches ${path#*)}"
done
answer false "no matching file changed"
