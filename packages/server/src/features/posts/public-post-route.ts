import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { authCookieOptions, csrfCookie, requestCookies } from '../../platform/cookies.js';
import { csrfPattern } from '../../platform/csrf.js';
import type { ViewTickets } from '../../platform/view-tickets.js';
import { createToken, type readSession } from '../auth/session.js';
import { relatedPosts } from '../authors/public-activity.js';
import { readReaderPostView } from '../engagement/index.js';
import { loadMediaLazily } from './media-loading.js';
import { renderPublicPostPage } from './public-post-view.js';
import { publicPostPath, readPostPresentation, readPublicPost } from './public-post.js';

type PublicPostRouteOptions = {
  siteUrl: URL;
  writable: boolean;
  mediaRoot?: string;
  currentUser: (request: FastifyRequest) => ReturnType<typeof readSession>;
  viewTickets?: ViewTickets | null;
};

type PublicPostRequest = {
  Params: { username: string; slug: string };
  Querystring: { comment?: unknown };
};

export function registerPublicPostRoute(
  app: FastifyInstance,
  db: PrismaClient,
  { siteUrl, writable, mediaRoot, currentUser, viewTickets }: PublicPostRouteOptions,
) {
  app.get<PublicPostRequest>('/@:username/:slug', async (request, reply) => {
    const { username, slug } = request.params;
    const viewer = await currentUser(request);
    const post = await readPublicPost(db, username, slug, viewer?.id);
    if (!post) return reply.code(404).send('Not found');
    if (post.username !== username) return reply.redirect(publicPostPath(post.username, post.slug), 302);

    const presentation = await readPostPresentation(db, post);
    const publicArticle = writable && post.visibility === 'public';
    const canManage = viewer?.username === post.username && Boolean(viewer.hasEditorRole);
    const rawComment = request.query.comment;
    const comment = typeof rawComment === 'string' && /^\d{1,10}$/.test(rawComment) ? Number(rawComment) : 0;
    const commentTarget = comment > 0 && comment <= 2_147_483_647 ? comment : null;
    const [reader, related, history, contentHtml] = await Promise.all([
      publicArticle || (writable && canManage && post.visibility !== 'draft')
        ? readReaderPostView(db, post.slug, viewer?.id ?? null, post.visibility !== 'public', commentTarget)
        : null,
      publicArticle && presentation.tags.length ? relatedPosts(db, post.id, post.authorId) : [],
      canManage ? db.postRevision.findFirst({ where: { postId: post.id }, select: { id: true } }) : null,
      loadMediaLazily(post, mediaRoot),
    ]);
    const viewTicket =
      publicArticle && viewTickets && viewer?.id !== post.authorId
        ? viewTickets.issue({ kind: 'post', username: post.username, slug: post.slug }, request.headers.referer)
        : null;
    if (viewTicket) reply.header('Cache-Control', 'private, no-cache');
    let csrf = requestCookies(request)[csrfCookie] ?? '';
    if (viewer) {
      reply.header('Cache-Control', 'private, no-store');
      if (!csrfPattern.test(csrf)) {
        csrf = createToken();
        reply.setCookie(csrfCookie, csrf, authCookieOptions(siteUrl));
      }
    }
    if (post.visibility !== 'public') reply.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
    if (presentation.aeoEnabled && post.visibility === 'public') {
      const markdown = new URL(`${publicPostPath(post.username, post.slug)}.md`, siteUrl);
      const llms = new URL('/llms.txt', siteUrl);
      reply.header('Link', `<${markdown.href}>; rel="alternate"; type="text/markdown", <${llms.href}>; rel="llms-txt"`);
      reply.header('X-Llms-Txt', llms.href);
    }
    return reply
      .type('text/html; charset=utf-8')
      .header('Vary', 'Cookie')
      .send(
        renderPublicPostPage(
          { ...post, contentHtml },
          presentation,
          siteUrl,
          reader,
          csrf,
          canManage,
          viewer && { ...viewer, unreadCount: viewer.notifyCount },
          related,
          undefined,
          history !== null,
          viewTicket,
        ),
      );
  });
}
