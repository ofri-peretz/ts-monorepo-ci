// Exits 1 when a package.json or an installed package differs from package-lock.json. Stricter than
// `npm ci`, which decides next.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { basename, dirname, join, matchesGlob } from 'node:path';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const wanted = (pkg) => Object.assign({}, ...FIELDS.map((field) => pkg[field]));

const locked = read('package-lock.json').packages;
const { workspaces = [] } = read('package.json');
const patterns = Array.isArray(workspaces) ? workspaces : workspaces.packages;
const found = (list) =>
  list.flatMap((p) => globSync(join(p, 'package.json'), { exclude: (f) => String(f).endsWith('node_modules') }).map((f) => dirname(f).replaceAll('\\', '/')))
    .filter((dir) => !dir.split('/').includes('node_modules'));
const excluded = new Set(found(patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1))));
const dirs = found(patterns.filter((p) => !p.startsWith('!'))).filter((dir) => !excluded.has(dir));

const leaveOut = (process.env.LEAVE_OUT ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
const isLeftOut = (dir) => leaveOut.some((p) => matchesGlob(dir, p) || matchesGlob(dir, `${p}/**`));

// Dependabot pins `1.2.3` in package.json and leaves `^1.2.3` in the lockfile. `npm ci` accepts that,
// and so does this check when the pin is the very version the lockfile installs.
const lockedVersion = (dir, dep) => (locked[join(dir, 'node_modules', dep)] ?? locked[`node_modules/${dep}`])?.version;

const problems = [];
for (const dir of ['', ...dirs]) {
  const name = join(dir, 'package.json');
  if (!locked[dir]) {
    problems.push(`${name} is not in package-lock.json`);
    continue;
  }
  const pkg = read(name);
  if (dir && (pkg.version !== locked[dir].version || pkg.name !== (locked[dir].name ?? basename(dir))))
    problems.push(`${name}: ${pkg.name}@${pkg.version} is not what package-lock.json has`);
  const want = wanted(pkg);
  const have = wanted(locked[dir]);
  for (const dep of new Set([...Object.keys(want), ...Object.keys(have)]))
    if (want[dep] !== have[dep] && !(have[dep] && want[dep] && want[dep] === lockedVersion(dir, dep)))
      problems.push(`${name}: ${dep} is ${want[dep] ?? 'absent'}, package-lock.json has ${have[dep] ?? 'nothing'}`);
}
for (const [dir, entry] of Object.entries(locked)) {
  // npm leaves an optional package out when it does not fit the platform.
  if (!dir.includes('node_modules/') || entry.optional || isLeftOut(dir)) continue;
  const file = join(dir, 'package.json');
  const version = existsSync(file) ? read(file).version : 'not installed';
  if (version === 'not installed' || (entry.version && version !== entry.version))
    problems.push(`${dir} is ${version}, package-lock.json has ${entry.version ?? 'it'}`);
}
for (const dir of Object.keys(locked))
  if (dir && !dir.includes('node_modules/') && !existsSync(join(dir, 'package.json')))
    problems.push(`package-lock.json has ${dir}, which has no package.json`);

if (problems.length) {
  for (const problem of problems) console.log(problem);
  process.exit(1);
}
