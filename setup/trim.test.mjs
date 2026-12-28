import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

const glibc = process.platform === 'linux' && Boolean(process.report.getReport().header.glibcVersionRuntime);
const packages = {
  '': { dependencies: { next: '1.0.0' } },
  'node_modules/next': { version: '1.0.0' },
  'node_modules/next/node_modules/inner': { version: '1.0.0' },
  'node_modules/@x/cli-linux-x64-gnu': { version: '1.0.0', optional: true },
  'node_modules/@x/cli-linux-x64-musl': { version: '1.0.0', optional: true },
  'node_modules/next/node_modules/@img/sharp-linuxmusl-x64': { version: '1.0.0', optional: true },
};
let root;
const run = (script, LEAVE_OUT = '') =>
  spawnSync(process.execPath, [join(import.meta.dirname, script)], { cwd: root, env: { ...process.env, LEAVE_OUT }, encoding: 'utf8' });
const has = (dir) => existsSync(join(root, dir));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'trim-'));
  for (const [dir, entry] of Object.entries(packages)) {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify(dir ? { version: entry.version } : entry));
  }
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ packages }));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('drops musl builds on glibc only, and the tree still matches the lockfile', () => {
  assert.equal(run('trim.mjs').status, 0);
  assert.equal(has('node_modules/@x/cli-linux-x64-musl'), !glibc);
  assert.equal(has('node_modules/next/node_modules/@img/sharp-linuxmusl-x64'), !glibc);
  assert.ok(has('node_modules/@x/cli-linux-x64-gnu') && has('node_modules/next'));
  assert.equal(run('check-lockfile.mjs').status, 0);
});

test('a package left out on purpose is accepted, one that is just missing is not', () => {
  assert.equal(run('trim.mjs', 'node_modules/nex*\n').status, 0);
  assert.ok(!has('node_modules/next'));
  assert.equal(run('check-lockfile.mjs', 'node_modules/nex*\n').status, 0);
  const plain = run('check-lockfile.mjs');
  assert.equal(plain.status, 1);
  assert.match(plain.stdout, /node_modules\/next is not installed/);
});

test('refuses to delete outside node_modules', () => {
  for (const pattern of ['packages/*', 'node_modules/../src', '/etc']) assert.equal(run('trim.mjs', pattern).status, 1);
  assert.ok(has('node_modules/next'));
});

test('accepts a pin of the locked version, and no other version', () => {
  const pin = (next) => writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { next } }));
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({ packages: { ...packages, '': { dependencies: { next: '^1.0.0' } } } }),
  );
  pin('1.0.0');
  assert.equal(run('check-lockfile.mjs').status, 0);
  for (const other of ['1.0.1', '~1.0.0', undefined]) {
    pin(other);
    const refused = run('check-lockfile.mjs');
    assert.equal(refused.status, 1);
    assert.match(refused.stdout, /next is .*package-lock\.json has \^1\.0\.0/);
  }
});
