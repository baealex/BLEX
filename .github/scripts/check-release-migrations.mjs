import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = 'packages/server/prisma/migrations';
const versionParts = (value) => /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value)?.slice(1).map(Number);
const compare = (left, right) => left[0] - right[0] || left[1] - right[1];

export function checkMigrationFiles(previous, current) {
  for (const [path, sql] of previous) {
    if (current.get(path) !== sql) throw new Error(`Released migrations are immutable: ${path}`);
  }
  const added = [...current.keys()].filter((path) => !previous.has(path));
  if (added.length > 1)
    throw new Error(
      `Each release may contain at most one new SQL migration; found ${added.length}. Consolidate unreleased changes into one migration.`,
    );
  return added[0] ?? null;
}

export function checkReleaseMigrations({ version, tags, directory = process.cwd() }) {
  const git = (...args) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
  const target = versionParts(version);
  if (!target) throw new Error('Invalid migration release version.');
  const previousTag = tags
    .filter((tag) => tag.startsWith('v') && versionParts(tag) && compare(versionParts(tag), target) < 0)
    .sort((left, right) => compare(versionParts(left), versionParts(right)))
    .at(-1);
  const previous = new Map();
  if (previousTag) {
    for (const path of git('ls-tree', '-r', '--name-only', previousTag, '--', root)
      .split('\n')
      .filter((path) => path.endsWith('/migration.sql'))) {
      previous.set(path, execFileSync('git', ['show', `${previousTag}:${path}`], { cwd: directory, encoding: 'utf8' }));
    }
  }
  const current = new Map(
    readdirSync(resolve(directory, root), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d/.test(entry.name))
      .map((entry) => {
        const path = `${root}/${entry.name}/migration.sql`;
        return [path, readFileSync(resolve(directory, path), 'utf8')];
      }),
  );
  return checkMigrationFiles(previous, current);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const tags = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' }).trim().split('\n');
    const major = Number(JSON.parse(readFileSync('package.json', 'utf8')).version.split('.')[0]);
    const minor =
      Math.max(
        -1,
        ...tags
          .map(versionParts)
          .filter((parts) => parts?.[0] === major)
          .map((parts) => parts[1]),
      ) + 1;
    console.log(`Release migration: ${checkReleaseMigrations({ version: `${major}.${minor}`, tags }) ?? 'none'}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
