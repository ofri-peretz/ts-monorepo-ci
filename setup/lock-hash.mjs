// Prints a hash of what package-lock.json installs. A release that only moves the workspace's own
// versions keeps the hash, so its jobs reuse the installed tree; check-lockfile.mjs still compares it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const entries = Object.entries(lock.packages ?? {});
const own = new Set(entries.filter(([, entry]) => entry.link).map(([dir]) => dir.split('node_modules/').at(-1)));

const withoutOwnVersions = ([dir, entry]) => {
  if (dir.includes('node_modules/')) return [dir, entry];
  const { version: _, ...rest } = entry;
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'])
    if (rest[field])
      rest[field] = Object.fromEntries(Object.entries(rest[field]).map(([name, range]) => [name, own.has(name) ? '' : range]));
  return [dir, rest];
};

const { version: _, ...top } = lock;
console.log(createHash('sha256').update(JSON.stringify({ ...top, packages: entries.map(withoutOwnVersions) })).digest('hex'));
