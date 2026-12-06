import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { TelegramDeliveryInfo, TelegramFailureKind } from '@blex/contracts/telegram';

type DeliveryDatabase = PrismaClient | Prisma.TransactionClient;

export interface TelegramAttempt {
  userId: number;
  connectionKey: string;
  attemptId: string;
}

export interface TelegramSendResult {
  status: 'sent' | 'retryable' | 'failed';
  failureKind: TelegramFailureKind | null;
  retryAfterMs: number;
}

const connectionKey = (telegramId: string) => createHash('sha256').update(telegramId).digest('hex');

export async function beginTelegramDelivery(
  db: PrismaClient,
  userId: number,
  telegramId: string,
  kind: string,
): Promise<TelegramAttempt | null> {
  return db.$transaction(async (tx) => {
    const previous = await tx.telegramDeliveryState.findUnique({ where: { userId } });
    const now = new Date();
    if (kind === 'test' && previous?.nextTestAt && previous.nextTestAt > now) return null;
    const attempt = { userId, connectionKey: connectionKey(telegramId), attemptId: randomUUID() };
    const data = {
      connectionKey: attempt.connectionKey,
      attemptId: attempt.attemptId,
      kind,
      status: 'sending',
      failureKind: '',
      lastAttemptAt: now,
      lastSuccessAt: previous?.connectionKey === attempt.connectionKey ? previous.lastSuccessAt : null,
      retryAt: null,
      ...(kind === 'test' ? { nextTestAt: new Date(now.getTime() + 60_000) } : {}),
    };
    await tx.telegramDeliveryState.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    return attempt;
  });
}

export async function finishTelegramDelivery(
  db: DeliveryDatabase,
  attempt: TelegramAttempt,
  result: TelegramSendResult,
  retryAt: Date | null = null,
  exhausted = false,
): Promise<void> {
  const { userId, connectionKey: key, attemptId } = attempt;
  const now = new Date();
  if (result.status === 'sent') {
    await db.telegramDeliveryState.updateMany({
      where: { userId, connectionKey: key, OR: [{ lastSuccessAt: null }, { lastSuccessAt: { lt: now } }] },
      data: { lastSuccessAt: now },
    });
  }
  await db.telegramDeliveryState.updateMany({
    where: { userId, connectionKey: key, attemptId },
    data: {
      status: result.status === 'sent' ? 'sent' : retryAt ? 'retrying' : exhausted ? 'exhausted' : 'failed',
      failureKind: result.failureKind ?? '',
      retryAt,
    },
  });
  if (result.failureKind === 'rate-limit' && result.retryAfterMs > 0) {
    const nextTestAt = new Date(now.getTime() + Math.max(60_000, result.retryAfterMs));
    await db.telegramDeliveryState.updateMany({
      where: { userId, connectionKey: key, OR: [{ nextTestAt: null }, { nextTestAt: { lt: nextTestAt } }] },
      data: { nextTestAt },
    });
  }
}

export async function readTelegramDelivery(
  db: PrismaClient,
  userId: number,
  telegramId: string,
): Promise<{ delivery: TelegramDeliveryInfo | null; nextTestAt: string | null }> {
  const state = await db.telegramDeliveryState.findUnique({ where: { userId } });
  const nextTestAt = state?.nextTestAt?.toISOString() ?? null;
  if (!telegramId || !state || state.connectionKey !== connectionKey(telegramId)) return { delivery: null, nextTestAt };
  const stale = state.status === 'sending' && state.lastAttemptAt.getTime() < Date.now() - 30_000;
  return {
    delivery: {
      status: stale ? 'failed' : (state.status as TelegramDeliveryInfo['status']),
      kind: state.kind,
      failureKind: stale ? 'unknown' : ((state.failureKind || null) as TelegramFailureKind | null),
      lastAttemptAt: state.lastAttemptAt.toISOString(),
      lastSuccessAt: state.lastSuccessAt?.toISOString() ?? null,
      retryAt: state.retryAt?.toISOString() ?? null,
    },
    nextTestAt,
  };
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
  send: typeof fetch,
  signal?: AbortSignal,
): Promise<TelegramSendResult> {
  try {
    const timeout = AbortSignal.timeout(8_000);
    const response = await send(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4_096) }),
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const body = (await response.json().catch(() => null)) as {
      ok?: unknown;
      error_code?: unknown;
      description?: unknown;
      parameters?: { retry_after?: unknown };
    } | null;
    if (response.ok && body?.ok === true) return { status: 'sent', failureKind: null, retryAfterMs: 0 };
    const code = typeof body?.error_code === 'number' ? body.error_code : response.status;
    const seconds = Number(body?.parameters?.retry_after ?? response.headers.get('Retry-After'));
    const retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1_000, 3_600_000) : 0;
    const description = typeof body?.description === 'string' ? body.description : '';
    const failureKind: TelegramFailureKind =
      code === 429
        ? 'rate-limit'
        : code >= 500
          ? 'server'
          : code === 401 || code === 404
            ? 'authentication'
            : code === 403
              ? /blocked/i.test(description)
                ? 'blocked'
                : 'permission'
              : code === 400 && /chat not found/i.test(description)
                ? 'destination'
                : 'unknown';
    return { status: code === 429 || code >= 500 ? 'retryable' : 'failed', failureKind, retryAfterMs };
  } catch {
    return { status: 'retryable', failureKind: 'network', retryAfterMs: 0 };
  }
}
