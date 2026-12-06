import { systemMessage } from '../../platform/messages.js';
import { resolveUiLocale } from '../../platform/locale.js';
import formBody from '@fastify/formbody';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import QRCode from 'qrcode';
import { formInput } from '../../platform/csrf.js';
import { decryptSecret, encryptSecret } from '../auth/encrypted-secret.js';
import { done, failure } from '../../platform/response.js';
import type { TelegramStatus } from '@blex/contracts/telegram';
import {
  beginTelegramDelivery,
  finishTelegramDelivery,
  readTelegramDelivery,
  sendTelegramMessage,
} from './telegram-delivery.js';

interface TelegramOptions {
  currentUser: (request: FastifyRequest) => Promise<{
    id: number;
    username: string;
    hasEditorRole?: boolean;
    isStaff?: boolean;
    hasConnectedTelegram: boolean;
    notifyCount?: number;
  } | null>;
  validateCsrf: (request: FastifyRequest) => boolean;
  siteUrl: URL;
  cipherKey: string;
  secretKey: string;
  fetchProvider?: typeof fetch;
}

const tokenChars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function telegramWebhookSecret(secretKey: string, botToken: string) {
  return createHmac('sha256', secretKey).update(`telegram-webhook:${botToken}`).digest('hex');
}

async function telegramConfig(db: PrismaClient, cipherKey: string) {
  const row = await db.integrationSetting.findUnique({
    where: { id: 1 },
    select: { telegramBotUsername: true, telegramBotToken: true, telegramEnabled: true },
  });
  const decrypted = row?.telegramEnabled ? decryptSecret(row.telegramBotToken, cipherKey) : null;
  const token = decrypted && /^\d+:[a-zA-Z0-9_-]+$/.test(decrypted) ? decrypted : '';
  const username = row?.telegramBotUsername.trim() ?? '';
  return {
    username,
    token,
    enabled: row?.telegramEnabled === true,
    configured: Boolean(token && /^[a-zA-Z0-9_]{1,64}$/.test(username)),
  };
}

async function issueConnection(db: PrismaClient, userId: number, username: string) {
  const code = await db.$transaction(async (tx) => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = Array.from({ length: 6 }, () => tokenChars[randomInt(tokenChars.length)]).join('');
      if (await tx.telegramConnection.findFirst({ where: { authToken: code }, select: { userId: true } })) continue;
      const now = Date.now();
      const authTokenExpiresAt = new Date(now + 86_400_000);
      await tx.telegramConnection.upsert({
        where: { userId },
        create: { userId, authToken: code, authTokenExpiresAt, createdAt: new Date(now) },
        update: { authToken: code, authTokenExpiresAt },
      });
      return code;
    }
    throw new Error('Could not allocate a Telegram connection token');
  });
  const link = `https://t.me/${username}?start=${code}`;
  return { token: code, link, qrCode: await QRCode.toDataURL(link, { margin: 2 }) };
}

function extractMessage(input: Record<string, unknown>) {
  const message = input.message;
  if (!message || typeof message !== 'object' || !('from' in message) || !('text' in message)) return null;
  const from = message.from;
  if (!from || typeof from !== 'object' || !('id' in from)) return null;
  const sender = from.id;
  const chatId = typeof sender === 'number' && Number.isSafeInteger(sender) ? String(sender) : sender;
  if (typeof chatId !== 'string' || !/^\d{1,16}$/.test(chatId)) return null;
  const parts = typeof message.text === 'string' ? message.text.trim().split(/\s+/) : [];
  const source =
    parts[0]?.split('@')[0] === '/start' && parts.length === 2 ? parts[1] : parts.length === 1 ? parts[0] : '';
  return { chatId, code: /^[a-zA-Z0-9]{6}$/.test(source) ? source : '' };
}

