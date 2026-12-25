import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'triggerlist-protect-'));
after(() => rmSync(root, { recursive: true, force: true }));

// Stands in for triggerlist: checks its arguments, then answers as FAKE says.
const fake = join(root, 'fake.mjs');
writeFileSync(
  fake,
  `const [cmd, base, flag] = process.argv.slice(2);
if (cmd !== 'protect' || base !== 'abc123') process.exit(9);
if (process.env.FAKE === 'broken') { console.error('no such commit'); process.exit(2); }
const flagged = process.env.FAKE === 'flagged';
console.log(flag === '--json'
  ? JSON.stringify({ data: { flagged, gates: flagged ? ['g'] : [], code: ['a', 'b'] } })
  : 'text report');\n`,
);

const run = (mode) => {
  const summary = join(root, `${mode}.md`);
  const r = spawnSync(join(import.meta.dirname, 'protect.sh'), {
    encoding: 'utf8',
    env: { ...process.env, FAKE: mode, BASE_SHA: 'abc123', TRIGGERLIST: `node ${fake}`, RUNNER_TEMP: root, GITHUB_STEP_SUMMARY: summary },
  });
  return { code: r.status, out: r.stdout, summary: readFileSync(summary, 'utf8') };
};

test('a clean pull request passes without a warning', () => {
  const r = run('clean');
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /::warning/);
  assert.match(r.summary, /text report/);
});

test('a flagged pull request passes with a warning', () => {
  const r = run('flagged');
  assert.equal(r.code, 0);
  assert.match(r.out, /::warning title=triggerlist protect::1 gate file\(s\) changed with 2 other file\(s\)/);
});

test('triggerlist failing fails the step and still writes the summary', () => {
  const r = run('broken');
  assert.equal(r.code, 2);
  assert.match(r.summary, /no such commit/);
});
