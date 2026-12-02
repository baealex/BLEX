import assert from 'node:assert/strict';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { pruneLogs } from '../src/features/site-admin/services/log-retention.js';
import { createMigratedDatabase, seedEditor } from './fixtures/migrated-database.js';

test('prunes both logs in bounded batches and keeps rows at and after each retention cutoff', async () => {
  const fixture = await createMigratedDatabase();
  const db = new PrismaClient({
    datasourceUrl: `file:${fixture.path}?connection_limit=1`,
    log: [{ emit: 'event', level: 'query' }],
  });
  try {
    seedEditor(fixture.db, 1, 'writer');
    const logs = [
      {
        table: 'AdminLog',
        cutoff: Date.parse('2024-03-31T12:34:56.789Z'),
        insert: fixture.db.prepare('INSERT INTO AdminLog (userId, action, createdAt) VALUES (1, 2, ?)'),
      },
      {
        table: 'DeveloperRequestLog',
        cutoff: Date.parse('2025-03-01T12:34:56.789Z'),
        insert: fixture.db.prepare(
          "INSERT INTO DeveloperRequestLog (userId, method, path, statusCode, createdAt) VALUES (1, 'POST', '/', 200, ?)",
        ),
      },
    ];
    fixture.db.exec('BEGIN');
    for (const { cutoff, insert } of logs) {
      insert.run(cutoff);
      insert.run(cutoff + 1);
      for (let row = 0; row < 1_001; row += 1) insert.run(cutoff - 1);
    }
    fixture.db.exec('COMMIT');

    const deletes: string[] = [];
    db.$on('query', ({ query }) => {
      if (query.startsWith('DELETE')) deletes.push(query);
    });
    await pruneLogs(db, new Date('2025-03-31T12:34:56.789Z'));

    for (const { table, cutoff } of logs) {
      const rows = fixture.db.prepare(`SELECT createdAt FROM "${table}" ORDER BY id`).all();
      assert.equal(rows.length, 2, `${table} retained row count`);
      assert.deepEqual(
        rows.map((row) => row.createdAt),
        [cutoff, cutoff + 1],
        table,
      );
      assert.equal(deletes.filter((query) => query.includes(`\`${table}\``)).length, 3, `${table} batch count`);
    }
  } finally {
    await db.$disconnect();
    await fixture.cleanup();
  }
});
