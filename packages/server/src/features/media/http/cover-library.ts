import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { done, failure } from '../../../platform/response.js';
import { editorAccount, type AuthoringOptions } from '../../posts/shared.js';
import { listAuthorCovers } from '../services/cover-library.js';
import { listPostImages, PostImageIndexPreparingError } from '../services/post-image-library.js';

export function registerCoverLibraryRoutes(app: FastifyInstance, db: PrismaClient, options: AuthoringOptions): void {
  app.get('/v1/images/posts', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const account = await editorAccount(request, reply, db, options, true);
    if (!account) return reply;
    try {
      return done(await listPostImages(db, account.id, new URL(request.url, options.siteUrl).searchParams));
    } catch (error) {
      if (!(error instanceof PostImageIndexPreparingError)) throw error;
      return reply.code(503).header('Retry-After', '5').send(failure('image_library_preparing', error.message));
    }
  });
  app.get('/v1/images/covers', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const account = await editorAccount(request, reply, db, options, true);
    if (!account) return reply;
    return done(await listAuthorCovers(db, account.id, new URL(request.url, options.siteUrl).searchParams));
  });
}
