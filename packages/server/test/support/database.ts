import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';

const migrationsRoot = new URL('../../../prisma/migrations/', import.meta.url);

export async function temporaryDirectory(name: string) {
  const path = await mkdtemp(join(tmpdir(), `blex-${name}-`));
  return {
    path,
    async cleanup() {
      await rm(path, { recursive: true, force: true });
    },
  };
}

function databaseUrl(databasePath: string, pooled: boolean) {
  return pooled ? `file:${databasePath}` : `file:${databasePath}?connection_limit=1`;
}

export function openPrisma(databasePath: string, { pooled = false } = {}) {
  return new PrismaClient({ datasourceUrl: databaseUrl(databasePath, pooled) });
}

export function openQueryLoggingPrisma(databasePath: string, { pooled = false } = {}) {
  return new PrismaClient({
    datasourceUrl: databaseUrl(databasePath, pooled),
    log: [{ emit: 'event' as const, level: 'query' as const }],
  });
}

export async function waitFor<T>(read: () => Promise<T> | T, message: string, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(message);
    await delay(20);
  }
}

export async function createMigratedDatabase() {
  const directory = await temporaryDirectory('migrated');
  const path = join(directory.path, 'db.sqlite3');
  const mediaRoot = join(directory.path, 'media');
  await mkdir(mediaRoot);
  const db = new DatabaseSync(path);
  const names = (await readdir(migrationsRoot)).filter((name) => /^\d/.test(name)).sort();
  for (const name of names) db.exec(await readFile(new URL(`${name}/migration.sql`, migrationsRoot), 'utf8'));
  return {
    db,
    path,
    mediaRoot,
    async cleanup() {
      db.close();
      await directory.cleanup();
    },
  };
}
