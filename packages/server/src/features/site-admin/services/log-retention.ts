import type { PrismaClient } from '@prisma/client';
import { logError } from '../../../platform/error-log.js';

type LogDatabase = Pick<PrismaClient, 'adminLog' | 'developerRequestLog'>;

const dayMs = 24 * 60 * 60 * 1_000;
const batchSize = 500;

async function deleteInBatches(removeBatch: () => Promise<{ count: number }>, signal?: AbortSignal): Promise<void> {
  while (!signal?.aborted) {
    const { count } = await removeBatch();
    if (count < batchSize) return;
  }
}

export async function pruneLogs(db: LogDatabase, now: Date, signal?: AbortSignal): Promise<void> {
  const adminCutoff = new Date(now.getTime() - 365 * dayMs);
  const developerCutoff = new Date(now.getTime() - 30 * dayMs);
  await deleteInBatches(
    () => db.adminLog.deleteMany({ where: { createdAt: { lt: adminCutoff } }, limit: batchSize }),
    signal,
  );
  await deleteInBatches(
    () => db.developerRequestLog.deleteMany({ where: { createdAt: { lt: developerCutoff } }, limit: batchSize }),
    signal,
  );
}

export function startLogPruningWorker(db: LogDatabase): () => Promise<void> {
  const controller = new AbortController();
  let running: Promise<void> | undefined;
  let dailyTimer: NodeJS.Timeout | undefined;
  const tick = () => {
    if (running) return;
    running = pruneLogs(db, new Date(), controller.signal)
      .catch((error: unknown) => logError('BLEX log pruning failed.', error))
      .finally(() => {
        running = undefined;
      });
  };
  const startupTimer = setTimeout(() => {
    dailyTimer = setInterval(tick, dayMs).unref();
    tick();
  }, 5_000).unref();
  return async () => {
    clearTimeout(startupTimer);
    clearInterval(dailyTimer);
    controller.abort();
    await running;
  };
}
