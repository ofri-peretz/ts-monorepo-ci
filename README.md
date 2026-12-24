# ts-monorepo-ci

GitHub Actions for npm + Turborepo monorepos. Each action is plain YAML and Node: no dependencies, no build step.

## setup

Installs Node from `.nvmrc` and the dependency tree. `node_modules` is restored on an exact key: OS image, architecture, Node version, `package-lock.json`, `.npmrc`, `patches/`, the root `overrides` and the npm settings in the environment that leave packages out, with no fallback key. When a `package.json` or a restored package does not match the lockfile, the restored tree is dropped and `npm ci` decides, as it would without a cache.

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
