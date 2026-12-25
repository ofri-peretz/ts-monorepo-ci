#!/usr/bin/env bash
# Checks the current repository's hooks against the hookset tag its lefthook.yml pins.
set -euo pipefail
ref=$(grep -oE "hookset@[0-9]+\.[0-9]+\.[0-9]+[^[:space:]\"']*" lefthook.yml 2>/dev/null | head -1 || true)
if [ -z "$ref" ]; then
  echo "::error::lefthook.yml pins no hookset@<version> tag. fix: run \`hookset init\` (burgee packages/hookset)."
  exit 1
fi
# Outside the workspace, so no later lint or type check reads it.
work=$(mktemp -d "$RUNNER_TEMP/hookset.XXXXXX")
trap 'rm -rf "$work"' EXIT
git clone --quiet --depth 1 --filter=blob:none --sparse --branch "$ref" "$HOOKSET_REPOSITORY" "$work/burgee"
git -C "$work/burgee" sparse-checkout set packages/hookset
export HOOKSET="$work/burgee/packages/hookset"
failed=0
node --input-type=module -e '
  const { HOOKSET } = process.env;
  const core = await import(`${HOOKSET}/src/core.ts`);
  const result = core.checkRepo(process.cwd(), HOOKSET);
  console.log(core.checkText(result));
  for (const p of result.problems) console.log(`::${p.severity === "error" ? "error" : "warning"}::${p.message} — fix: ${p.fix}`);
  process.exitCode = result.ok ? 0 : 1;
' || failed=1
if [ -f "$HOOKSET/src/context.ts" ]; then
  node --input-type=module -e '
    const context = await import(`${process.env.HOOKSET}/src/context.ts`);
    const result = context.checkContext(process.cwd());
    console.log(context.contextText(result));
    if (!result.ok) console.log(`::error::${result.error} — fix: ${result.fix}`);
    process.exitCode = result.ok ? 0 : 1;
  ' || failed=1
else
  echo "hookset context needs hookset@1.1.0 or later; this repo pins an older tag."
fi
exit "$failed"
