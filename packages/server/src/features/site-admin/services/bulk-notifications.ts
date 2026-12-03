import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { PrismaClient } from '@prisma/client';
import { createBulkNotifications } from '../../notifications/model.js';
import { recordBulkNotificationAudit } from '../shared.js';

const recipientPageSize = 200;

interface BulkNotificationProgress {
  afterId: number;
  recipientCount: number;
  auditId: number | null;
}

export function validateNotificationUrl(value: unknown, siteUrl: URL): string | null {
  if (value === undefined) return '/';
  if (typeof value !== 'string') return null;
  const url = value.trim() || '/';
  if (url.length > 255 || /[\\\u0000-\u001f\u007f]/.test(url)) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url) && !url.startsWith('//')) return url;

  const authority = /^(?:https?:)?\/\/([^/?#]+)/i.exec(url)?.[1];
  if (!authority) return null;
  const parsed = URL.parse(url, siteUrl);
  if (!parsed) return null;
  if (parsed.hostname.startsWith('[')) return url;

  const hostname = authority.split('@').at(-1)?.split(':')[0] ?? '';
  if (!hostname || hostname.includes('%') || !/^[a-z0-9._-]+$/i.test(parsed.hostname)) return null;
  if (/^[0-9.]+$/.test(hostname) && !isIP(hostname)) return null;
  return url;
}

export async function sendBulkNotification(
  db: PrismaClient,
  actorId: number,
  content: string,
  url: string,
): Promise<number> {
  const lastUser = await db.user.findFirst({
    where: { isActive: true },
    orderBy: { id: 'desc' },
    select: { id: true },
  });
  if (!lastUser) return 0;
  const sendId = randomUUID();
  let progress: BulkNotificationProgress = { afterId: 0, recipientCount: 0, auditId: null };
  while (progress.afterId < lastUser.id) {
    const page = await db.$transaction(async (tx): Promise<BulkNotificationProgress | null> => {
      const users = await tx.user.findMany({
        where: { isActive: true, id: { gt: progress.afterId, lte: lastUser.id } },
        orderBy: { id: 'asc' },
        take: recipientPageSize,
        select: { id: true },
      });
      const last = users.at(-1);
      if (!last) return null;
      const created = await createBulkNotifications(
        tx,
        sendId,
        users.map(({ id }) => id),
        content,
        url,
      );
      const recipientCount = progress.recipientCount + created;
      const auditId = await recordBulkNotificationAudit(tx, actorId, recipientCount, progress.auditId);
      return { afterId: last.id, recipientCount, auditId };
    });
    if (!page) break;
    progress = page;
  }
  return progress.recipientCount;
}
