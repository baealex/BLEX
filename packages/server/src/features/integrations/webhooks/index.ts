import { systemMessage } from '../../../platform/messages.js';
import formBody from '@fastify/formbody';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { formInput } from '../../../platform/csrf.js';
import { isoUtcMillis } from '../../../platform/date-format.js';
import { parseWebhookUrl, sendWebhook, type SendWebhook } from './transport.js';
import { done, failure } from '../../../platform/response.js';
import { recordModeration } from '../../site-admin/shared.js';

interface ChannelOptions {
  currentUser: (request: FastifyRequest) => Promise<{
    id: number;
    username: string;
    hasEditorRole: boolean;
    isStaff: boolean;
    notifyCount?: number;
  } | null>;
  validateCsrf: (request: FastifyRequest) => boolean;
  siteUrl: URL;
  send?: SendWebhook;
}

type Scope = 'user' | 'global';

const MAX_USER_CHANNELS = 20;

async function channels(db: PrismaClient, scope: Scope, owner: number | null) {
  const rows = await db.webhookChannel.findMany({
    where: { scope, ownerId: owner },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      name: true,
      url: true,
      isActive: true,
      failureCount: true,
      createdAt: true,
      lastSuccessAt: true,
    },
  });
  return rows.map(({ url, createdAt, lastSuccessAt, ...channel }) => ({
    ...channel,
    webhookUrl: url,
    createdDate: isoUtcMillis(createdAt.toISOString()),
    lastSuccessAt: lastSuccessAt?.toISOString() ?? null,
  }));
}

async function saveChannel(db: PrismaClient, scope: Scope, userId: number, url: string, name: string) {
  const owner = scope === 'user' ? userId : null;
  return db.$transaction(async (tx) => {
    const existing = await tx.webhookChannel.findFirst({
      where: { scope, ownerId: owner, url },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    if (existing) {
      const updated = await tx.webhookChannel.update({
        where: { id: existing.id },
        data: { ...(name ? { name } : {}), isActive: true, failureCount: 0 },
        select: { id: true, name: true },
      });
      if (scope === 'global')
        await recordModeration(
          tx,
          userId,
          'webhooksubscription',
          updated.id,
          updated.name,
          2,
          'Updated a global webhook channel',
        );
      return existing.id;
    }
    if (
      scope === 'user' &&
      (await tx.webhookChannel.count({ where: { scope, ownerId: owner } })) >= MAX_USER_CHANNELS
    ) {
      return null;
    }
    const created = await tx.webhookChannel.create({
      data: { name, url, ownerId: owner, scope, createdAt: new Date() },
      select: { id: true },
    });
    if (scope === 'global')
      await recordModeration(
        tx,
        userId,
        'webhooksubscription',
        created.id,
        name,
        1,
        'Created a global webhook channel',
      );
    return created.id;
  });
}

async function deleteChannel(db: PrismaClient, scope: Scope, userId: number, id: number): Promise<boolean> {
  const where = { id, scope, ownerId: scope === 'user' ? userId : null };
  return db.$transaction(async (tx) => {
    const channel = await tx.webhookChannel.findUnique({ where, select: { name: true } });
    if (!channel) return false;
    await tx.webhookChannel.delete({ where });
    if (scope === 'global')
      await recordModeration(
        tx,
        userId,
        'webhooksubscription',
        id,
        channel.name,
        3,
        'Deleted a global webhook channel',
      );
    return true;
  });
}

export function registerWebhooks(app: FastifyInstance, db: PrismaClient, options: ChannelOptions) {
  const send = options.send ?? sendWebhook;
  let testRequests = 0;
  async function test(url: URL) {
    if (testRequests >= 2) return false;
    testRequests += 1;
    try {
      return (
        (await send(url, systemMessage('This is a BLEX webhook connection test.'), options.siteUrl.origin)) === 'sent'
      );
    } finally {
      testRequests -= 1;
    }
  }

  app.register(async (routes) => {
    await routes.register(formBody);
    routes.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
    });
    for (const scope of ['user', 'global'] as const) {
      const global = scope === 'global';
      const apiPath = `/v1/webhook/${global ? 'global-' : ''}channels`;
      type Params = { Params: { id?: string } };
      const handler = async (request: FastifyRequest<Params>, reply: FastifyReply) => {
        const user = await options.currentUser(request);
        if (!user) return failure('NL');
        if (!(global ? user.isStaff : user.hasEditorRole))
          return failure('RJ', global ? 'Administrator access is required.' : 'Author access is required.');
        const owner = global ? null : user.id;
        if (request.method === 'GET') return done({ channels: await channels(db, scope, owner) });
        if (!options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
        const body = formInput(request);
        if (request.method === 'DELETE' || body.action === 'delete') {
          const raw = request.params?.id ?? body.channelId;
          const id = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : 0;
          if (!Number.isSafeInteger(id) || id < 1) return failure('NF');
          if (!(await deleteChannel(db, scope, user.id, id))) return failure('NF');
          return done({ success: true });
        }
        const url = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : '';
        if (!parseWebhookUrl(url)) return failure(url ? 'VA' : 'RE', systemMessage('Check the webhook URL.'));
        const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
        const channelId = await saveChannel(db, scope, user.id, url, name);
        if (channelId === null)
          return failure(
            'VA',
            systemMessage('You can register up to {value0} webhook channels.', { value0: MAX_USER_CHANNELS }),
          );
        return done({ success: true, channelId });
      };
      routes.route<Params>({ method: ['GET', 'POST'], url: apiPath, handler });
      routes.route<Params>({ method: 'DELETE', url: `${apiPath}/:id`, handler });
    }
    routes.post('/v1/webhook/test', async (request, reply) => {
      const user = await options.currentUser(request);
      if (!user) return failure('NL');
      if (!user.hasEditorRole && !user.isStaff) return failure('RJ');
      if (!options.validateCsrf(request)) return reply.code(403).send(failure('RJ'));
      const url = parseWebhookUrl(formInput(request).webhookUrl);
      if (!url) return failure('VA', systemMessage('Check the webhook URL.'));
      return done({ success: await test(url) });
    });
  });
}
