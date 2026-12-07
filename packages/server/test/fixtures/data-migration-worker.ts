import { once } from 'node:events';
import { PrismaClient } from '@prisma/client';
import { runDataMigrations } from '../../src/startup/data-migrations.js';

const db = new PrismaClient({
  datasourceUrl: `file:${process.argv[2]}?connection_limit=1`,
  log: [{ emit: 'event', level: 'query' }],
});
const reads: Array<{ id: number; at: number }> = [];
const batches: Array<{ cursor: number; posts: number; firstReadAt: number | null; nextBatchAt: number | null }> = [];
let previousReads = 0;
let selects = 0;
let writes = 0;
let transactions = 0;
db.$on('query', (event) => {
  if (event.query.startsWith('SELECT')) selects++;
  if (/^(INSERT|UPDATE|DELETE)/.test(event.query)) writes++;
  if (event.query.startsWith('BEGIN')) transactions++;
  if (!event.query.includes('PostContent')) return;
  const params = JSON.parse(event.params) as unknown[];
  const inside = event.query.match(/\bIN\s*\(([^)]*)\)/);
  const count = inside ? inside[1].split(',').length : 1;
  for (const id of params.slice(0, count)) if (typeof id === 'number') reads.push({ id, at: Date.now() });
});

try {
  await db.$connect();
  process.send?.({ type: 'ready' });
  await once(process, 'message');
  await runDataMigrations(db, {
    batchSize: 7,
    onProgress: (state) => {
      batches.push({
        cursor: state.cursor,
        posts: state.batchPosts,
        firstReadAt: reads[previousReads]?.at ?? null,
        nextBatchAt: state.nextBatchAt?.valueOf() ?? null,
      });
      previousReads = reads.length;
    },
  });
  const beforeRepeat = reads.length;
  selects = 0;
  writes = 0;
  transactions = 0;
  await runDataMigrations(db);
  process.send?.({
    type: 'done',
    reads,
    batches,
    repeatReads: reads.length - beforeRepeat,
    repeatSelects: selects,
    repeatWrites: writes,
    repeatTransactions: transactions,
  });
} catch (error) {
  process.send?.({ type: 'failure', error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await db.$disconnect();
  process.disconnect();
}
