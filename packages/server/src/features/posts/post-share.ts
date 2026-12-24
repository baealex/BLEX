import { systemMessage } from '../../platform/messages.js';
import { logRequestError } from '../../platform/error-log.js';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomInt } from 'node:crypto';
import { formInput } from '../../platform/csrf.js';
import { publicPostWhere } from './data/visibility.js';
import { publicPostPath } from './public-post.js';
import { done, messageFailure as failure } from '../../platform/response.js';
import { isPreviewRequest, visitSource, visitStatsFor, visitWindowStart } from '../../platform/visits.js';
import { siteDayLabel, storedDay } from '../../platform/site-day.js';

interface ShareOptions {
  currentUser: (request: FastifyRequest) => Promise<{ id: number; username: string; hasEditorRole: boolean } | null>;
  validateCsrf: (request: FastifyRequest) => boolean;
  siteUrl: URL;
  writable: boolean;
}

interface PostParameters {
  username: string;
  slug: string;
  linkId?: string;
}
const alphabet = '23456789abcdefghjkmnpqrstvwxyz';
const labelLimit = 100;

function label(value: unknown) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  return cleaned && [...cleaned].length <= labelLimit ? cleaned : null;
}

async function managedPost(db: PrismaClient, userId: number, parameters: PostParameters) {
  const post = await db.post.findFirst({
    where: {
      authorId: userId,
      author: { username: parameters.username },
      slug: parameters.slug,
      publishedAt: { not: null },
      deletedAt: null,
    },
    select: { id: true, publishedAt: true, isHidden: true },
  });
  if (!post?.publishedAt) return null;
  return { id: post.id, canCreate: post.publishedAt <= new Date() && !post.isHidden };
}

async function listLinks(db: PrismaClient, postId: number, siteUrl: URL) {
  const links = await db.postShareLink.findMany({
    where: { postId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, label: true, token: true, isPaused: true },
  });
  const linkIds = links.map(({ id }) => id);
  const [bySource, byDay] = await Promise.all([
    db.postShareLinkDailyVisit.groupBy({
      by: ['linkId', 'source'],
      where: { linkId: { in: linkIds } },
      _sum: { count: true },
    }),
    db.postShareLinkDailyVisit.groupBy({
      by: ['linkId', 'day'],
      where: { linkId: { in: linkIds }, day: { gte: visitWindowStart() } },
      _sum: { count: true },
    }),
  ]);
  const visits = visitStatsFor(
    linkIds,
    bySource.map((row) => ({ id: row.linkId, source: row.source, count: row._sum.count ?? 0 })),
    byDay.map((row) => ({ id: row.linkId, day: row.day, count: row._sum.count ?? 0 })),
  );
  return links.map((link, index) => ({
    id: link.id,
    label: link.label,
    url: new URL(`/r/${encodeURIComponent(link.token)}`, siteUrl).href,
    isPaused: link.isPaused,
    recentClicks: visits[index].last7Days,
    totalClicks: visits[index].total,
    visits: visits[index],
  }));
}

async function createLink(db: PrismaClient, postId: number, authorId: number, name: string) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const token = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
    try {
      const link = await db.$transaction(async (tx) => {
        const post = await tx.post.findFirst({
          where: { id: postId, authorId, ...publicPostWhere() },
          select: { id: true },
        });
        return (
          post &&
          tx.postShareLink.create({
            data: { token, label: name, postId: post.id, createdAt: new Date() },
            select: { id: true },
          })
        );
      });
      return link?.id ?? null;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
  }
  return null;
}

async function countClick(
  db: PrismaClient,
  linkId: number,
  authorId: number,
  request: FastifyRequest,
  options: ShareOptions,
): Promise<void> {
  if ((await options.currentUser(request))?.id === authorId) return;
  const day = storedDay(siteDayLabel());
  const today = await db.postShareLinkDailyVisit.findMany({ where: { linkId, day }, select: { source: true } });
  const source = visitSource(request.headers.referer, new Set(today.map((row) => row.source)), options.siteUrl);
  await db.postShareLinkDailyVisit.upsert({
    where: { linkId_day_source: { linkId, day, source } },
    create: { linkId, day, source, count: 1 },
    update: { count: { increment: 1 } },
  });
}