async function handleBotLink(
  db: PrismaClient,
  options: TelegramOptions,
  botToken: string,
  message: NonNullable<ReturnType<typeof extractMessage>>,
) {
  let text = systemMessage('Explore BLEX.\n\n{value0}', { value0: options.siteUrl.origin });
  if (message.code) {
    const pending = await db.telegramConnection.findFirst({
      where: { authToken: message.code, user: { isActive: true } },
      orderBy: { userId: 'asc' },
      select: { userId: true, authTokenExpiresAt: true },
    });
    if (pending) {
      const preference = await db.userPreference.findUnique({
        where: { userId: pending.userId },
        select: { language: true },
      });
      const locale = resolveUiLocale(preference?.language);
      const isValid = Boolean(pending.authTokenExpiresAt && pending.authTokenExpiresAt > new Date());
      const { count } = await db.telegramConnection.updateMany({
        where: { userId: pending.userId, authToken: message.code },
        data: {
          authToken: '',
          authTokenExpiresAt: null,
          ...(isValid ? { telegramId: encryptSecret(message.chatId, options.cipherKey) } : {}),
        },
      });
      if (count)
        text = isValid
          ? systemMessage('Telegram connected.', {}, undefined, locale)
          : systemMessage('This connection code has expired. Generate a new one on the site.', {}, undefined, locale);
    }
  }
  try {
    const response = await (options.fetchProvider ?? fetch)(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      body: JSON.stringify({ chat_id: message.chatId, text }),
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    await response.body?.cancel();
  } catch {}
}

export function registerTelegram(app: FastifyInstance, db: PrismaClient, options: TelegramOptions) {
  async function status(userId: number): Promise<TelegramStatus> {
    const config = await telegramConfig(db, options.cipherKey);
    const connection = await db.telegramConnection.findUnique({ where: { userId }, select: { telegramId: true } });
    return {
      isConnected: Boolean(connection?.telegramId),
      isConfigured: config.configured,
      isEnabled: config.enabled,
      botUsername: config.configured ? config.username : '',
      ...(await readTelegramDelivery(db, userId, connection?.telegramId ?? '')),
    };
  }
  app.register(async (routes) => {
    await routes.register(formBody);
    routes.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
    });
    routes.post(
      '/v1/telegram/webHook',
      { bodyLimit: 64 * 1024, config: { bodyAccess: 'public' } },
      async (request, reply) => {
        const config = await telegramConfig(db, options.cipherKey);
        if (!config.token) return done();
        const supplied = request.headers['x-telegram-bot-api-secret-token'];
        const expected = telegramWebhookSecret(options.secretKey, config.token);
        if (
          typeof supplied !== 'string' ||
          !/^[a-f0-9]{64}$/.test(supplied) ||
          !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
        ) {
          return reply.code(403).send('Forbidden');
        }
        const message = extractMessage(formInput(request));
        if (message) await handleBotLink(db, options, config.token, message);
        return done();
      },
    );

    routes.get('/v1/setting/integration-telegram', async (request) => {
      const user = await options.currentUser(request);
      if (!user) return failure('NL');
      return done(await status(user.id));
    });

    routes.post('/v1/telegram/test', async (request, reply) => {
      const user = await options.currentUser(request);
      if (!user) return failure('NL');
      if (!options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
      const config = await telegramConfig(db, options.cipherKey);
      if (!config.configured) return failure('NT', systemMessage('The Telegram bot has not been configured.'));
      const connection = await db.telegramConnection.findUnique({
        where: { userId: user.id },
        select: { telegramId: true },
      });
      const chat = connection?.telegramId && decryptSecret(connection.telegramId, options.cipherKey);
      if (!connection?.telegramId || !chat || !/^-?\d+$/.test(chat))
        return failure('NT', systemMessage('Connect your Telegram account before sending a test.'));
      const attempt = await beginTelegramDelivery(db, user.id, connection.telegramId, 'test');
      if (!attempt) {
        const current = await status(user.id);
        const seconds = Math.max(1, Math.ceil((Date.parse(current.nextTestAt ?? '') - Date.now()) / 1000) || 60);
        return reply
          .header('Retry-After', seconds)
          .code(429)
          .send(failure('RL', systemMessage('Wait before sending another Telegram test.')));
      }
      const preference = await db.userPreference.findUnique({ where: { userId: user.id }, select: { language: true } });
      const text = systemMessage(
        'This is a BLEX Telegram connection test.\n\n{siteUrl}',
        { siteUrl: options.siteUrl.origin },
        undefined,
        resolveUiLocale(preference?.language),
      );
      const result = await sendTelegramMessage(config.token, chat, text, options.fetchProvider ?? fetch);
      await db.$transaction((tx) => finishTelegramDelivery(tx, attempt, result));
      return done(await status(user.id));
    });

    for (const action of ['makeToken', 'unsync'] as const) {
      routes.post(`/v1/telegram/${action}`, async (request, reply) => {
        const user = await options.currentUser(request);
        if (!user) return failure('NL');
        if (!options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
        if (action === 'unsync') {
          const { count } = await db.telegramConnection.deleteMany({
            where: { userId: user.id, telegramId: { not: '' } },
          });
          return count ? done() : failure('AU', systemMessage('Telegram is already disconnected.'));
        }
        const config = await telegramConfig(db, options.cipherKey);
        return config.configured
          ? done(await issueConnection(db, user.id, config.username))
          : failure('NT', systemMessage('The Telegram bot has not been configured.'));
      });
    }
  });
}
