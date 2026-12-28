# ts-monorepo-ci

GitHub Actions for npm + Turborepo monorepos. Each action is plain YAML and Node: no dependencies, no build step.

## setup

Installs Node from `.nvmrc` and the dependency tree. `node_modules` is restored on an exact key: OS image, architecture, Node version, what `package-lock.json` installs (a release that only moves the workspace's own versions keeps the key), `.npmrc`, `patches/`, the root `overrides` and the npm settings in the environment that leave packages out, with no fallback key. When a `package.json` or a restored package does not match the lockfile, the restored tree is dropped and `npm ci` decides, as it would without a cache.

```yaml
- uses: actions/checkout@<sha>
- uses: ofri-peretz/ts-monorepo-ci/setup@<full commit sha>
```

Pin the full commit SHA and let Dependabot move it. Needs Node 22.5 or later, `package-lock.json` at the root, and `bash` on the runner.

| Input | Default | What it does |
| --- | --- | --- |
| `node-version` | `.nvmrc` | Node version to install |
| `node-modules-cache` | `true` | `false` runs a fresh `npm ci` every time |
| `node-modules-paths` | root, `apps/*`, `packages/*` | Every `node_modules` the install writes, one per line |
| `leave-out` | none | Packages to delete before the tree is cached, one path per line, `*` allowed. For large packages the job never loads. Each list has its own cache |
| `scripts-on-hit` | `true` | Runs the root's and workspaces' own `postinstall` and `prepare` after a restore, as `npm ci` does. `false` skips them |
| `cache-version` | `v1` | Change it to abandon every saved cache |
| `turbo-cache` | `false` | `true` restores `.turbo/cache`. Only pushes, schedules and manual runs on the default branch save it |
| `turbo-cache-scope` | the job id | Jobs that run the same Turborepo tasks share a scope. Give each leg of a matrix that runs different tasks its own |

Outputs: `cache-hit` (`true` when `npm ci` did not run) and `node-version`.

On a glibc Linux runner the musl builds are deleted before the tree is cached. npm installs both when the lockfile records no `libc`, and only one can load.

List every workspace folder in `node-modules-paths`. A `node_modules` outside those paths is missing after a restore, so every run installs again. A repository whose `preinstall` or `install` script matters should set `node-modules-cache: "false"`: those do not run after a restore.

Do not use it in a job that publishes, signs or attests: install from the registry there.

[CI](.github/workflows/ci.yml) runs a cold install, a restore, an uncached install, a changed lockfile and a mismatched `package.json` on Linux, macOS and Windows. On `main` it also proves the Turborepo cache.

## report-failure

Opens an issue when a scheduled run breaks. While an issue with exactly that title is open, the next failure is a comment on it. The issue names the jobs that failed, were cancelled or timed out, and links the run.

One workflow can report for every scheduled workflow in the repository:

```yaml
on:
  workflow_run:
    workflows: [nightly, weekly-scan]
    types: [completed]
permissions: {}
jobs:
  report:
    if: github.event.workflow_run.event == 'schedule' && contains(fromJSON('["failure", "timed_out"]'), github.event.workflow_run.conclusion)
    runs-on: ubuntu-latest
    permissions:
      actions: read
      issues: write
    steps:
      - uses: ofri-peretz/ts-monorepo-ci/report-failure@<full commit sha>
        with:
          title: "Scheduled run failed: ${{ github.event.workflow_run.name }}"
          run-id: ${{ github.event.workflow_run.id }}
          run-attempt: ${{ github.event.workflow_run.run_attempt }}
```

| Input | Default | What it does |
| --- | --- | --- |
| `title` | required | The issue title. Keep it the same between runs |
| `body` | none | What broke and why it matters |
| `run-id`, `run-attempt` | this run | The run to report |
| `log` | none | A file whose last 50,000 bytes go into the report |
| `label` | none | Label for a new issue, created when it is missing |
| `token` | `github.token` | Needs `issues: write` and `actions: read` |

Output: `issue`, the number it opened or commented on.

GitHub calls a job that hits its time limit `cancelled`, the same as one a newer run replaced. Add `cancelled` to the condition when no newer run can replace the scheduled one.

## git-hook-gates

Checks that the git hooks match the [hookset](https://github.com/ofri-peretz/burgee) presets pinned in `lefthook.yml`, and that every commit in a pull request carries a `Verified-by:` receipt. It is a step, so it runs inside a job you already have and takes no runner of its own. It needs no install.

```yaml
steps:
  - uses: actions/checkout@<full commit sha>
    with:
      fetch-depth: 0
      persist-credentials: false
  - uses: actions/setup-node@<full commit sha>
    with:
      node-version-file: .nvmrc
  - uses: ofri-peretz/ts-monorepo-ci/git-hook-gates@<full commit sha>
```

It needs Node 24 and the full history: a shallow checkout fails, because the pull request's commits cannot be read. Outside a pull request only the hooks are checked.

| Input | Default | What it does |
| --- | --- | --- |
| `hookset-repository` | burgee | Where the presets are cloned from |

## triggerlist-protect

Reports a pull request that edits a gate file together with the code that gate judges, using [triggerlist](https://github.com/ofri-peretz/burgee) and the `gates` list in the base branch's `.sdlc/checklist.yaml`. A flagged pull request gets a warning and a job summary; it does not fail. It is a step, so it takes no runner of its own, and it does nothing outside a pull request.

```yaml
steps:
  - uses: actions/checkout@<full commit sha>
    with:
      fetch-depth: 0
      persist-credentials: false
  - uses: actions/setup-node@<full commit sha>
    with:
      node-version-file: .nvmrc
  - uses: ofri-peretz/ts-monorepo-ci/triggerlist-protect@<full commit sha>
```

It needs Node 22.13 or later and the full history.

| Input | Default | What it does |
| --- | --- | --- |
| `command` | `npx --yes triggerlist@1` | The triggerlist to run, for example a local build. Split on spaces |

## run-with-summary

Runs a command, keeps its output in a log, and shows that log in the run's summary, also when the command fails. The step fails when the command does.

```yaml
steps:
  - uses: ofri-peretz/ts-monorepo-ci/run-with-summary@<full commit sha>
    env:
      BASE_SHA: ${{ github.event.pull_request.base.sha }}
    with:
      title: Compare with the base branch
      run: npm run compare -- --base "$BASE_SHA"
```

Pass values from `github` through `env`, as above. Written into `run` they would be executed as shell code.

| Input | Default | What it does |
| --- | --- | --- |
| `title` | required | The heading in the summary |
| `run` | required | The command. It runs in bash with `-e` and `pipefail` |
| `log` | a temporary file | Where to keep the output when a later step needs it |

A log over 900 kB keeps its end, because GitHub drops a summary over 1 MiB.

## affected

Says whether a pull request changes any of the given paths, so a job can skip work it does not need. The job still runs and reports, so it can stay a required check.

```yaml
steps:
  - uses: actions/checkout@<full commit sha>
  - uses: ofri-peretz/ts-monorepo-ci/affected@<full commit sha>
    id: scan
    with:
      paths: |
        packages/*/src/**
        package-lock.json
        !**/*.md
  - if: steps.scan.outputs.hit == 'true'
    run: npm run scan
```

It needs a checkout. The default depth of 1 is enough: it fetches the one commit it compares with.

| Input | Default | What it does |
| --- | --- | --- |
| `paths` | required | Git globs from the repository root, one per line. `!` in front leaves files out, `#` starts a comment |

| Output | What it holds |
| --- | --- |
| `hit` | `true` when a matching file changed |
| `files` | A file that lists the matching changed files, one per line. Empty when the change cannot be read |

When it cannot tell, the answer is `true`: on every event but a pull request, when the base cannot be fetched, and when a path matches no file in the repository, which is usually a typo.

## commit-via-pr

Lands files a scheduled workflow generated, such as benchmark history or a refreshed table, through a pull request. It commits only the paths you name, opens the pull request or updates the open one, and turns on auto-merge. When the files did not change it does nothing.

```yaml
permissions:
  contents: write
  pull-requests: write
steps:
  - uses: actions/checkout@<full commit sha>
  - run: npm run bench
  - uses: ofri-peretz/ts-monorepo-ci/commit-via-pr@<full commit sha>
    with:
      branch: chore/bench-history
      paths: bench/history.json
      title: "chore(bench): record this week's run"
      body: The numbers the scheduled benchmark measured.
      token: ${{ secrets.RELEASE_BOT_PAT }}
```

| Input | Default | What it does |
| --- | --- | --- |
| `branch` | required | Branch to create or update. A fixed name reuses one open pull request; add the run id for one per run |
| `paths` | required | Paths to commit, separated by spaces or lines |
| `title` | required | Title of the pull request and first line of the commit |
| `body` | required | Text of the pull request when it is opened |
| `labels` | none | Labels for a new pull request, separated by commas. They must exist |
| `auto-merge` | `true` | `false` leaves the pull request for a person to merge |
| `token` | the job's token | Token that pushes and opens the pull request |

| Output | What it holds |
| --- | --- |
| `changed` | `true` when there was something to commit |
| `pr` | Number of the pull request. Empty when nothing changed |

GitHub starts no checks on a pull request opened with the job's own token, so give an app's token or a personal one when the branch has required checks. A pull request labelled `hold`, `do-not-merge` or `wip` keeps auto-merge off. The base branch is `main`.

## apt-install

Installs Ubuntu packages on a GitHub-hosted runner.

```yaml
steps:
  - uses: ofri-peretz/ts-monorepo-ci/apt-install@<full commit sha>
    with:
      packages: zsh fish
```

It installs with the package lists the runner image already has, so there is no `apt-get update` to wait for. It also skips `needrestart`: a runner is thrown away after the job, so no service needs a restart. Installing `zsh` and `fish` takes 7 to 12 seconds on a hosted runner, and most of the difference between runs is the runner. When the install fails, it refreshes Ubuntu's own lists, not the third-party ones the image carries, and tries once more.

| Input | Default | What it does |
| --- | --- | --- |
| `packages` | required | Package names, separated by spaces or new lines. Installed ones are skipped |

## trigger-guard

Fails when a workflow that names a Claude token also runs on an event an outsider can start, such as a comment or `pull_request_target`.

```yaml
steps:
  - uses: actions/checkout@<full commit sha>
  - uses: ofri-peretz/ts-monorepo-ci/trigger-guard@<full commit sha>
```

A pull request from a fork never sees your secrets under `pull_request`. Under the events this action looks for, it would, and an outsider could spend your quota. It reads every file in `.github/workflows` for `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`, and names the file and the event when it fails. It takes no inputs and reads no secret. It needs no setup, so it fits as one step in a job you already run.
