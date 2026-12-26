import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const script = new URL('./commit.sh', import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), 'commit-via-pr-'));
after(() => rmSync(root, { recursive: true, force: true }));

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, env: gitEnv, encoding: 'utf8' }).trim();

// Records each call, and has pull request 7 open once `pr create` ran.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(
  join(bin, 'gh'),
  `#!/usr/bin/env bash
echo "$*" >> "$GH_CALLS"
case "$2" in
  list) if [ -e "$GH_CALLS.open" ]; then echo 7; fi ;;
  create) touch "$GH_CALLS.open" ;;
  view) if [ "$FAKE_HELD" = unreadable ]; then exit 1; fi; echo "$FAKE_HELD" ;;
esac
`,
);
chmodSync(join(bin, 'gh'), 0o755);

let cases = 0;
function repo() {
  const dir = join(root, String(cases++));
  const origin = join(dir, 'origin.git');
  const work = join(dir, 'work');
  mkdirSync(work, { recursive: true });
  git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(work, 'init', '-q', '-b', 'main');
  writeFileSync(join(work, 'data.json'), '1\n');
  writeFileSync(join(work, 'other.txt'), 'a\n');
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'first');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', '-q', 'origin', 'main');
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  return {
    work,
    origin,
    calls: () => readFileSync(calls, 'utf8'),
    run(env = {}) {
      const output = join(dir, 'output');
      writeFileSync(output, '');
      const result = spawnSync(script, {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...gitEnv,
          PATH: `${bin}:${process.env.PATH}`,
          GH_CALLS: calls,
          FAKE_HELD: 'false',
          GITHUB_OUTPUT: output,
          GITHUB_RUN_ID: '42',
          PR_BRANCH: 'bot/data',
          PR_PATHS: 'data.json',
          PR_TITLE: 'chore: data',
          PR_BODY: 'body',
          PR_LABELS: '',
          PR_AUTO_MERGE: 'true',
          GH_TOKEN: 'app',
          DEFAULT_TOKEN: 'default',
          ...env,
        },
      });
      return { status: result.status, stdout: result.stdout, stderr: result.stderr, output: readFileSync(output, 'utf8') };
    },
  };
}

test('does nothing when the files did not change', () => {
  const r = repo();
  writeFileSync(join(r.work, 'other.txt'), 'b\n');
  const { status, output } = r.run();
  assert.equal(status, 0);
  assert.equal(output, 'changed=false\npr=\n');
  assert.equal(r.calls(), '');
  assert.equal(git(r.origin, 'branch', '--list', 'bot/data'), '');
});

test('commits only the given paths, opens a pull request and arms auto-merge', () => {
  const r = repo();
  writeFileSync(join(r.work, 'data.json'), '2\n');
  writeFileSync(join(r.work, 'other.txt'), 'b\n');
  git(r.work, 'add', 'other.txt');
  const { status, stdout, stderr, output } = r.run({ PR_LABELS: 'skip-changeset' });
  assert.equal(status, 0, stderr);
  assert.equal(output, 'changed=true\npr=7\n');
  assert.equal(git(r.origin, 'diff', '--name-only', 'main', 'bot/data'), 'data.json');
  assert.equal(git(r.origin, 'log', '-1', '--format=%an', 'bot/data'), 'github-actions[bot]');
  assert.match(git(r.origin, 'log', '-1', '--format=%B', 'bot/data'), /^chore: data\n\nVerified-by: none \(.*run 42\)$/);
  assert.match(r.calls(), /pr create .*--label skip-changeset/);
  assert.match(r.calls(), /pr merge 7 --auto --squash/);
  assert.doesNotMatch(stdout, /default token/);
});

test('a second run updates the same pull request', () => {
  const r = repo();
  writeFileSync(join(r.work, 'data.json'), '2\n');
  assert.equal(r.run().status, 0);
  git(r.work, 'checkout', '-q', 'main');
  writeFileSync(join(r.work, 'data.json'), '3\n');
  const { status, stderr, output } = r.run();
  assert.equal(status, 0, stderr);
  assert.equal(output, 'changed=true\npr=7\n');
  assert.equal(git(r.origin, 'show', 'bot/data:data.json'), '3');
  assert.equal(r.calls().match(/pr create/g).length, 1);
});

for (const held of ['true', 'unreadable']) {
  test(`leaves auto-merge off when the hold check says ${held}`, () => {
    const r = repo();
    writeFileSync(join(r.work, 'data.json'), '2\n');
    const { status, stdout } = r.run({ FAKE_HELD: held });
    assert.equal(status, 0);
    assert.match(stdout, /is held/);
    assert.doesNotMatch(r.calls(), /pr merge/);
  });
}

test('auto-merge can be turned off, and the default token gives a warning', () => {
  const r = repo();
  writeFileSync(join(r.work, 'data.json'), '2\n');
  const { status, stdout } = r.run({ PR_AUTO_MERGE: 'false', GH_TOKEN: 'default' });
  assert.equal(status, 0);
  assert.match(stdout, /::warning title=Pull request opened with the default token/);
  assert.doesNotMatch(r.calls(), /pr merge/);
});

test('skips the developer git hooks, which would run the whole local check chain in CI', () => {
  const r = repo();
  const seen = join(r.work, '..', 'hook-env');
  const hook = join(r.work, '.git', 'hooks', 'pre-commit');
  mkdirSync(join(r.work, '.git', 'hooks'), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\necho "$LEFTHOOK $HUSKY" > '${seen}'\n`);
  chmodSync(hook, 0o755);
  writeFileSync(join(r.work, 'data.json'), '2\n');
  assert.equal(r.run().status, 0);
  assert.equal(readFileSync(seen, 'utf8'), '0 0\n');
});

test('fails without paths', () => {
  const r = repo();
  assert.equal(r.run({ PR_PATHS: ' \n ' }).status, 1);
  assert.equal(existsSync(join(r.work, '.git', 'refs', 'heads', 'bot')), false);
});
