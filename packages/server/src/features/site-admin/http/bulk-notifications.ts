import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { systemMessage } from '../../../platform/messages.js';
import { done, failure } from '../../../platform/response.js';
import { apiAccess, apiJsonBody, csrfValid, type AdminSettingsOptions } from '../shared.js';
import { sendBulkNotification, validateNotificationUrl } from '../services/bulk-notifications.js';

export function registerAdminNotificationRoutes(app: FastifyInstance, db: PrismaClient, options: AdminSettingsOptions) {
  async function superuserAccess(request: FastifyRequest) {
    const permission = await apiAccess(request, db, options);
    if ('response' in permission) return permission;
    if (!permission.access.superuser) return { response: failure('RJ', 'Superuser access is required.') };
    return permission;
  }

  app.get('/v1/admin/bulk-notifications', async (request, reply) => {
    const permission = await superuserAccess(request);
    if ('response' in permission) return reply.send(permission.response);
    const recipientCount = await db.user.count({ where: { isActive: true } });
    return reply.send(done({ recipientCount }));
  });

  app.post('/v1/admin/bulk-notifications', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const permission = await superuserAccess(request);
    if ('response' in permission) return reply.send(permission.response);
    if (!csrfValid(request, options)) return reply.code(403).type('text/plain; charset=utf-8').send('Forbidden');
    const { content, url } = apiJsonBody(request);
    if (typeof content !== 'string' || !content.trim()) {
      return reply.send(failure('VA', systemMessage('Enter the notification text.')));
    }
    const target = validateNotificationUrl(url, options.siteUrl);
    if (target === null) {
      return reply.send(failure('VA', systemMessage('Enter a valid relative link or HTTP(S) URL.')));
    }
    const recipientCount = await sendBulkNotification(db, permission.user.id, content, target);
    return reply.send(done({ recipientCount }));
  });
}
