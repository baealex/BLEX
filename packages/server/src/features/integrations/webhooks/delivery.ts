import { systemMessage } from '../../../platform/messages.js';
import { resolveUiLocale } from '../../../platform/locale.js';
import type { Prisma, PrismaClient } from '@prisma/client';
import { publicPostWhere } from '../../posts/data/visibility.js';
import { publicPostPath } from '../../posts/public-post.js';
import { parseWebhookUrl, sendWebhook, type SendWebhook, type WebhookResult } from './transport.js';

const claimLeaseMs = 120_000;
const maxFailures = 3;
const maxAttempts = 5;

export async function queuePostWebhooks(tx: Prisma.TransactionClient, postId: number) {
  const post = await tx.post.findUnique({ where: { id: postId }, select: { authorId: true } });
  if (!post) return;
  const channels = await tx.webhookChannel.findMany({
    where: { isActive: true, OR: [{ scope: 'global' }, { scope: 'user', ownerId: post.authorId }] },
    select: { id: true },
  });
  const availableAt = new Date(Date.now() + 2_000);
  for (const { id: channelId } of channels) {
    await tx.webhookDelivery.upsert({
      where: { postId_channelId: { postId, channelId } },
      create: { postId, channelId, availableAt },
      update: {},
    });
  }
}

async function claimDelivery(db: PrismaClient) {
  const now = new Date();
  for (;;) {
    const next = await db.webhookDelivery.findFirst({
      where: { isDone: false, availableAt: { lte: now } },
      orderBy: [{ availableAt: 'asc' }, { postId: 'asc' }, { channelId: 'asc' }],
      select: { postId: true, channelId: true, attempts: true },
    });
    if (!next) return null;
    const availableAt = new Date(now.getTime() + claimLeaseMs);
    const { count } = await db.webhookDelivery.updateMany({
      where: { ...next, isDone: false, availableAt: { lte: now } },
      data: { availableAt },
    });
    if (count) return { ...next, availableAt };
  }
}

export async function deliverPostWebhook(
  db: PrismaClient,
  siteUrl: URL,
  signal: AbortSignal,
  send: SendWebhook = sendWebhook,
) {
  const job = await claimDelivery(db);
  if (!job) return false;
  const sentAt = new Date();
  const channel = await db.webhookChannel.findFirst({
    where: { id: job.channelId, isActive: true },
    select: { url: true, scope: true, ownerId: true },
  });
  const stored = channel
    ? await db.post.findFirst({
        where: { id: job.postId, ...publicPostWhere(sentAt) },
        select: {
          authorId: true,
          title: true,
          slug: true,
          author: { select: { username: true, name: true, profile: { select: { role: true } } } },
        },
      })
    : null;
  const post = stored && {
    authorId: stored.authorId,
    title: stored.title,
    slug: stored.slug,
    username: stored.author.username,
    name: stored.author.name,
    role: stored.author.profile?.role ?? null,
  };
  const row =
    channel && post && (channel.scope === 'global' || (channel.ownerId === post.authorId && post.role === 'EDITOR'))
      ? { ...post, channelUrl: channel.url }
      : null;
  if (signal.aborted) return true;
  const target = row ? parseWebhookUrl(row.channelUrl) : null;
  let result: WebhookResult = 'permanent';
  if (row && target) {
    const preference = channel?.ownerId
      ? await db.userPreference.findUnique({ where: { userId: channel.ownerId }, select: { language: true } })
      : null;
    const locale = resolveUiLocale(preference?.language);
    const postUrl = new URL(publicPostPath(row.username, row.slug), siteUrl).href;
    const escapeMarkdown = (value: string) => value.replace(/[[\]<>\\]/g, '\\$&');
    result = await send(
      target,
      systemMessage(
        '[{value0}] published a new post. [{value1}]({value2})',
        { value0: escapeMarkdown(row.name || row.username), value1: escapeMarkdown(row.title), value2: postUrl },
        undefined,
        locale,
      ),
      postUrl,
      signal,
    );
  }
  if (signal.aborted) return true;
  const where = { ...job, isDone: false };
  const attempts = job.attempts + Number(Boolean(target));
  if (result === 'retryable' && attempts < maxAttempts) {
    await db.webhookDelivery.updateMany({
      where,
      data: { attempts, availableAt: new Date(Date.now() + 15_000 * 2 ** job.attempts) },
    });
    return true;
  }
  await db.$transaction(async (tx) => {
    const { count } = await tx.webhookDelivery.updateMany({ where, data: { isDone: true, attempts } });
    if (!count || !row) return;
    if (result === 'sent') {
      await tx.webhookChannel.updateMany({
        where: { id: job.channelId },
        data: { failureCount: 0, lastSuccessAt: sentAt },
      });
    } else {
      await tx.webhookChannel.updateMany({ where: { id: job.channelId }, data: { failureCount: { increment: 1 } } });
      await tx.webhookChannel.updateMany({
        where: { id: job.channelId, failureCount: { gte: maxFailures } },
        data: { isActive: false },
      });
    }
  });
  return true;
}
