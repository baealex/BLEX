import type { PrismaClient } from '@prisma/client';
import { decryptSecret } from '../auth/encrypted-secret.js';
import { deliverPostWebhook } from '../integrations/webhooks/delivery.js';
import { notificationCommentId, notificationLink, notificationParams, processScheduledPublications } from './model.js';
import { liveComment, telegramNotificationText } from './telegram-message.js';
import { resolveUiLocale } from '../../platform/locale.js';
import { logError } from '../../platform/error-log.js';
import {
  beginTelegramDelivery,
  finishTelegramDelivery,
  sendTelegramMessage,
  type TelegramSendResult,
} from '../integrations/telegram-delivery.js';

const maxAttempts = 8;
const claimLeaseMs = 120_000;
const sendsPerKindPerTick = 40;
const tickBudgetMs = 4_000;

async function claimDelivery(db: PrismaClient) {
  const now = new Date();
  for (;;) {
    const next = await db.notificationDelivery.findFirst({
      where: { availableAt: { lte: now } },
      orderBy: [{ availableAt: 'asc' }, { notificationId: 'asc' }],
      select: { notificationId: true, attempts: true },
    });
    if (!next) return null;
    const { count } = await db.notificationDelivery.updateMany({
      where: { notificationId: next.notificationId, attempts: next.attempts, availableAt: { lte: now } },
      data: { attempts: { increment: 1 }, availableAt: new Date(now.getTime() + claimLeaseMs) },
    });
    if (count) return { notificationId: next.notificationId, attempts: next.attempts + 1 };
  }
}

export async function deliverTelegramNotification(
  db: PrismaClient,
  siteUrl: URL,
  cipherKey: string,
  send: typeof fetch,
  signal: AbortSignal,
) {
  const job = await claimDelivery(db);
  if (!job) return false;

  const settings = await db.integrationSetting.findUnique({
    where: { id: 1 },
    select: { telegramEnabled: true, telegramBotToken: true },
  });
  const notification = await db.notification.findFirst({
    where: { id: job.notificationId, user: { isActive: true, telegram: { isNot: null } } },
    select: {
      userId: true,
      content: true,
      url: true,
      messageKey: true,
      messageParams: true,
      user: { select: { telegram: { select: { telegramId: true } } } },
    },
  });
  const params = notificationParams(notification?.messageParams ?? null);
  const commentId = notificationCommentId(params);
  const comment = commentId ? await liveComment(db, commentId) : undefined;
  const message = settings?.telegramEnabled && comment !== null ? notification : null;
  const token = message && settings && decryptSecret(settings.telegramBotToken, cipherKey);
  const chat = message?.user.telegram && decryptSecret(message.user.telegram.telegramId, cipherKey);
  const attempt = message?.user.telegram?.telegramId
    ? await beginTelegramDelivery(
        db,
        message.userId,
        message.user.telegram.telegramId,
        message.messageKey || 'notification',
      )
    : null;
  let result: TelegramSendResult = { status: 'failed', failureKind: 'configuration', retryAfterMs: 0 };
  let wait = Math.min(3_600_000, 15_000 * 2 ** (job.attempts - 1));
  if (message && token && /^\d+:[A-Za-z0-9_-]+$/.test(token) && chat && /^-?\d+$/.test(chat)) {
    const url = URL.parse(notificationLink(message.url, params), siteUrl);
    const safeUrl = url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    const preferences = await db.userPreference.findUnique({
      where: { userId: message.userId },
      select: { language: true },
    });
    const text = telegramNotificationText({
      key: message.messageKey,
      params,
      fallback: message.content,
      link: safeUrl,
      preview: comment?.preview ?? null,
      locale: resolveUiLocale(preferences?.language),
    });
    result = await sendTelegramMessage(token, chat, text, send, signal);
    wait = Math.max(wait, result.retryAfterMs);
  }
  const retryAt = result.status === 'retryable' && job.attempts < maxAttempts ? new Date(Date.now() + wait) : null;
  await db.$transaction(async (tx) => {
    const where = { notificationId: job.notificationId, attempts: job.attempts };
    const { count } = retryAt
      ? await tx.notificationDelivery.updateMany({ where, data: { availableAt: retryAt } })
      : await tx.notificationDelivery.deleteMany({ where });
    if (count && attempt)
      await finishTelegramDelivery(tx, attempt, result, retryAt, result.status === 'retryable' && !retryAt);
  });
  return true;
}

export async function runNotificationTick(
  db: PrismaClient,
  siteUrl: URL,
  cipherKey: string,
  send: typeof fetch,
  signal: AbortSignal,
  webhooksFirst = false,
) {
  const deadline = performance.now() + tickBudgetMs;
  try {
    await processScheduledPublications(db);
  } catch (error) {
    logError('BLEX scheduled publishing failed.', error);
  }
  try {
    const telegram = {
      remaining: sendsPerKindPerTick,
      deliver: () => deliverTelegramNotification(db, siteUrl, cipherKey, send, signal),
    };
    const webhook = { remaining: sendsPerKindPerTick, deliver: () => deliverPostWebhook(db, siteUrl, signal) };
    const queues = webhooksFirst ? [webhook, telegram] : [telegram, webhook];
    while (telegram.remaining || webhook.remaining) {
      for (const queue of queues) {
        if (signal.aborted || performance.now() >= deadline) return;
        if (queue.remaining) queue.remaining = (await queue.deliver()) ? queue.remaining - 1 : 0;
      }
    }
  } catch (error) {
    logError('BLEX notification delivery polling failed.', error);
  }
}

export function startNotificationWorker(db: PrismaClient, siteUrl: URL, cipherKey: string, send = fetch) {
  const controller = new AbortController();
  let running: Promise<void> | undefined;
  let webhooksFirst = false;
  const timer = setInterval(() => {
    if (running) return;
    running = runNotificationTick(db, siteUrl, cipherKey, send, controller.signal, webhooksFirst).finally(() => {
      running = undefined;
    });
    webhooksFirst = !webhooksFirst;
  }, 5_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    controller.abort();
    await running;
  };
}
