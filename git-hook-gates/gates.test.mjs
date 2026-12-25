import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const here = import.meta.dirname;
const root = mkdtempSync(join(tmpdir(), 'git-hook-gates-'));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (cwd, ...args) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args],
    { cwd, encoding: 'utf8' },
  ).trim();
const put = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const run = (script, cwd, env) => {
  const r = spawnSync(join(here, script), { cwd, encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: root, ...env } });
  return { code: r.status, out: r.stdout + r.stderr };
};

// A hookset whose verdict is the caller's `verdict` file.
const presets = join(root, 'presets');
put(
  join(presets, 'packages/hookset/src/core.ts'),
  `import { readFileSync } from 'node:fs';
export const checkRepo = (cwd: string) => {
  const ok = readFileSync(cwd + '/verdict', 'utf8') === 'ok';
  return { ok, problems: ok ? [] : [{ severity: 'error', message: 'drifted', fix: 'sync' }] };
};
export const checkText = () => 'checked';\n`,
);
git(presets, 'init', '-q');
git(presets, 'add', '.');
git(presets, 'commit', '-qm', 'x');
git(presets, 'tag', 'hookset@1.2.3');

const caller = (name, verdict, lefthook) => {
  const dir = join(root, name);
  put(join(dir, 'verdict'), verdict);
  put(join(dir, 'lefthook.yml'), lefthook);
  return dir;
};
const hooks = (dir) => run('hooks.sh', dir, { HOOKSET_REPOSITORY: `file://${presets}` });

test('hooks that match the pinned presets pass, and hooks that drifted fail', () => {
  const pinned = "ref: 'hookset@1.2.3'\n";
  const good = hooks(caller('good', 'ok', pinned));
  assert.equal(good.code, 0, good.out);
  const bad = hooks(caller('bad', 'no', pinned));
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /::error::drifted — fix: sync/);
});

test('a missing pin, or a tag that does not exist, fails', () => {
  assert.match(hooks(caller('unpinned', 'ok', 'x: 1\n')).out, /pins no hookset/);
  assert.notEqual(hooks(caller('gone', 'ok', 'ref: hookset@9.9.9\n')).code, 0);
});

// A pull request of one commit, and an `npx` that passes a message holding a receipt.
const repo = join(root, 'repo');
put(join(repo, 'a'), '1');
git(repo, 'init', '-q');
git(repo, 'add', '.');
git(repo, 'commit', '-qm', 'base');
const base = git(repo, 'rev-parse', 'HEAD');
const commit = (message) => {
  git(repo, 'commit', '-q', '--allow-empty', '-m', message);
  return git(repo, 'rev-parse', 'HEAD');
};
const bin = join(root, 'bin');
put(join(bin, 'npx'), '#!/bin/sh\ngrep -q "^Verified-by:" "$4"\n');
chmodSync(join(bin, 'npx'), 0o755);
const receipts = (cwd, head, env = {}) =>
  run('receipts.sh', cwd, { PATH: `${bin}:${process.env.PATH}`, BASE_SHA: base, HEAD_SHA: head, HEAD_REF: 'feat/x', PR_AUTHOR: 'someone', ...env });

test('every commit needs a receipt; the Version PR and bots are exempt', () => {
  const good = commit('one\n\nVerified-by: npm test -> exit 0');
  assert.equal(receipts(repo, good).code, 0);
  const bad = commit('two');
  const r = receipts(repo, bad);
  assert.equal(r.code, 1);
  assert.match(r.out, /two carries no receipt/);
  assert.equal(receipts(repo, bad, { PR_AUTHOR: 'dependabot[bot]' }).code, 0);
  assert.equal(receipts(repo, bad, { HEAD_REF: 'changeset-release/main' }).code, 0);
});

test('a checkout without the commits fails instead of passing on nothing', () => {
  const shallow = join(root, 'shallow');
  git(root, 'clone', '-q', '--depth', '1', `file://${repo}`, shallow);
  const r = receipts(shallow, git(shallow, 'rev-parse', 'HEAD'));
  assert.equal(r.code, 1);
  assert.match(r.out, /fetch-depth: 0/);
});
