#!/usr/bin/env bash
# Flagged = a warning; triggerlist itself failing = a failed step.
set -euo pipefail
read -ra triggerlist <<< "$TRIGGERLIST"
log="$RUNNER_TEMP/triggerlist-protect.log"
json="$RUNNER_TEMP/triggerlist-protect.json"

summary() {
  { printf '## triggerlist protect\n\n~~~\n'; cat "$log"; printf '~~~\n'; } >> "$GITHUB_STEP_SUMMARY"
}
trap summary EXIT

"${triggerlist[@]}" protect "$BASE_SHA" 2>&1 | tee "$log"
"${triggerlist[@]}" protect "$BASE_SHA" --json > "$json"
node -e '
  const { data } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  if (data.flagged) console.log(`::warning title=triggerlist protect::${data.gates.length} gate file(s) changed with ${data.code.length} other file(s); observe mode, not failing`);
' "$json"
