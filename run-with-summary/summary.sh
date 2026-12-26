#!/usr/bin/env bash
# Adds the log to the run's summary.
set -eu
log="${RWS_LOG:-$RUNNER_TEMP/run-with-summary.log}"
{
  printf '## %s\n\n~~~~\n' "$RWS_TITLE"
  # GitHub drops a step's summary over 1 MiB, so a long log keeps its end.
  if [ -s "$log" ]; then tail -c 900000 "$log"; else echo '(no output)'; fi
  printf '\n~~~~\n'
} >> "$GITHUB_STEP_SUMMARY"
# Two uses in one job must not show each other's log.
[ -n "${RWS_LOG:-}" ] || rm -f "$log"
