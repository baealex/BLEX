import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { FastifyReply } from 'fastify';
import { authCookieOptions } from '../../platform/cookies.js';
import { createToken } from './session.js';

class LoginLimitReached extends Error {}

export const loginDeviceCookie = 'blex_login_device';
const deviceLifetime = 180 * 24 * 60 * 60;

function normalizeLoginName(username: string) {
  return username.normalize('NFKC').toLowerCase();
}

function signDevice(secretKey: string, payload: string) {
  const key = createHmac('sha256', secretKey).update('blex.login-device').digest();
  return createHmac('sha256', key).update(payload).digest('base64url');
}

function readDevice(
  cookie: string | undefined,
  secretKey: string,
  account: string,
  now: number,
): { userId: number; deviceId: string } | undefined {
  if (!cookie) return;
  const match = /^([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]{43})$/.exec(cookie);
  if (!match) return;
  const [, payload, signature] = match;
  if (!timingSafeEqual(Buffer.from(signDevice(secretKey, payload)), Buffer.from(signature))) return;
  try {
    const data: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Array.isArray(data)) return;
    const [username, issuedAt, userId, deviceId] = data;
    if (
      username === account &&
      Number.isSafeInteger(issuedAt) &&
      issuedAt <= now &&
      now - issuedAt < deviceLifetime &&
      Number.isSafeInteger(userId) &&
      typeof deviceId === 'string' &&
      /^[a-zA-Z0-9_-]{43}$/.test(deviceId)
    )
      return { userId, deviceId };
  } catch {
    return;
  }
}

export function setLoginDeviceCookie(
  reply: FastifyReply,
  siteUrl: URL,
  secretKey: string,
  user: { id: number; username: string },
  cookie: string | undefined,
) {
  const account = normalizeLoginName(user.username);
  const issuedAt = Math.floor(Date.now() / 1_000);
  const device = readDevice(cookie, secretKey, account, issuedAt);
  const deviceId = device?.userId === user.id ? device.deviceId : createToken();
  const payload = Buffer.from(JSON.stringify([account, issuedAt, user.id, deviceId])).toString('base64url');
  const signature = signDevice(secretKey, payload);
  reply.setCookie(loginDeviceCookie, `${payload}.${signature}`, {
    ...authCookieOptions(siteUrl),
    httpOnly: true,
    maxAge: deviceLifetime,
  });
}

export async function reserveLoginAttempt(
  db: PrismaClient,
  secretKey: string,
  ip: string,
  username: string,
  cookie?: string,
) {
  const now = Date.now();
  const window = Math.floor(now / 300_000);
  const key = createHash('sha256').update('blex.login-attempt').update(secretKey).digest();
  const account = normalizeLoginName(username);
  const device = readDevice(cookie, secretKey, account, Math.floor(now / 1_000));
  const deviceAccount =
    device &&
    (await db.user.findUnique({
      where: { id: device.userId, username, isActive: true },
      select: { id: true },
    }));
  const bucket = device && deviceAccount ? `device:${account}:${device.deviceId}` : `account:${account}`;
  const limits = [
    { hash: createHmac('sha256', key).update(`${window}:ip:${ip}`).digest('hex'), limit: 5 },
    {
      hash: createHmac('sha256', key).update(`${window}:${bucket}`).digest('hex'),
      limit: 10,
    },
  ];
  try {
    await db.$transaction(async (transaction) => {
      await transaction.loginAttempt.deleteMany({ where: { window: { lt: BigInt(window - 1) } } });
      for (const { hash, limit } of limits) {
        const { count } = await transaction.loginAttempt.updateMany({
          where: { key: hash, count: { lt: limit } },
          data: { count: { increment: 1 } },
        });
        if (count) continue;
        if (await transaction.loginAttempt.findUnique({ where: { key: hash }, select: { key: true } }))
          throw new LoginLimitReached();
        await transaction.loginAttempt.create({
          data: { key: hash, window: BigInt(window), count: 1 },
          select: { key: true },
        });
      }
    });
  } catch (error) {
    if (error instanceof LoginLimitReached) return null;
    throw error;
  }

  return async () => {
    await db.loginAttempt.updateMany({
      where: { key: { in: [limits[0].hash, limits[1].hash] }, count: { gt: 0 } },
      data: { count: { decrement: 1 } },
    });
  };
}
