#!/usr/bin/env bash
# Comment on the open issue titled exactly $TITLE, or open it.
set -euo pipefail

# The jobs are a detail: a report without them still beats no report.
jobs=$(gh api --paginate "repos/$GH_REPO/actions/runs/$RUN_ID/attempts/$ATTEMPT/jobs?per_page=100" \
  --jq '.jobs[] | select(.conclusion | IN("failure", "cancelled", "timed_out")) | "- `\(.name)`: \(.conclusion)"') || jobs=""

text="${BODY:+$BODY$'\n\n'}${jobs:+Failed jobs:$'\n\n'$jobs$'\n\n'}[Run]($RUN_URL)"

# The issues list, not search: search lags behind, and a miss would open a second issue.
numbers=$(gh api --paginate "repos/$GH_REPO/issues?state=open&per_page=100" \
  --jq '.[] | select(.pull_request == null and .title == env.TITLE) | .number')
issue=${numbers%%$'\n'*}

if [ -n "$issue" ]; then
  gh issue comment "$issue" --body "$text"
else
  if [ -n "$LABEL" ]; then
    gh label create "$LABEL" --color B60205 --description "A scheduled run failed" 2>/dev/null || true
    url=$(gh issue create --title "$TITLE" --body "$text" --label "$LABEL")
  else
    url=$(gh issue create --title "$TITLE" --body "$text")
  fi
  issue=${url##*/}
fi
echo "issue=$issue" >> "$GITHUB_OUTPUT"
echo "Reported on #$issue"
