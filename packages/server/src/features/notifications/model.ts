import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { publicPostWhere } from '../posts/data/visibility.js';
import { publicPostPath } from '../posts/public-post.js';
import { queuePostWebhooks } from '../integrations/webhooks/delivery.js';
import { systemMessage } from '../../platform/messages.js';
import { logError } from '../../platform/error-log.js';

export const notificationPreferences = [
  'NOTIFY_POSTS_LIKE',
  'NOTIFY_POSTS_COMMENT',
  'NOTIFY_COMMENT_LIKE',
  'NOTIFY_MENTION',
] as const;
export type NotificationPreference = (typeof notificationPreferences)[number];
export const notificationPreferenceColumns = {
  NOTIFY_POSTS_LIKE: 'notifyPostLike',
  NOTIFY_POSTS_COMMENT: 'notifyPostComment',
  NOTIFY_COMMENT_LIKE: 'notifyCommentLike',
  NOTIFY_MENTION: 'notifyMention',
} as const satisfies Record<NotificationPreference, keyof Prisma.UserPreferenceSelect>;
export const notificationPreferenceSelect = {
  notifyPostLike: true,
  notifyPostComment: true,
  notifyCommentLike: true,
  notifyMention: true,
} satisfies Prisma.UserPreferenceSelect;
export type NotificationKey =
  | 'post.commented'
  | 'comment.mentioned'
  | 'comment.liked'
  | 'comment.replied'
  | 'post.liked'
  | 'post.published'
  | 'subscriber.new';

interface NotificationInput {
  recipientId: number;
  actor: string;
  url: string;
  title: string;
  key: NotificationKey;
  commentId?: number;
  preference?: NotificationPreference;
  hiddenKey?: string;
}

export function notificationText(key: string, data: Record<string, unknown>, fallback = '', language = 'ko') {
  if (key === 'subscriber.new') {
    const count = data.count;
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return fallback;
    const locale = language === 'en' ? 'en' : 'ko';
    return count === 1
      ? systemMessage('You have a new subscriber. You now have {count} subscriber.', { count }, undefined, locale)
      : systemMessage('You have a new subscriber. You now have {count} subscribers.', { count }, undefined, locale);
  }
  const { actor, post_title: title } = data;
  if (typeof actor !== 'string' || typeof title !== 'string') return fallback;
  const values = { actor, title };
  const locale = language === 'en' ? 'en' : 'ko';
  switch (key) {
    case 'post.commented':
      return systemMessage('@{actor} commented on "{title}".', values, undefined, locale);
    case 'comment.mentioned':
      return systemMessage('@{actor} mentioned you in "{title}".', values, undefined, locale);
    case 'comment.liked':
      return systemMessage('@{actor} liked your comment on "{title}".', values, undefined, locale);
    case 'comment.replied':
      return systemMessage('@{actor} replied to your comment on "{title}".', values, undefined, locale);
    case 'post.liked':
      return systemMessage('@{actor} liked "{title}".', values, undefined, locale);
    case 'post.published':
      return systemMessage('@{actor} published a new post: "{title}".', values, undefined, locale);
    default:
      return fallback;
  }
}

