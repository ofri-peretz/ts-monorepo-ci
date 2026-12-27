import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const GUARD = fileURLToPath(new URL('./guard.rb', import.meta.url));
const TOKEN = 'env:\n  T: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}\n';

function guard(files) {
  const dir = mkdtempSync(join(tmpdir(), 'trigger-guard-'));
  try {
    mkdirSync(join(dir, '.github/workflows'), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, '.github/workflows', name), text);
    const { status, stdout, stderr } = spawnSync('ruby', [GUARD], { cwd: dir, encoding: 'utf8' });
    return { status, out: stdout + stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a token on an event an outsider can start fails and names the file and event', () => {
  for (const on of ['on: issue_comment', 'on: [push, issue_comment]', 'on:\n  issue_comment:\n    types: [created]', '"on": issue_comment']) {
    const { status, out } = guard({ 'a.yml': `${on}\n${TOKEN}` });
    assert.equal(status, 1, out);
    assert.match(out, /file=\.github\/workflows\/a\.yml::`issue_comment`/);
  }
});

test('an API key counts as a token, and .yaml files are read', () => {
  assert.equal(guard({ 'a.yaml': 'on: pull_request_target\nenv:\n  K: ${{ secrets.ANTHROPIC_API_KEY }}\n' }).status, 1);
});

test('a token on a pull request, or an outsider event without a token, passes', () => {
  assert.equal(guard({ 'a.yml': `on: pull_request\n${TOKEN}`, 'b.yml': 'on: issue_comment\n' }).status, 0);
});

test('no workflows at all is an error, not a pass', () => {
  assert.equal(guard({}).status, 1);
});
