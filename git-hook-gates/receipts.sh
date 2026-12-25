#!/usr/bin/env bash
# Every non-merge commit in the pull request carries a Verified-by receipt.
set -euo pipefail
if [ "$HEAD_REF" = "changeset-release/main" ]; then echo "The Version PR's commits come from changesets: exempt."; exit 0; fi
case "$PR_AUTHOR" in *"[bot]") echo "$PR_AUTHOR opened this PR: exempt."; exit 0 ;; esac
# Assigned first: inside `for … in $(…)` a git failure would read as "no commits" and pass.
if [ "$(git rev-parse --is-shallow-repository)" = true ] || ! commits=$(git rev-list --no-merges "$BASE_SHA..$HEAD_SHA"); then
  echo "::error::The pull request's commits are not in this checkout. fix: set \`fetch-depth: 0\` on actions/checkout."
  exit 1
fi
failed=0
for sha in $commits; do
  git log -1 --format=%B "$sha" > "$RUNNER_TEMP/message"
  # One session per commit, so the gate's two-blocks-then-pass escape never applies here.
  if ! PROVEDONE_SESSION="ci-$sha" npx --yes provedone@1.0.1 gate "$RUNNER_TEMP/message" --mode enforce --quiet; then
    echo "::error::$(git log -1 --format='%h %s' "$sha") carries no receipt. fix: reword it with \`Verified-by: <command> -> exit 0\` or \`Verified-by: none (<why no check applies>)\` beside Co-Authored-By:, then force-push."
    failed=1
  fi
done
exit "$failed"
