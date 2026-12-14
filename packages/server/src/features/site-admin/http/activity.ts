import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { translateMessage, systemMessage } from '../../../platform/messages.js';
import { done } from '../../../platform/response.js';
import { type AdminSettingsOptions, apiAccess, isoDate, positiveInteger } from '../shared.js';

const pageSize = 30;

function activityMessage(message: string, action: number): string {
  if (message) return translateMessage(`server.${message}`, message, {});
  if (action === 1) return systemMessage('Added an item');
  if (action === 2) return systemMessage('Changed an item');
  if (action === 3) return systemMessage('Deleted an item');
  return systemMessage('Recorded an action');
}

export function registerActivityRoutes(routes: FastifyInstance, db: PrismaClient, options: AdminSettingsOptions) {
  routes.get<{ Querystring: { page?: string } }>('/v1/admin/activity', async (request, reply) => {
    const permission = await apiAccess(request, db, options);
    if ('response' in permission) return reply.send(permission.response);
    const requestedPage = Math.max(1, positiveInteger(request.query.page ?? null, 1));
    return db.$transaction(async (tx) => {
      const total = await tx.adminLog.count();
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(requestedPage, totalPages);
      const rows = await tx.adminLog.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          target: true,
          action: true,
          objectName: true,
          objectId: true,
          message: true,
          createdAt: true,
          user: { select: { username: true } },
        },
      });
      return done({
        entries: rows.map(({ user, message, createdAt, ...row }) => {
          const recipientCount =
            row.target === 'bulknotification' && row.action === 1
              ? /^Sent a bulk notification to (\d+) active users\.$/.exec(message)?.[1]
              : undefined;
          return {
            ...row,
            actor: user.username,
            objectName: recipientCount ? systemMessage('Bulk notification') : row.objectName,
            message: recipientCount
              ? systemMessage('Sent a bulk notification to {count} active users.', { count: recipientCount })
              : activityMessage(message, row.action),
            createdDate: isoDate(createdAt),
          };
        }),
        pagination: { page, pageSize, total, totalPages, hasNext: page < totalPages, hasPrevious: page > 1 },
      });
    });
  });
}
