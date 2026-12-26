import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const script = fileURLToPath(new URL('report.sh', import.meta.url))

// A gh that runs the script's own jq filters on the given data, and logs what it was asked to write.
const FAKE_GH = `#!/usr/bin/env bash
case "$1" in issue|label) printf '%s\\n' "$@" >> "$LOG" ;; esac
case "$1 $2" in
  "issue create") echo "https://github.com/o/r/issues/99" ;;
  "api --paginate")
    case "$3" in
      */jobs*) [ -f "$DATA/jobs.json" ] || { echo "HTTP 403" >&2; exit 1; }; jq -r "$5" "$DATA/jobs.json" ;;
      *) for page in "$DATA"/issues*.json; do jq -r "$5" "$page"; done ;;
    esac ;;
esac
`

function report({ issues = [[]], jobs, logFile, ...env }) {
  const dir = mkdtempSync(join(tmpdir(), 'report-failure-'))
  try {
    writeFileSync(join(dir, 'gh'), FAKE_GH)
    chmodSync(join(dir, 'gh'), 0o755)
    issues.forEach((page, i) => writeFileSync(join(dir, `issues${i}.json`), JSON.stringify(page)))
    if (jobs) writeFileSync(join(dir, 'jobs.json'), JSON.stringify({ jobs }))
    if (logFile !== undefined) writeFileSync(join(dir, 'step.log'), logFile)
    for (const file of ['log', 'output']) writeFileSync(join(dir, file), '')
    const run = spawnSync('bash', [script], {
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        DATA: dir,
        LOG: join(dir, 'log'),
        GITHUB_OUTPUT: join(dir, 'output'),
        GH_REPO: 'o/r',
        TITLE: 'Nightly failed',
        BODY: '',
        LABEL: '',
        LOG_FILE: join(dir, 'step.log'),
        RUN_ID: '7',
        ATTEMPT: '1',
        RUN_URL: 'https://github.com/o/r/actions/runs/7',
        ...env,
      },
    })
    assert.equal(run.status, 0, run.stderr)
    return { log: readFileSync(join(dir, 'log'), 'utf8'), output: readFileSync(join(dir, 'output'), 'utf8') }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const NEAR_MISSES = [
  { number: 1, title: 'Nightly failed again' },
  { number: 2, title: 'Nightly failed', pull_request: {} },
]

test('opens an issue that names only the jobs that broke', () => {
  const { log, output } = report({
    BODY: 'The nightly broke.',
    jobs: [
      { name: 'build', conclusion: 'success' },
      { name: 'test', conclusion: 'failure' },
      { name: 'slow', conclusion: 'timed_out' },
    ],
  })
  assert.match(log, /^issue\ncreate\n--title\nNightly failed\n--body\nThe nightly broke\.\n/)
  assert.match(log, /- `test`: failure\n- `slow`: timed_out\n/)
  assert.doesNotMatch(log, /build/)
  assert.ok(log.includes('[Run](https://github.com/o/r/actions/runs/7)'))
  assert.equal(output, 'issue=99\n')
})

test('puts the end of the log in the report, as one code block', () => {
  const { log } = report({ BODY: 'Broke.', jobs: [], logFile: `${'x'.repeat(60_000)}\n\`\`\`\nlast line\n` })
  assert.match(log, /Broke\.\n\n {4}x+\n {4}```\n {4}last line\n\n\[Run\]/)
  assert.ok(log.length < 55_000)
})

test('an empty or missing log changes nothing', () => {
  const plain = report({ jobs: [] }).log
  assert.equal(report({ jobs: [], logFile: '' }).log, plain)
  assert.doesNotMatch(plain, / {4}/)
})

test('comments on the open issue with exactly that title, on any page', () => {
  const { log, output } = report({ jobs: [], issues: [NEAR_MISSES, [{ number: 3, title: 'Nightly failed' }]] })
  assert.match(log, /^issue\ncomment\n3\n/)
  assert.doesNotMatch(log, /create/)
  assert.equal(output, 'issue=3\n')
})

test('a similar title or a pull request is not a match', () => {
  assert.match(report({ jobs: [], issues: [NEAR_MISSES] }).log, /^issue\ncreate\n/)
})

test('still reports when the jobs cannot be read', () => {
  const { log } = report({})
  assert.match(log, /^issue\ncreate\n/)
  assert.doesNotMatch(log, /Failed jobs/)
})

test('creates the label it was given and puts it on a new issue', () => {
  const { log } = report({ jobs: [], LABEL: 'ci-failure' })
  assert.match(log, /^label\ncreate\nci-failure\n/)
  assert.match(log, /--label\nci-failure\n$/)
})
