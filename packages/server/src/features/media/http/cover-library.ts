import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { done } from '../../../platform/response.js';
import { editorAccount, type AuthoringOptions } from '../../posts/shared.js';
import { listAuthorCovers } from '../services/cover-library.js';

export function registerCoverLibraryRoutes(app: FastifyInstance, db: PrismaClient, options: AuthoringOptions): void {
  app.get('/v1/images/covers', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const account = await editorAccount(request, reply, db, options, true);
    if (!account) return reply;
    return done(await listAuthorCovers(db, account.id, new URL(request.url, options.siteUrl).searchParams));
  });
}
