import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { systemMessage } from '../../../platform/messages.js';
import { failure } from '../../../platform/response.js';
import {
  type AdminSettingsOptions,
  apiAccess,
  csrfValid,
  positiveInteger,
  sendApiResult,
} from '../../site-admin/shared.js';
import { createMediaLibrary, maxDeletePaths, parseDeletePaths, parseMediaFilter } from '../services/library.js';

export function registerMediaLibraryRoutes(routes: FastifyInstance, db: PrismaClient, options: AdminSettingsOptions) {
  const library = createMediaLibrary(db, options.mediaRoot);

  const superuserAccess = async (request: FastifyRequest) => {
    const permission = await apiAccess(request, db, options);
    if ('response' in permission) return permission;
    if (!permission.access.superuser) return { response: failure('RJ', 'Superuser access is required.') };
    return permission;
  };

  routes.get('/v1/admin/media', async (request, reply) => {
    const permission = await superuserAccess(request);
    if ('response' in permission) return reply.send(permission.response);
    const params = new URL(request.url, 'https://blex.invalid').searchParams;
    return sendApiResult(
      reply,
      await library.list({
        filter: parseMediaFilter(params.get('filter')),
        page: positiveInteger(params.get('page'), 1),
        refresh: params.get('refresh') === '1',
      }),
    );
  });

  routes.post<{ Body: unknown }>('/v1/admin/media/delete', { bodyLimit: 32 * 1024 }, async (request, reply) => {
    if (!csrfValid(request, options)) return reply.code(403).type('text/plain; charset=utf-8').send('Forbidden');
    const permission = await superuserAccess(request);
    if ('response' in permission) return reply.send(permission.response);
    const paths = parseDeletePaths(request.body);
    if (!paths) {
      return reply.send(
        failure('VA', systemMessage('Choose up to {value0} media files to delete.', { value0: maxDeletePaths })),
      );
    }
    return sendApiResult(reply, await library.remove(permission.user.id, paths));
  });
}
