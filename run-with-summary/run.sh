#!/usr/bin/env bash
# Runs RWS_RUN and copies its output to the log. pipefail keeps the command's own exit code.
set -o pipefail
log="${RWS_LOG:-$RUNNER_TEMP/run-with-summary.log}"
bash -eo pipefail -c "$RWS_RUN" 2>&1 | tee "$log"