export function notificationCommentId(data: Record<string, unknown>): number | null {
  const id = Number(data.comment_id);
  return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

export function notificationLink(url: string, data: Record<string, unknown>): string {
  const comment = notificationCommentId(data);
  return comment && url.startsWith('/') && !/[?#]/.test(url) ? `${url}?comment=${comment}#comment-${comment}` : url;
}

export function notificationParams(value: Prisma.JsonValue): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function telegramDeliveryEnabled(tx: Prisma.TransactionClient) {
  const settings = await tx.integrationSetting.findUnique({
    where: { id: 1 },
    select: { telegramEnabled: true, telegramBotToken: true },
  });
  return Boolean(settings?.telegramEnabled && settings.telegramBotToken);
}

export async function queueNotification(
  tx: Prisma.TransactionClient,
  notificationId: number,
  userId: number,
  telegramEnabled?: boolean,
) {
  if (!(telegramEnabled ?? (await telegramDeliveryEnabled(tx)))) return;
  const connection = await tx.telegramConnection.findFirst({
    where: { userId, telegramId: { not: '' } },
    select: { userId: true },
  });
  if (!connection) return;
  await tx.notificationDelivery.upsert({
    where: { notificationId },
    create: { notificationId, availableAt: new Date() },
    update: {},
  });
}

function hashNotificationKey(value: string): string {
  return createHash('sha256').update(value).digest('base64');
}

function subscriberNotificationKey(recipientId: number, hiddenKey: string): string {
  return hashNotificationKey(`${hiddenKey}:${recipientId}`);
}

async function storeNotification(
  tx: Prisma.TransactionClient,
  data: Pick<
    Prisma.NotificationUncheckedCreateInput,
    'key' | 'userId' | 'url' | 'content' | 'messageKey' | 'messageParams'
  >,
  telegramEnabled?: boolean,
  createdAt = new Date(),
): Promise<boolean> {
  let notificationId: number;
  try {
    ({ id: notificationId } = await tx.notification.create({
      data: { ...data, createdAt, updatedAt: createdAt },
      select: { id: true },
    }));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false;
    throw error;
  }
  await queueNotification(tx, notificationId, data.userId, telegramEnabled);
  return true;
}

export async function createNewSubscriberNotification(
  tx: Prisma.TransactionClient,
  authorId: number,
  count: number,
  now = new Date(),
): Promise<boolean> {
  const recent = await tx.notification.findFirst({
    where: {
      userId: authorId,
      messageKey: 'subscriber.new',
      createdAt: { gt: new Date(now.getTime() - 86_400_000) },
    },
    select: { id: true },
  });
  if (recent) return false;
  const messageParams = { count };
  return storeNotification(
    tx,
    {
      key: subscriberNotificationKey(authorId, `new-subscriber:${now.getTime()}`),
      userId: authorId,
      url: '/settings/stats',
      content: notificationText('subscriber.new', messageParams),
      messageKey: 'subscriber.new',
      messageParams,
    },
    undefined,
    now,
  );
}

export async function createNotification(
  tx: Prisma.TransactionClient,
  input: NotificationInput,
  telegramEnabled?: boolean,
) {
  const user = await tx.user.findFirst({
    where: { id: input.recipientId, isActive: true },
    select: { username: true },
  });
  if (!user || user.username === input.actor) return false;
  if (input.preference) {
    const stored = await tx.userPreference.findUnique({
      where: { userId: input.recipientId },
      select: notificationPreferenceSelect,
    });
    if (stored?.[notificationPreferenceColumns[input.preference]] !== true) return false;
  }
  const data = {
    actor: input.actor,
    ...(input.commentId ? { comment_id: input.commentId } : {}),
    post_title: input.title,
  };
  const payload = JSON.stringify(data);
  const key = input.hiddenKey
    ? subscriberNotificationKey(input.recipientId, input.hiddenKey)
    : hashNotificationKey(`${user.username}${input.url}${input.key}:${payload}`);
  return storeNotification(
    tx,
    {
      key,
      userId: input.recipientId,
      url: input.url,
      content: notificationText(input.key, data),
      messageKey: input.key,
      messageParams: data,
    },
    telegramEnabled,
  );
}

export async function createBulkNotifications(
  tx: Prisma.TransactionClient,
  sendId: string,
  recipientIds: number[],
  content: string,
  url: string,
): Promise<number> {
  const telegramEnabled = await telegramDeliveryEnabled(tx);
  let created = 0;
  for (const userId of recipientIds) {
    const key = hashNotificationKey(`bulk-notification:${sendId}:${userId}`);
    if (await storeNotification(tx, { key, userId, content, url, messageParams: {} }, telegramEnabled)) created += 1;
  }
  return created;
}

function readyPublicationWhere(now = new Date()) {
  return {
    publishAt: { lte: now },
    post: publicPostWhere(now),
  } satisfies Prisma.ScheduledPublicationWhereInput;
}

async function notifiedSubscribers(
  tx: Prisma.TransactionClient,
  subscriberIds: number[],
  hiddenKey: string,
  priorUrls: string[],
): Promise<Set<number>> {
  const keys = new Set(subscriberIds.map((id) => subscriberNotificationKey(id, hiddenKey)));
  const announced = await tx.notification.findMany({
    where: {
      userId: { in: subscriberIds },
      messageKey: 'post.published',
      OR: [{ key: { in: [...keys] } }, { url: { in: priorUrls } }],
    },
    select: {
      key: true,
      url: true,
      userId: true,
      messageParams: true,
      user: { select: { username: true, usernameChanges: { select: { username: true } } } },
    },
  });
  const notified = new Set<number>();
  for (const row of announced) {
    if (keys.has(row.key)) {
      notified.add(row.userId);
      continue;
    }
    const { actor, post_title } = notificationParams(row.messageParams);
    const previousKeySuffix = `${row.url}post.published:${JSON.stringify({ actor, post_title })}${hiddenKey}`;
    const usernames = [row.user.username, ...row.user.usernameChanges.map(({ username }) => username)];
    if (usernames.some((username) => hashNotificationKey(username + previousKeySuffix) === row.key)) {
      notified.add(row.userId);
    }
  }
  return notified;
}

const SUBSCRIBER_PAGE_SIZE = 200;
const MAX_SUBSCRIBER_PAGES_PER_RUN = 10;
const announcementProgress = new WeakMap<PrismaClient, Map<number, number>>();

async function notifySubscriberPage(
  tx: Prisma.TransactionClient,
  postId: number,
  afterSubscriber: number,
): Promise<{ next: number | null } | null> {
  const publication = await tx.scheduledPublication.findFirst({
    where: { postId, ...readyPublicationWhere() },
    select: { post: { select: { authorId: true, title: true, slug: true, author: { select: { username: true } } } } },
  });
  if (!publication) return null;
  const { authorId, title, slug, author } = publication.post;
  const found = await tx.authorSubscription.findMany({
    where: { authorId, subscriberId: { gt: afterSubscriber } },
    orderBy: { subscriberId: 'asc' },
    take: SUBSCRIBER_PAGE_SIZE + 1,
    select: { subscriberId: true },
  });
  if (!found.length) return { next: null };
  const subscribers = found.slice(0, SUBSCRIBER_PAGE_SIZE).map(({ subscriberId }) => subscriberId);
  const next = found.length > SUBSCRIBER_PAGE_SIZE ? subscribers[SUBSCRIBER_PAGE_SIZE - 1] : null;
  const aliases = await tx.usernameChange.findMany({ where: { userId: authorId }, select: { username: true } });
  const url = publicPostPath(author.username, slug);
  const priorUrls = [url, ...aliases.map(({ username }) => publicPostPath(username, slug))];
  const hiddenKey = `post-published:${postId}`;
  const alreadyNotified = await notifiedSubscribers(tx, subscribers, hiddenKey, priorUrls);
  const telegramEnabled = await telegramDeliveryEnabled(tx);
  for (const recipientId of subscribers) {
    if (alreadyNotified.has(recipientId)) continue;
    await createNotification(
      tx,
      { recipientId, actor: author.username, title, url, key: 'post.published', hiddenKey },
      telegramEnabled,
    );
  }
  return { next };
}

export async function syncPostPublication(
  tx: Prisma.TransactionClient,
  postId: number,
  { announce = false, subscribersNotified = false } = {},
) {
  const post = await tx.post.findUnique({
    where: { id: postId },
    select: { publishedAt: true },
  });
  if (!post?.publishedAt) {
    await tx.scheduledPublication.deleteMany({ where: { postId } });
  } else if (post.publishedAt > new Date() || (announce && !subscribersNotified)) {
    await tx.scheduledPublication.upsert({
      where: { postId },
      create: { postId, publishAt: post.publishedAt },
      update: { publishAt: post.publishedAt },
    });
  } else if (announce && subscribersNotified) {
    const { count } = await tx.scheduledPublication.deleteMany({ where: { postId } });
    if (count) await queuePostWebhooks(tx, postId);
  }
}

export async function processScheduledPublications(db: PrismaClient) {
  const ready = await db.scheduledPublication.findMany({
    where: readyPublicationWhere(),
    orderBy: { publishAt: 'asc' },
    take: 20,
    select: { postId: true },
  });
  const progress = announcementProgress.get(db) ?? new Map<number, number>();
  announcementProgress.set(db, progress);
  if (progress.size) {
    const pending = await db.scheduledPublication.findMany({
      where: { postId: { in: [...progress.keys()] } },
      select: { postId: true },
    });
    const pendingIds = new Set(pending.map(({ postId }) => postId));
    for (const postId of progress.keys()) {
      if (!pendingIds.has(postId)) progress.delete(postId);
    }
  }
  let pages = MAX_SUBSCRIBER_PAGES_PER_RUN;
  for (const { postId } of ready) {
    if (pages <= 0) break;
    try {
      while (pages > 0) {
        pages -= 1;
        const page = await db.$transaction(
          async (tx) => {
            const result = await notifySubscriberPage(tx, postId, progress.get(postId) ?? 0);
            if (result?.next === null) {
              await syncPostPublication(tx, postId, { announce: true, subscribersNotified: true });
            }
            return result;
          },
          { timeout: 15_000 },
        );
        if (!page) break;
        if (page.next === null) {
          progress.delete(postId);
          break;
        }
        progress.set(postId, page.next);
      }
    } catch (error) {
      logError(`BLEX could not publish scheduled post ${postId}.`, error);
    }
  }
}
