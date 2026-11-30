import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { fromSameOrigin } from '../../platform/csrf.js';
import { storedDay } from '../../platform/site-day.js';
import type { ReadView, ViewTickets } from '../../platform/view-tickets.js';
import { countedSource } from '../../platform/visits.js';
import { publicPostWhere } from '../posts/data/visibility.js';

interface ViewCountOptions {
  siteUrl: URL;
  tickets: ViewTickets;
  currentUser: (request: FastifyRequest) => Promise<{ id: number } | null>;
}

const sourcesOf = (rows: Array<{ source: string }>) => new Set(rows.map((row) => row.source));

/** Counts a view on its ticket's day, unless the page is gone, no longer public, or the reader wrote it. */
async function countView(db: PrismaClient, view: ReadView, readerId: number | undefined): Promise<void> {
  const day = storedDay(view.day);
  if (view.target.kind === 'post') {
    const { username, slug } = view.target;
    const post = await db.post.findFirst({
      where: { AND: [publicPostWhere(), { slug, author: { username } }] },
      select: { id: true, authorId: true },
    });
    if (!post || post.authorId === readerId) return;
    const today = await db.postDailyView.findMany({ where: { postId: post.id, day }, select: { source: true } });
    const source = countedSource(view.source, sourcesOf(today));
    await db.postDailyView.upsert({
      where: { postId_day_source: { postId: post.id, day, source } },
      create: { postId: post.id, day, source, views: 1 },
      update: { views: { increment: 1 } },
    });
    return;
  }
  const share = await db.workLogShare.findFirst({
    where: { token: view.target.token, log: { owner: { isActive: true } } },
    select: { id: true, log: { select: { ownerId: true } } },
  });
  if (!share || share.log.ownerId === readerId) return;
  const today = await db.workLogShareDailyView.findMany({
    where: { shareId: share.id, day },
    select: { source: true },
  });
  const source = countedSource(view.source, sourcesOf(today));
  await db.workLogShareDailyView.upsert({
    where: { shareId_day_source: { shareId: share.id, day, source } },
    create: { shareId: share.id, day, source, views: 1 },
    update: { views: { increment: 1 } },
  });
}

/**
 * Where a page's script sends its view ticket once the reader has stayed. Nothing is written until then,
 * so readers who leave at once, crawlers that run no script, and pages loaded in the background never count.
 */
export function registerViewCounts(app: FastifyInstance, db: PrismaClient, options: ViewCountOptions): void {
  app.post('/v1/views', { bodyLimit: 2_048 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!fromSameOrigin(request, options.siteUrl)) return reply.code(403).send();
    const view = options.tickets.redeem(request.body);
    // A ticket sent again after its answer was lost has counted already, so the page can remember it.
    if (view === 'spent') return reply.code(204).send();
    if (!view) return reply.code(400).send();
    try {
      await countView(db, view, (await options.currentUser(request))?.id);
    } catch {
      request.log.warn('Could not count a view');
      return reply.code(503).send();
    }
    return reply.code(204).send();
  });
}
