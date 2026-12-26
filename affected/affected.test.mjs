import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'affected-'));
after(() => rmSync(root, { recursive: true, force: true }));

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', env: gitEnv }).trim();
const write = (cwd, file, text = file) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
};
const commit = (cwd, message) => (git(cwd, 'add', '-A'), git(cwd, 'commit', '-qm', message), git(cwd, 'rev-parse', 'HEAD'));

// main moves on after the pull request started: packages/b changes there, and must not count.
const origin = join(root, 'origin');
mkdirSync(origin);
git(origin, 'init', '-qb', 'main');
git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
for (const f of ['packages/a/src/x.ts', 'packages/a/README.md', 'packages/b/src/y.ts', 'old/z.ts']) write(origin, f, `${f}\n`.repeat(9));
commit(origin, 'base');
git(origin, 'checkout', '-qb', 'pr');
write(origin, 'packages/a/src/x.ts', 'changed');
write(origin, 'packages/a/README.md', 'changed');
mkdirSync(join(origin, 'new'));
renameSync(join(origin, 'old/z.ts'), join(origin, 'new/z.ts'));
const prHead = commit(origin, 'pr');
git(origin, 'checkout', '-q', 'main');
write(origin, 'packages/b/src/y.ts', 'changed on main');
const base = commit(origin, 'main moves on');
git(origin, 'merge', '-q', '--no-ff', '-m', 'merge', 'pr');
const merge = git(origin, 'rev-parse', 'HEAD');

let n = 0;
const use = (paths, { sha = merge, event = 'pull_request', baseSha = base, offline = false } = {}) => {
  const cwd = join(root, `clone${++n}`);
  mkdirSync(cwd);
  git(cwd, 'init', '-q');
  git(cwd, 'remote', 'add', 'origin', `file://${origin}`);
  git(cwd, 'fetch', '-q', '--depth=1', 'origin', sha);
  git(cwd, 'checkout', '-q', sha);
  if (offline) git(cwd, 'remote', 'set-url', 'origin', `file://${root}/gone`);
  const output = join(root, `out${n}`);
  writeFileSync(output, '');
  const env = { ...gitEnv, AFFECTED_PATHS: paths, AFFECTED_BASE: baseSha, GITHUB_EVENT_NAME: event, GITHUB_SHA: merge, GITHUB_OUTPUT: output, RUNNER_TEMP: root };
  const r = spawnSync(join(import.meta.dirname, 'affected.sh'), { cwd, encoding: 'utf8', env });
  const out = Object.fromEntries(readFileSync(output, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s)));
  return { code: r.status, log: r.stdout, hit: out.hit, files: out.files && readFileSync(out.files, 'utf8').split('\n').filter(Boolean) };
};

test('a change the pull request makes is a hit, with its files', () => {
  assert.deepEqual(use('packages/*/src/**').files, ['packages/a/src/x.ts']);
  assert.equal(use('packages/*/src/**').hit, 'true');
});

test('a change that only main made is not', () => {
  const r = use('packages/b/**');
  assert.equal(r.hit, 'false');
  assert.deepEqual(r.files, []);
});

test('a checkout of the pull request\'s own commit gives the same answers', () => {
  assert.equal(use('packages/b/**', { sha: prHead }).hit, 'false');
  assert.deepEqual(use('packages/a/**', { sha: prHead }).files, ['packages/a/README.md', 'packages/a/src/x.ts']);
});

test('! leaves files out, wherever it stands, and comments and blank lines are skipped', () => {
  const r = use('!**/*.md\n\n  # the packages\n  packages/a/**  \n');
  assert.deepEqual(r.files, ['packages/a/src/x.ts']);
  assert.equal(use('packages/a/*.md\n!**/*.md').hit, 'false');
});

test('* stays inside one folder', () => {
  assert.equal(use('packages/*').hit, 'true', 'matches no file at all, so the answer is yes');
  assert.match(use('packages/*').log, /no file matches packages\/\*/);
});

test('a renamed file counts under its old name too', () => {
  assert.deepEqual(use('old/**').files, ['old/z.ts']);
});

test('what cannot be read is a yes, and says so', () => {
  for (const r of [use('packages/b/**', { offline: true }), use('packages/b/**', { sha: prHead, offline: true }), use('pakages/**')]) {
    assert.equal(r.code, 0);
    assert.equal(r.hit, 'true');
    assert.match(r.log, /::warning title=affected::/);
  }
});

test('other events always run', () => {
  assert.equal(use('packages/b/**', { event: 'push' }).hit, 'true');
  assert.equal(use('packages/b/**', { event: 'schedule' }).hit, 'true');
});

test('no paths is a mistake, not a yes', () => {
  const r = use('!docs/**\n');
  assert.equal(r.code, 1);
  assert.equal(r.hit, undefined);
});
