import { PrismaClient } from '@prisma/client';
import { parentPort, workerData } from 'node:worker_threads';
import { runDataMigrations } from './data-migrations.js';

const { databasePath, origin } = workerData as { databasePath: string; origin: string };
const controller = new AbortController();
parentPort?.on('message', (message) => {
  if (message === 'stop') controller.abort();
});
const db = new PrismaClient({
  datasourceUrl: `file:${databasePath}?connection_limit=1`,
  transactionOptions: { maxWait: 15_000, timeout: 30_000 },
});
try {
  await runDataMigrations(db, {
    origin,
    batchSize: 10,
    signal: controller.signal,
    onProgress: (state) => {
      if (state.completedAt) parentPort?.postMessage(state);
    },
  });
} catch (error) {
  if (!controller.signal.aborted) throw error;
} finally {
  await db.$disconnect();
  parentPort?.close();
}