export function registerPostShare(app: FastifyInstance, db: PrismaClient, options: ShareOptions) {
  app.get<{ Params: { token: string } }>('/r/:token', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    if (!/^[\w-]{1,22}$/.test(request.params.token)) return reply.code(404).send('Not found');
    const result = await db.postShareLink.findFirst({
      where: { token: request.params.token, isPaused: false, post: publicPostWhere() },
      select: { id: true, post: { select: { slug: true, authorId: true, author: { select: { username: true } } } } },
    });
    if (!result) return reply.code(404).send('Not found');
    if (options.writable && request.method === 'GET' && !isPreviewRequest(request)) {
      try {
        await countClick(db, result.id, result.post.authorId, request, options);
      } catch (error) {
        logRequestError(request, error, 'BLEX could not count a share link visit');
      }
    }
    return reply.redirect(publicPostPath(result.post.author.username, result.post.slug), 302);
  });

  if (!options.writable) return;
  type ShareRequest = FastifyRequest<{ Params: PostParameters }>;
  type ManagedPost = NonNullable<Awaited<ReturnType<typeof managedPost>>> & { authorId: number };
  const path = '/v1/users/@:username/posts/:slug/share-links';

  const forAuthor =
    (handle: (post: ManagedPost, request: ShareRequest, reply: FastifyReply) => Promise<unknown>) =>
    async (request: ShareRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'private, no-store');
      const user = await options.currentUser(request);
      if (!user) return failure('NL');
      if (!user.hasEditorRole) return failure('AT');
      const post = await managedPost(db, user.id, request.params);
      if (!post) return reply.code(404).send('Not found');
      if (request.method !== 'GET' && !options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
      return handle({ ...post, authorId: user.id }, request, reply);
    };
  const invalidLabel = () =>
    failure(
      'VA',
      systemMessage('Share link names must be {value0} characters or fewer.', { value0: labelLimit }),
      'post_share_links.invalid_label',
      { limit: labelLimit },
    );

  app.get(
    path,
    forAuthor(async (post) =>
      done({ links: await listLinks(db, post.id, options.siteUrl), canCreate: post.canCreate }),
    ),
  );

  app.post(
    path,
    forAuthor(async (post, request) => {
      const input = formInput(request);
      const name = label(input.label);
      if (!name) return invalidLabel();
      if (Object.keys(input).some((key) => key !== 'label')) return failure('VA', systemMessage('Invalid request.'));
      const id = post.canCreate ? await createLink(db, post.id, post.authorId, name) : null;
      if (id) return done({ id });
      return failure(
        'RJ',
        systemMessage('Share links can only be created for public posts.'),
        'post_share_links.public_post_required',
      );
    }),
  );

  app.patch(
    `${path}/:linkId`,
    forAuthor(async (post, request, reply) => {
      const { label: newLabel, isPaused, ...unknown } = formInput(request);
      const name = label(newLabel);
      if (newLabel !== undefined && !name) return invalidLabel();
      if (
        Object.keys(unknown).length > 0 ||
        (newLabel === undefined && isPaused === undefined) ||
        (isPaused !== undefined && typeof isPaused !== 'boolean')
      )
        return failure('VA', systemMessage('Invalid request.'));
      const linkId = Number(/^\d+$/.exec(request.params.linkId ?? '')?.[0]);
      if (!Number.isSafeInteger(linkId)) return reply.code(404).send('Not found');
      const { count } = await db.postShareLink.updateMany({
        where: { id: linkId, postId: post.id },
        data: { label: name ?? undefined, isPaused },
      });
      return count ? done() : reply.code(404).send('Not found');
    }),
  );
}
