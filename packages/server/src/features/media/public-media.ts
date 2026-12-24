import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { realpath, stat } from 'node:fs/promises';
import { findCoverThumbnail } from './services/cover-thumbnails.js';
import { findPublicFile } from './services/public-files.js';

export async function registerPublicMedia(app: FastifyInstance, mediaRoot: string, writable: boolean) {
  const root = await realpath(mediaRoot);
  if (!(await stat(root)).isDirectory()) throw new Error('BLEX_MEDIA_PATH must point to a directory.');

  app.register(async (media) => {
    await media.register(fastifyStatic, { root, serve: false, maxAge: '1h', immutable: false });

    media.get<{ Params: { '*': string } }>('/resources/media/*', async (request, reply) => {
      const path = request.params['*'];
      const stored = (await findPublicFile(root, path)) ?? (await findCoverThumbnail(root, path, writable));
      if (!stored) return reply.code(404).send('Not found');
      return reply
        .header('Content-Security-Policy', 'sandbox')
        .header('X-Frame-Options', 'DENY')
        .header('X-Content-Type-Options', 'nosniff')
        .sendFile(stored);
    });
  });
}
