import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'run-with-summary-'));
after(() => rmSync(root, { recursive: true, force: true }));

let n = 0;
const use = (command, log = '') => {
  const summary = join(root, `${++n}.md`);
  const env = {
    ...process.env, RWS_RUN: command, RWS_LOG: log, RWS_TITLE: 'My check',
    RUNNER_TEMP: root, GITHUB_STEP_SUMMARY: summary, FROM_CALLER: 'kept',
  };
  const sh = (file) => spawnSync(join(import.meta.dirname, file), { encoding: 'utf8', env, maxBuffer: 1e8 });
  const ran = sh('run.sh');
  assert.equal(sh('summary.sh').status, 0);
  return { code: ran.status, out: ran.stdout, summary: readFileSync(summary, 'utf8') };
};

test('output and errors reach the job log and the summary', () => {
  const r = use('echo "$FROM_CALLER"; echo oops >&2');
  assert.equal(r.code, 0);
  assert.match(r.out, /kept\noops/);
  assert.equal(r.summary, '## My check\n\n~~~~\nkept\noops\n\n~~~~\n');
});

test('a failing command fails with its own exit code and is still summarised', () => {
  const r = use('echo before; (exit 7); echo after');
  assert.equal(r.code, 7);
  assert.match(r.summary, /before/);
  assert.doesNotMatch(r.summary, /after/);
  assert.equal(use('(exit 3) | cat').code, 3);
});

test('a second use without output does not show the first one\'s log', () => {
  use('echo first');
  assert.match(use('true').summary, /\(no output\)/);
});

test('a chosen log file is kept', () => {
  const log = join(root, 'kept.log');
  use('echo hello', log);
  assert.ok(existsSync(log));
  assert.equal(readFileSync(log, 'utf8'), 'hello\n');
});

test('a log over the summary limit keeps its end', () => {
  const r = use('head -c 1200000 /dev/zero | tr "\\0" x; echo THE-END');
  assert.ok(r.summary.length < 1024 * 1024);
  assert.match(r.summary, /THE-END/);
});
