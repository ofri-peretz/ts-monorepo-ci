import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const SCRIPT = join(import.meta.dirname, 'lock-hash.mjs');

const lock = () => ({
  name: 'repo',
  version: '1.0.0',
  lockfileVersion: 3,
  packages: {
    '': { name: 'repo', version: '1.0.0', workspaces: ['packages/*'], devDependencies: { left: '^1.0.0' } },
    'node_modules/@own/a': { resolved: 'packages/a', link: true },
    'node_modules/@own/b': { resolved: 'packages/b', link: true },
    'node_modules/left': { version: '1.0.0', integrity: 'sha512-one' },
    'packages/a': { name: '@own/a', version: '1.0.0', bin: { a: 'a.js' } },
    'packages/b': { name: '@own/b', version: '1.0.0', dependencies: { '@own/a': '^1.0.0', left: '^1.0.0' } },
  },
});

const hash = (change = () => {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'lock-hash-'));
  try {
    const content = lock();
    change(content.packages, content);
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(content));
    const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    assert.match(stdout, /^[0-9a-f]{64}\n$/);
    return stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('a release of the workspace packages keeps the hash', () => {
  assert.equal(
    hash((packages, top) => {
      top.version = '2.0.0';
      packages[''].version = '2.0.0';
      packages['packages/a'].version = '2.0.0';
      packages['packages/b'].version = '1.0.1';
      packages['packages/b'].dependencies['@own/a'] = '^2.0.0';
    }),
    hash(),
  );
});

const CHANGES = {
  'an installed version': (p) => (p['node_modules/left'].version = '1.0.1'),
  'an integrity': (p) => (p['node_modules/left'].integrity = 'sha512-two'),
  'a new installed package': (p) => (p['node_modules/right'] = { version: '1.0.0' }),
  'a third-party range': (p) => (p['packages/b'].dependencies.left = '^1.0.1'),
  'a dropped sibling dependency': (p) => delete p['packages/b'].dependencies['@own/a'],
  'a bin': (p) => (p['packages/a'].bin = { a: 'other.js' }),
  // The sibling no longer fits the range, so npm installs the published one beside it.
  'a published copy of a sibling': (p) => (p['packages/b/node_modules/@own/a'] = { version: '1.0.0' }),
  'a new workspace package': (p) => (p['packages/c'] = { name: '@own/c', version: '1.0.0' }),
};
for (const [name, change] of Object.entries(CHANGES))
  test(`${name} changes the hash`, () => assert.notEqual(hash(change), hash()));
