import type { Prisma, PrismaClient } from '@prisma/client';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { syncPostImages } from '../features/media/services/post-images.js';

export const postImageMigrationId = 'post-image-references-v1';

const batchByteBudget = 2 * 1024 * 1024;
const batchTimeBudgetMs = 50;
const batchPauseMs = 100;

const migrations = [
  {
    id: postImageMigrationId,
    async batch(tx: Prisma.TransactionClient, cursor: number, limit: number, origin?: string, signal?: AbortSignal) {
      const started = performance.now();
      const posts = await tx.post.findMany({
        where: { id: { gt: cursor } },
        orderBy: { id: 'asc' },
        take: limit,
        select: { id: true, image: true, updatedAt: true },
      });
      let invalidUrls = 0;
      let processed = 0;
      let bytes = 0;
      let lastId = cursor;
      for (const post of posts) {
        signal?.throwIfAborted();
        const content = await tx.postContent.findUnique({ where: { postId: post.id }, select: { html: true } });
        const html = content?.html ?? '';
        bytes += Buffer.byteLength(html, 'utf8');
        invalidUrls += await syncPostImages(tx, post, html, origin);
        lastId = post.id;
        processed++;
        if (bytes >= batchByteBudget || performance.now() - started >= batchTimeBudgetMs) break;
      }
      return {
        cursor: lastId,
        processed,
        invalidUrls,
        bytes,
        durationMs: performance.now() - started,
        done: processed === posts.length && posts.length < limit,
      };
    },
  },
];

export interface DataMigrationProgress {
  id: string;
  cursor: number;
  processed: number;
  invalidUrls: number;
  completedAt: Date | null;
  nextBatchAt: Date | null;
  batchPosts: number;
  batchBytes: number;
  batchDurationMs: number;
}

export async function runDataMigrations(
  db: PrismaClient,
  options: {
    origin?: string;
    batchSize?: number;
    signal?: AbortSignal;
    onProgress?: (state: DataMigrationProgress) => void;
  } = {},
) {
  const batchSize = options.batchSize ?? 100;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000)
    throw new Error('Invalid data migration batch size.');
  for (const migration of migrations) {
    options.signal?.throwIfAborted();
    const completed = await db.dataMigration.findUnique({
      where: { id: migration.id },
      select: { completedAt: true },
    });
    if (completed?.completedAt) continue;
    for (;;) {
      options.signal?.throwIfAborted();
      const batch = await db.$transaction(
        async (tx) => {
          const current = await tx.dataMigration.upsert({
            where: { id: migration.id },
            create: { id: migration.id },
            update: {},
          });
          if (current.completedAt) return null;
          if (current.nextBatchAt && current.nextBatchAt.valueOf() > Date.now()) {
            return { kind: 'wait' as const, until: current.nextBatchAt.valueOf() };
          }
          const result = await migration.batch(tx, current.cursor, batchSize, options.origin, options.signal);
          options.signal?.throwIfAborted();
          const state = await tx.dataMigration.update({
            where: { id: migration.id },
            data: {
              cursor: result.cursor,
              processed: { increment: result.processed },
              invalidUrls: { increment: result.invalidUrls },
              completedAt: result.done ? new Date() : null,
              nextBatchAt: result.done ? null : new Date(Date.now() + batchPauseMs),
            },
          });
          return { kind: 'batch' as const, state, result };
        },
        { maxWait: 15_000, timeout: 30_000 },
      );
      if (!batch) break;
      if (batch.kind === 'wait') {
        await delay(Math.max(1, batch.until - Date.now()), undefined, { signal: options.signal });
        continue;
      }
      options.onProgress?.({
        ...batch.state,
        batchPosts: batch.result.processed,
        batchBytes: batch.result.bytes,
        batchDurationMs: batch.result.durationMs,
      });
      if (batch.state.completedAt) break;
      await delay(Math.max(1, (batch.state.nextBatchAt?.valueOf() ?? 0) - Date.now()), undefined, {
        signal: options.signal,
      });
    }
  }
}
