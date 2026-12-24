# ts-monorepo-ci

GitHub Actions for npm + Turborepo monorepos. Each action is plain YAML and Node: no dependencies, no build step.

## setup

Installs Node from `.nvmrc` and the dependency tree. `node_modules` is restored on an exact key: OS image, architecture, Node version, `package-lock.json`, `.npmrc`, `patches/` and the root `overrides`, with no fallback key. When a `package.json` does not match the lockfile, the restored tree is dropped and `npm ci` decides, as it would without a cache.

```yaml
- uses: actions/checkout@<sha>
- uses: ofri-peretz/ts-monorepo-ci/setup@<full commit sha>
```

Pin the full commit SHA and let Dependabot move it. Needs Node 22 or later, `package-lock.json` at the root, and `bash` on the runner.

| Input | Default | What it does |
| --- | --- | --- |
| `node-version` | `.nvmrc` | Node version to install |
| `node-modules-cache` | `true` | `false` runs a fresh `npm ci` every time |
| `node-modules-paths` | root, `apps/*`, `packages/*` | Every `node_modules` the install writes, one per line |
| `postinstall-on-hit` | `false` | `true` runs the root's and workspaces' own `postinstall` after a restore too |
| `cache-version` | `v1` | Change it to abandon every saved cache |
| `turbo-cache` | `false` | `true` restores `.turbo/cache`. Only pushes, schedules and manual runs on the default branch save it |
| `turbo-cache-scope` | the job id | Jobs that run the same Turborepo tasks share a scope |

Outputs: `cache-hit` (`true` when `npm ci` did not run) and `node-version`.

List every workspace folder in `node-modules-paths`. A `node_modules` outside those paths is missing after a restore.

Do not use it in a job that publishes, signs or attests: install from the registry there.

[CI](.github/workflows/ci.yml) runs a cold install, a restore, an uncached install, a changed lockfile and a mismatched `package.json` on Linux, macOS and Windows. On `main` it also proves the Turborepo cache.
