import { systemMessage } from '../../platform/messages.js';
import { renderPage } from '../../platform/views.js';
import formBody from '@fastify/formbody';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomInt } from 'node:crypto';
import { authCookieOptions, csrfCookie, requestCookies } from '../../platform/cookies.js';
import { csrfPattern, formInput } from '../../platform/csrf.js';
import { createToken } from '../auth/session.js';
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
    select: { id: true, title: true, publishedAt: true, isHidden: true },
  });
  if (!post?.publishedAt) return null;
  return { id: post.id, title: post.title, canCreate: post.publishedAt <= new Date() && !post.isHidden };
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

function sharePage(
  postPath: string,
  title: string,
  csrf: string,
  create: boolean,
  links: Awaited<ReturnType<typeof listLinks>>,
  error = '',
) {
  const action = `${postPath}/share-links`;
  return renderPage('@{$username}/{$slug}/share-links', { title, postPath, error, create, action, csrf, links });
}

/** Counts a click under the site the reader came from, unless the author is trying their own link. */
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
      } catch {
        request.log.warn('Could not count a share link visit');
      }
    }
    return reply.redirect(publicPostPath(result.post.author.username, result.post.slug), 302);
  });

  if (!options.writable) return;
  app.register(async (routes) => {
    await routes.register(formBody);
    const apiPath = '/v1/users/@:username/posts/:slug/share-links';
    const htmlPath = '/@:username/:slug/share-links';
    const manage = async (request: FastifyRequest<{ Params: PostParameters }>, reply: FastifyReply) => {
      reply.header('Cache-Control', 'private, no-store');
      const html = !request.url.startsWith('/v1/');
      const user = await options.currentUser(request);
      if (!user)
        return html ? reply.redirect(`/login?${new URLSearchParams({ next: request.url })}`, 302) : failure('NL');
      if (!user.hasEditorRole) return html ? reply.code(404).send('Not found') : failure('AT');
      const post = await managedPost(db, user.id, request.params);
      if (!post) return reply.code(404).send('Not found');
      const path = publicPostPath(request.params.username, request.params.slug);
      const sendPage = async (error?: string) => {
        const stored = requestCookies(request)[csrfCookie] ?? '';
        const csrf = csrfPattern.test(stored) ? stored : createToken();
        if (csrf !== stored) reply.setCookie(csrfCookie, csrf, authCookieOptions(options.siteUrl));
        return reply
          .type('text/html; charset=utf-8')
          .send(
            sharePage(
              path,
              post.title,
              csrf,
              Boolean(post.canCreate),
              await listLinks(db, post.id, options.siteUrl),
              error,
            ),
          );
      };
      if (request.method === 'GET')
        return html
          ? sendPage()
          : done({ links: await listLinks(db, post.id, options.siteUrl), canCreate: Boolean(post.canCreate) });
      if (!options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
      const input = formInput(request);
      const linkId = request.params.linkId ?? (html ? input.id : undefined);
      const editing = request.method === 'PATCH' || linkId !== undefined;
      const name = label(input.label);
      const hasLabel = Object.hasOwn(input, 'label');
      const hasPause = Object.hasOwn(input, 'isPaused');
      if ((!editing || hasLabel) && !name) {
        const message = systemMessage('Share link names must be {value0} characters or fewer.', { value0: labelLimit });
        return html
          ? sendPage(message)
          : failure('VA', message, 'post_share_links.invalid_label', { limit: labelLimit });
      }
      if (
        !html &&
        (Object.keys(input).some((key) => key !== 'label' && !(editing && key === 'isPaused')) ||
          (editing && !hasLabel && !hasPause) ||
          (hasPause && typeof input.isPaused !== 'boolean'))
      )
        return failure('VA', systemMessage('Invalid request.'));
      if (!editing) {
        const id = post.canCreate && name ? await createLink(db, post.id, user.id, name) : null;
        if (!id)
          return html
            ? sendPage(systemMessage('Share links can only be created for public posts.'))
            : failure(
                'RJ',
                systemMessage('Share links can only be created for public posts.'),
                'post_share_links.public_post_required',
              );
        return html ? reply.redirect(`${path}/share-links`, 303) : done({ id });
      }
      if (typeof linkId !== 'string' || !/^\d+$/.test(linkId) || !Number.isSafeInteger(Number(linkId)))
        return reply.code(404).send('Not found');
      const isPaused = html || hasPause ? input.isPaused === true || input.isPaused === 'true' : undefined;
      const { count } = await db.postShareLink.updateMany({
        where: { id: Number(linkId), postId: post.id },
        data: { ...(name ? { label: name } : {}), ...(isPaused === undefined ? {} : { isPaused }) },
      });
      if (!count) return reply.code(404).send('Not found');
      return html ? reply.redirect(`${path}/share-links`, 303) : done();
    };
    routes.route<{ Params: PostParameters }>({ method: ['GET', 'POST'], url: apiPath, handler: manage });
    routes.route<{ Params: PostParameters }>({ method: 'PATCH', url: `${apiPath}/:linkId`, handler: manage });
    routes.route<{ Params: PostParameters }>({ method: ['GET', 'POST'], url: htmlPath, handler: manage });
  });
}
