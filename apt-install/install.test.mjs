import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'apt-install-'));
after(() => rmSync(root, { recursive: true, force: true }));

const bin = join(root, 'bin');
const etc = join(root, 'etc');
mkdirSync(bin);
mkdirSync(join(etc, 'sources.list.d'), { recursive: true });
writeFileSync(join(etc, 'sources.list'), '');
writeFileSync(join(etc, 'sources.list.d/ubuntu.sources'), 'ubuntu');
writeFileSync(join(etc, 'sources.list.d/google-chrome.list'), 'chrome');
const tool = (name, body) => writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
tool('sudo', 'exec env "$@"');
tool('dpkg-query', 'for last; do :; done; case " $INSTALLED " in *" $last "*) printf installed;; *) exit 1;; esac');
// Logs each call with the source files it can see, and fails the first $FAILS installs.
tool(
  'apt-get',
  `for a; do case "$a" in Dir::Etc::sourceparts=*) seen=" sees:$(ls "\${a#*=}" | tr '\\n' ' ')";; esac; done
echo "suspend=\${NEEDRESTART_SUSPEND:-} $*\${seen:-}" >> "$LOG"
case " $* " in *" install "*) n=$(grep -c ' install ' "$LOG"); [ "$n" -gt "$FAILS" ];; esac`,
);

let n = 0;
const run = (packages, { installed = '', fails = 0 } = {}) => {
  const log = join(root, `log${++n}`);
  const { status, stdout } = spawnSync('bash', [new URL('install.sh', import.meta.url).pathname], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, APT_PACKAGES: packages, APT_SOURCES_DIR: etc, INSTALLED: installed, FAILS: String(fails), LOG: log },
  });
  return { status, stdout, calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [] };
};

test('installs with the lists the image has, without looking for services to restart', () => {
  const { status, calls } = run('zsh\n  fish\n');
  assert.equal(status, 0);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^suspend=1 .*install -y zsh fish$/);
});

test('installs only what is missing, and calls apt for nothing else', () => {
  assert.match(run('zsh fish', { installed: 'zsh' }).calls[0], /install -y fish$/);
  assert.deepEqual(run('zsh fish', { installed: 'zsh fish' }).calls, []);
});

test("a failed install refreshes only Ubuntu's own lists and tries again", () => {
  const { status, calls } = run('zsh', { fails: 1 });
  assert.equal(status, 0);
  assert.equal(calls.length, 3);
  assert.match(calls[1], / update .*sees:ubuntu\.sources\s*$/);
  assert.doesNotMatch(calls[1], /chrome/);
});

test('fails when the package cannot be installed', () => {
  assert.notEqual(run('zsh', { fails: 2 }).status, 0);
});

test('refuses anything that is not a package name', () => {
  for (const bad of ['-o', '--allow-unauthenticated', 'zsh;ls', './x.deb']) {
    const { status, stdout, calls } = run(`zsh ${bad}`);
    assert.equal(status, 1, bad);
    assert.match(stdout, /is not a package name/);
    assert.deepEqual(calls, []);
  }
});
