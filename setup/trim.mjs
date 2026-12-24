// Deletes what no job loads, before node_modules is saved: the packages LEAVE_OUT names, and on a
// glibc Linux the musl builds. npm installs both builds when the lockfile records no `libc`.
import { existsSync, globSync, readFileSync, rmSync } from 'node:fs';

const leaveOut = (process.env.LEAVE_OUT ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
for (const pattern of leaveOut)
  if (!pattern.startsWith('node_modules/') && !pattern.includes('/node_modules/') || pattern.split('/').includes('..')) {
    console.log(`leave-out: ${pattern} is not inside a node_modules directory`);
    process.exit(1);
  }

const glibc = process.platform === 'linux' && Boolean(process.report.getReport().header.glibcVersionRuntime);
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const musl = Object.keys(packages).filter((dir) => packages[dir].optional && /linux.*musl[^/]*$/.test(dir));

const doomed = [...leaveOut.flatMap((pattern) => globSync(pattern)), ...(glibc ? musl.filter((dir) => existsSync(dir)) : [])];
for (const dir of doomed) rmSync(dir, { recursive: true, force: true });
console.log(`Left out ${doomed.length} packages`);
