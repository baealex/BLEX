import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { fromSameOrigin } from '../../platform/csrf.js';
import { storedDay } from '../../platform/site-day.js';
import type { ReadView, ViewTickets } from '../../platform/view-tickets.js';
import { countedSource, visitStatsFor, visitWindowStart } from '../../platform/visits.js';
import { done, failure } from '../../platform/response.js';
import { logRequestError } from '../../platform/error-log.js';
import type { VisitStats } from '@blex/contracts/visits';
import { publicPostWhere } from '../posts/data/visibility.js';
import { authorVisitStats, visitPeriod } from './author-visits.js';

interface ViewCountOptions {
  siteUrl: URL;
  tickets: ViewTickets;
  currentUser: (request: FastifyRequest) => Promise<{ id: number; username: string; hasEditorRole: boolean } | null>;
}

const sourcesOf = (rows: Array<{ source: string }>) => new Set(rows.map((row) => row.source));

async function countView(db: PrismaClient, view: ReadView, readerId: number | undefined): Promise<void> {
  const day = storedDay(view.day);
  if (view.target.kind === 'post') {
    const { username, slug } = view.target;
    const post = await db.post.findFirst({
      where: { AND: [publicPostWhere(), { slug, author: { username } }] },
      select: { id: true, authorId: true },
    });
    if (!post || post.authorId === readerId) return;
    const today = await db.postDailyVisit.findMany({ where: { postId: post.id, day }, select: { source: true } });
    const source = countedSource(view.source, sourcesOf(today));
    await db.$transaction([
      db.postDailyVisit.upsert({
        where: { postId_day_source: { postId: post.id, day, source } },
        create: { postId: post.id, day, source, count: 1 },
        update: { count: { increment: 1 } },
      }),
      db.postVisitTotal.upsert({
        where: { postId: post.id },
        create: { postId: post.id, count: 1 },
        update: { count: { increment: 1 } },
      }),
    ]);
    return;
  }
  const share = await db.workLogShare.findFirst({
    where: { token: view.target.token, log: { owner: { isActive: true } } },
    select: { id: true, log: { select: { ownerId: true } } },
  });
  if (!share || share.log.ownerId === readerId) return;
  const today = await db.workLogShareDailyVisit.findMany({
    where: { shareId: share.id, day },
    select: { source: true },
  });
  const source = countedSource(view.source, sourcesOf(today));
  await db.workLogShareDailyVisit.upsert({
    where: { shareId_day_source: { shareId: share.id, day, source } },
    create: { shareId: share.id, day, source, count: 1 },
    update: { count: { increment: 1 } },
  });
}

async function postVisits(db: PrismaClient, postId: number): Promise<VisitStats> {
  const [bySource, byDay] = await Promise.all([
    db.postDailyVisit.groupBy({ by: ['source'], where: { postId }, _sum: { count: true } }),
    db.postDailyVisit.groupBy({
      by: ['day'],
      where: { postId, day: { gte: visitWindowStart() } },
      _sum: { count: true },
    }),
  ]);
  const [visits] = visitStatsFor(
    [postId],
    bySource.map((row) => ({ id: postId, source: row.source, count: row._sum.count ?? 0 })),
    byDay.map((row) => ({ id: postId, day: row.day, count: row._sum.count ?? 0 })),
  );
  return visits;
}

export function registerViewCounts(app: FastifyInstance, db: PrismaClient, options: ViewCountOptions): void {
  app.post('/v1/views', { bodyLimit: 2_048 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!fromSameOrigin(request, options.siteUrl)) return reply.code(403).send();
    const view = options.tickets.redeem(request.body);
    if (view === 'spent') return reply.code(204).send();
    if (!view) return reply.code(400).send();
    try {
      await countView(db, view, (await options.currentUser(request))?.id);
    } catch (error) {
      logRequestError(request, error, 'BLEX could not count a view');
      return reply.code(503).send();
    }
    return reply.code(204).send();
  });

  app.get<{ Params: { username: string; slug: string } }>(
    '/v1/users/@:username/posts/:slug/views',
    async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = await options.currentUser(request);
      if (!user) return failure('NL');
      if (!user.hasEditorRole) return failure('AT');
      const post = await db.post.findFirst({
        where: {
          authorId: user.id,
          author: { username: request.params.username },
          slug: request.params.slug,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!post) return reply.code(404).send('Not found');
      return done({ visits: await postVisits(db, post.id) });
    },
  );

  app.get<{ Querystring: { period?: string } }>('/v1/setting/views', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const user = await options.currentUser(request);
    if (!user) return failure('NL');
    if (!user.hasEditorRole) return failure('AT');
    const period = visitPeriod(request.query.period);
    if (!period) return reply.code(404).send('Not found');
    const [visits, subscriberCount] = await Promise.all([
      authorVisitStats(db, user.id, period),
      db.authorSubscription.count({ where: { authorId: user.id, subscriber: { isActive: true } } }),
    ]);
    return done({ username: user.username, subscriberCount, visits });
  });
}
