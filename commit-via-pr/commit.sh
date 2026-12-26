#!/usr/bin/env bash
# Commits PR_PATHS to PR_BRANCH, opens or updates its pull request, and arms auto-merge unless held.
set -euo pipefail

read -r -d '' -a paths <<< "$PR_PATHS" || true
if [ "${#paths[@]}" -eq 0 ]; then
  echo "::error::commit-via-pr: \`paths\` is empty."
  exit 1
fi
if [ -z "$(git status --porcelain -- "${paths[@]}")" ]; then
  echo "Nothing to commit under: ${paths[*]}"
  printf 'changed=false\npr=\n' >> "$GITHUB_OUTPUT"
  exit 0
fi

# The checkout keeps its own token as a header that wins over any other login. The empty value clears it.
auth=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')
echo "::add-mask::$auth"
server="http.${GITHUB_SERVER_URL:-https://github.com}/.extraheader"
export GIT_CONFIG_COUNT=2 \
  GIT_CONFIG_KEY_0="$server" GIT_CONFIG_VALUE_0="" \
  GIT_CONFIG_KEY_1="$server" GIT_CONFIG_VALUE_1="AUTHORIZATION: basic $auth"
# An install in CI may have put the developers' git hooks in place; the pull request runs those checks.
export LEFTHOOK=0 HUSKY=0

# A checkout holds one branch, so a bare --force-with-lease has nothing to compare with and is refused.
# With the value read here, a push that lands after this line is still refused.
lease=$(git ls-remote origin "refs/heads/$PR_BRANCH" | cut -f1)

git checkout -q -B "$PR_BRANCH"
git add -- "${paths[@]}"
# Only these paths, even when an earlier step staged something else.
git -c user.name='github-actions[bot]' -c user.email='github-actions[bot]@users.noreply.github.com' \
  commit -q -m "$PR_TITLE" -m "Verified-by: none (data a workflow recorded: run $GITHUB_RUN_ID)" -- "${paths[@]}"
git push -q --force-with-lease="refs/heads/$PR_BRANCH:$lease" origin "HEAD:refs/heads/$PR_BRANCH"

# --base and --limit: --head alone can return several pull requests.
find_pr() {
  gh pr list --head "$PR_BRANCH" --base main --state open --limit 1 --json number --jq '.[0].number // empty'
}
pr=$(find_pr)
if [ -n "$pr" ]; then
  echo "Updated pull request #$pr."
else
  gh pr create --base main --head "$PR_BRANCH" --title "$PR_TITLE" --body "$PR_BODY" ${PR_LABELS:+--label "$PR_LABELS"}
  pr=$(find_pr)
fi
if [ -z "$pr" ]; then
  echo "::error::Pushed $PR_BRANCH but found no pull request for it."
  exit 1
fi
printf 'changed=true\npr=%s\n' "$pr" >> "$GITHUB_OUTPUT"

if [ "$GH_TOKEN" = "$DEFAULT_TOKEN" ]; then
  echo "::warning title=Pull request opened with the default token::#$pr gets no checks, so it will not merge itself. Give commit-via-pr an app's token or a personal one."
fi
[ "$PR_AUTO_MERGE" = true ] || exit 0

# On a pull request that can merge already, --auto merges at once. So look for a hold first, and
# take labels that cannot be read as a hold.
held=$(gh pr view "$pr" --json labels --jq '[.labels[].name]|any(.=="hold" or .=="do-not-merge" or .=="wip")') || held=true
if [ "$held" != false ]; then
  echo "::notice::#$pr is held (hold, do-not-merge or wip, or its labels could not be read); auto-merge stays off."
else
  gh pr merge "$pr" --auto --squash || echo "::warning::Could not turn on auto-merge for #$pr; it is open for a person."
fi
