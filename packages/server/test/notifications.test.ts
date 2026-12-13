import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import cookie from '@fastify/cookie';
import Fastify from 'fastify';
import { decryptSecret, encryptSecret } from '../src/features/auth/encrypted-secret.js';
import { deleteAccountRows } from '../src/features/auth/services/deletions.js';
import { registerTelegram, telegramWebhookSecret } from '../src/features/integrations/telegram.js';
import { deliverPostWebhook, queuePostWebhooks } from '../src/features/integrations/webhooks/delivery.js';
import { registerWebhooks } from '../src/features/integrations/webhooks/index.js';
import { softDeleteComment } from '../src/features/engagement/services/deletions.js';
import { deliverTelegramNotification, runNotificationTick } from '../src/features/notifications/delivery.js';
import { registerNotifications } from '../src/features/notifications/index.js';
import {
  createNotification,
  createNewSubscriberNotification,
  notificationText,
  type NotificationKey,
  processScheduledPublications,
  syncPostPublication,
} from '../src/features/notifications/model.js';
import { telegramNotificationText } from '../src/features/notifications/telegram-message.js';
import { buildApp } from '../src/app.js';
import { createMigratedDatabase, openPrisma, temporaryDirectory } from './support/database.js';
import {
  insertRow,
  seedPost,
  signIn,
  testCipherKey,
  testSecretKey,
  testSiteUrl,
} from './fixtures/migrated-database.js';

test('delivers scheduled publication once, retains queued retries, and respects a removed subscription', async () => {
  const { path: directory, cleanup: removeDirectory } = await temporaryDirectory('notifications');
  const dbPath = join(directory, 'test.sqlite3');
  const cipher = '0123456789abcdef0123456789abcdef';
  const raw = new DatabaseSync(dbPath);
  const migrations = new URL('../../prisma/migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).filter((name) => /^\d/.test(name)).sort()) {
    raw.exec(await readFile(new URL(`${name}/migration.sql`, migrations), 'utf8'));
  }
  raw.exec(`
    INSERT INTO "User" ("id", "username", "passwordHash", "email", "name", "joinedAt", "isActive", "isStaff", "isSuperuser") VALUES
    (1, 'editor', '!synthetic', '', 'Editor', 946684800000, 1, 0, 0),
    (2, 'reader', '!synthetic', '', 'Reader', 946684800000, 1, 0, 0),
    (3, 'oldreader', '!synthetic', '', 'Old reader', 946684800000, 1, 0, 0);
    INSERT INTO "Profile" ("userId", "bio", "cover", "avatar", "homepage", "aboutMarkdown", "aboutHtml", "role") VALUES
    (1, '', '', '', '', '', '', 'EDITOR');
    INSERT INTO "Post" (id, title, slug, readTime, createdAt, updatedAt, authorId, publishedAt)
    VALUES (1, 'Scheduled post', 'scheduled', 1, 946684800000, 946684800000, 1, ${Date.UTC(2099, 0, 1)});
    INSERT INTO AuthorSubscription (createdAt, authorId, subscriberId)
    VALUES (946684800000, 1, 2), (946684800000, 1, 3);
  `);
  raw
    .prepare(`INSERT INTO IntegrationSetting (id, telegramEnabled, telegramBotUsername, telegramBotToken, updatedAt)
    VALUES (1, 1, 'synthetic-only', ?, 946684800000)`)
    .run(encryptSecret('123:dummy-private-listener', cipher));
  raw
    .prepare(`INSERT INTO TelegramConnection (telegramId, createdAt, userId)
    VALUES (?, 946684800000, 2)`)
    .run(encryptSecret('456', cipher));
  raw.close();
  const db = openPrisma(dbPath, { pooled: true });
  try {
    await db.$transaction((tx) => syncPostPublication(tx, 1));
    await processScheduledPublications(db);
    assert.equal(await db.notification.count(), 0);
    await db.authorSubscription.deleteMany({ where: { subscriberId: 3 } });
    await db.$transaction(async (tx) => {
      await tx.post.update({ where: { id: 1 }, data: { publishedAt: new Date(Date.UTC(2000, 0, 2)) } });
      await tx.scheduledPublication.update({
        where: { postId: 1 },
        data: { publishAt: new Date(Date.UTC(2000, 0, 2)) },
      });
    });
    await processScheduledPublications(db);
    await db.$executeRaw`UPDATE "Post" SET title = 'Title change' WHERE id = 1`;
    await db.$transaction((tx) => syncPostPublication(tx, 1));
    const notices = await db.notification.findMany({ select: { url: true, userId: true, messageKey: true } });
    assert.deepEqual(notices, [{ url: '/@editor/scheduled', userId: 2, messageKey: 'post.published' }]);
    const fakeSignal = new AbortController().signal;
    const site = new URL('https://site.example');
    const busy: typeof fetch = async () => new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
    assert.equal(await deliverTelegramNotification(db, site, cipher, busy, fakeSignal), true);
    assert.equal(await deliverTelegramNotification(db, site, cipher, busy, fakeSignal), false);
    await db.notificationDelivery.updateMany({ data: { availableAt: new Date(0) } });
    const sent: typeof fetch = async (url, init) => {
      assert.equal(url, 'https://api.telegram.org/bot123:dummy-private-listener/sendMessage');
      const message = JSON.parse(String(init?.body));
      assert.equal(message.chat_id, '456');
      assert.match(message.text, /site\.example\/@editor\/scheduled/);
      assert.match(message.text, /Scheduled post/);
      return Response.json({ ok: true });
    };
    assert.equal(await deliverTelegramNotification(db, site, cipher, sent, fakeSignal), true);
    assert.equal(await deliverTelegramNotification(db, site, cipher, sent, fakeSignal), false);

    const pages = Fastify();
    await pages.register(cookie);
    const reader = {
      id: 2,
      username: 'reader',
      hasEditorRole: false,
      isStaff: false,
      hasConnectedTelegram: true,
      notifyCount: 1,
    };
    registerNotifications(pages, db, {
      currentUser: async () => reader,
      validateCsrf: () => true,
      siteUrl: site,
    });
    await pages.ready();
    try {
      const inbox = await pages.inject('/v1/setting/notify');
      assert.equal(inbox.statusCode, 200, inbox.body);
      assert.equal(inbox.headers['cache-control'], 'private, no-store');
      assert.equal(inbox.json().body.isTelegramSync, true);
      assert.match(inbox.body, /@editor님이 새 글을 발행했습니다/);
      assert.match(inbox.body, /Scheduled post/);
    } finally {
      await pages.close();
    }
  } finally {
    await db.$disconnect();
    await removeDirectory();
  }
});

const cipherKey = '0123456789abcdef0123456789abcdef';
const botToken = '123:dummy-private-listener';
const neverAborted = new AbortController().signal;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function deliveryFixture() {
  const fixture = await createMigratedDatabase();
  insertRow(fixture.db, 'User', { id: 7, username: 'writer', name: 'Writer', passwordHash: 'x', isActive: 1 });
  insertRow(fixture.db, 'User', { id: 70, username: 'other', name: 'Other', passwordHash: 'x', isActive: 1 });
  insertRow(fixture.db, 'Profile', { userId: 7, role: 'EDITOR' });
  insertRow(fixture.db, 'Profile', { userId: 70, role: 'EDITOR' });
  fixture.db
    .prepare(`INSERT INTO IntegrationSetting (id, telegramEnabled, telegramBotUsername, telegramBotToken, updatedAt)
    VALUES (1, 1, 'synthetic_bot', ?, 946684800000)`)
    .run(encryptSecret(botToken, cipherKey));
  const db = openPrisma(fixture.path);
  return {
    fixture,
    db,
    async close() {
      await db.$disconnect();
      await fixture.cleanup();
    },
  };
}

function mockWebhookRequests(context: TestContext, respond: (body: string) => number | Error) {
  const mocked = context.mock.method(
    https,
    'request',
    (_options: object, onResponse: (response: { statusCode: number; destroy(): void }) => void) => {
      const request = new EventEmitter();
      return Object.assign(request, {
        end(body: string) {
          const response = respond(body);
          if (typeof response === 'number') onResponse({ statusCode: response, destroy: () => undefined });
          else request.emit('error', response);
        },
      });
    },
  );
  syncBuiltinESMExports();
  context.after(() => {
    mocked.mock.restore();
    syncBuiltinESMExports();
  });
}

function seedDueWebhook(fixture: Awaited<ReturnType<typeof createMigratedDatabase>>, postId: number, channelId = 1) {
  seedPost(fixture.db, postId, 7, `post-${postId}`);
  insertRow(fixture.db, 'WebhookDelivery', { postId, channelId, availableAt: 0 });
}

function seedWebhookChannel(fixture: Awaited<ReturnType<typeof createMigratedDatabase>>, id = 1) {
  insertRow(fixture.db, 'WebhookChannel', { id, scope: 'global', url: 'https://8.8.8.8/events' });
}

function seedWorkerQueues(fixture: Awaited<ReturnType<typeof createMigratedDatabase>>, count: number) {
  const { db } = fixture;
  insertRow(db, 'TelegramConnection', { userId: 7, telegramId: encryptSecret('456', cipherKey) });
  seedWebhookChannel(fixture);
  for (let id = 1; id <= count; id += 1) {
    insertRow(db, 'Notification', {
      id,
      userId: 7,
      key: `job-${id}`,
      url: `/notification-${id}`,
      messageParams: '{}',
    });
    insertRow(db, 'NotificationDelivery', { notificationId: id, availableAt: 0 });
    seedDueWebhook(fixture, id);
  }
}

const deliverySite = new URL('https://site.example');

test('lists subscriber notices and formats Telegram messages without an actor or post title', async () => {
  const { db, close } = await deliveryFixture();
  try {
    assert.equal(await db.$transaction((tx) => createNewSubscriberNotification(tx, 7, 3)), true);
    const notice = await db.notification.findFirstOrThrow();
    assert.deepEqual(notice.messageParams, { count: 3 });

    const pages = Fastify();
    await pages.register(cookie);
    registerNotifications(pages, db, {
      currentUser: async () => ({ id: 7, username: 'writer', hasEditorRole: true, hasConnectedTelegram: false }),
      validateCsrf: () => true,
      siteUrl: deliverySite,
    });
    await pages.ready();
    try {
      const inbox = await pages.inject('/v1/setting/notify');
      assert.deepEqual(
        inbox.json().body.notify.map(({ url, content }: { url: string; content: string }) => [url, content]),
        [['/settings/stats', '새 구독자가 생겼어요. 지금 구독자는 3명이에요.']],
      );
    } finally {
      await pages.close();
    }

    const link = 'https://site.example/settings/stats';
    const telegram = (count: number, locale: 'ko' | 'en') =>
      telegramNotificationText({
        key: 'subscriber.new',
        params: { count },
        fallback: '',
        link,
        preview: null,
        locale,
      });
    assert.equal(
      telegram(1, 'ko'),
      '새 구독자가 생겼어요. 지금 구독자는 1명이에요.\n\n바로가기: https://site.example/settings/stats',
    );
    assert.equal(
      telegram(1, 'en'),
      'You have a new subscriber. You now have 1 subscriber.\n\nOpen: https://site.example/settings/stats',
    );
    assert.equal(
      telegram(3, 'en'),
      'You have a new subscriber. You now have 3 subscribers.\n\nOpen: https://site.example/settings/stats',
    );
    assert.equal(
      notificationText('subscriber.new', { count: 1 }, '', 'en'),
      'You have a new subscriber. You now have 1 subscriber.',
    );
  } finally {
    await close();
  }
});

test('one comment notifies each person once, starting with the person it answers', async () => {
  const fixture = await createMigratedDatabase();
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  try {
    for (const [id, username, role] of [
      [1, 'writer', 'EDITOR'],
      [2, 'reader', 'READER'],
      [3, 'third', 'READER'],
    ] as const) {
      insertRow(fixture.db, 'User', { id, username, passwordHash: `pbkdf2_sha256$fixture$${username}`, isActive: 1 });
      insertRow(fixture.db, 'Profile', { userId: id, role });
      insertRow(fixture.db, 'UserPreference', {
        userId: id,
        notifyMention: 1,
        notifyPostComment: role === 'EDITOR' ? 1 : null,
      });
    }
    seedPost(fixture.db, 10, 1, 'post');
    await app.ready();
    const comment = async (userId: number, commentMd: string, parentId?: number) => {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/comments?url=post',
        headers: { ...signIn(fixture.db, userId), 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ commentMd, ...(parentId ? { parentId: String(parentId) } : {}) }).toString(),
      });
      return response.json().body.id as number;
    };
    const received = (commentId: number) =>
      fixture.db
        .prepare(
          `SELECT u.username, n.messageKey FROM "Notification" n JOIN "User" u ON u.id = n.userId
          WHERE json_extract(n.messageParams, '$.comment_id') = ? ORDER BY n.id`,
        )
        .all(commentId)
        .map((row) => [row.username, row.messageKey]);

    const writerComment = await comment(1, 'Update below');
    const readerComment = await comment(2, 'Nice post');
    assert.deepEqual(received(readerComment), [['writer', 'post.commented']]);
    assert.deepEqual(received(await comment(3, '@reader agreed', readerComment)), [
      ['reader', 'comment.replied'],
      ['writer', 'post.commented'],
    ]);
    assert.deepEqual(received(await comment(1, '@third thanks', readerComment)), [
      ['third', 'comment.replied'],
      ['reader', 'comment.replied'],
    ]);
    assert.deepEqual(received(await comment(2, '@writer cool', writerComment)), [['writer', 'comment.replied']]);
    assert.deepEqual(received(await comment(3, '@writer great post')), [['writer', 'post.commented']]);
    fixture.db.exec('UPDATE "UserPreference" SET notifyMention = 0 WHERE userId = 1');
    assert.deepEqual(received(await comment(2, '@writer again', writerComment)), [['writer', 'post.commented']]);
  } finally {
    await app.close();
    await fixture.cleanup();
  }
});

test('a comment notification says who did what on which post, previews the comment, and opens it', async () => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    insertRow(fixture.db, 'TelegramConnection', { userId: 7, telegramId: encryptSecret('456', cipherKey) });
    insertRow(fixture.db, 'TelegramConnection', { userId: 70, telegramId: encryptSecret('789', cipherKey) });
    seedPost(fixture.db, 1, 7, 'light-up', { title: 'Light up' });
    const comment = (id: number, authorId: number, html: string) =>
      insertRow(fixture.db, 'Comment', { id, postId: 1, authorId, html });
    comment(24, 70, '<p>@writer more like this &amp; <strong>soon</strong></p>');
    comment(25, 70, `<p>${'가'.repeat(300)}</p>`);
    comment(26, 70, '<p>withdrawn</p>');
    comment(27, 7, '<p>purged</p>');
    await db.$transaction(async (tx) => {
      const notify = (commentId: number, key: NotificationKey, recipientId = 7, actor = 'other') =>
        createNotification(tx, { recipientId, actor, url: '/@writer/light-up', title: 'Light up', commentId, key });
      await notify(24, 'comment.replied');
      await notify(25, 'post.commented');
      await notify(26, 'comment.mentioned');
      await notify(27, 'comment.replied', 70, 'writer');
    });
    await softDeleteComment(db, 26);
    assert.equal(await db.notificationDelivery.count(), 3);
    fixture.db.exec('DELETE FROM "Comment" WHERE id = 27');
    const sent: string[] = [];
    const send: typeof fetch = async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true });
    };
    while (await deliverTelegramNotification(db, deliverySite, cipherKey, send, neverAborted));
    const link = (id: number) => `https://site.example/@writer/light-up?comment=${id}#comment-${id}`;
    assert.deepEqual(sent, [
      `other님이 회원님의 댓글에 답글을 남겼습니다.\n「Light up」\n\n@\u2060writer more like this & soon\n\n댓글 보기: ${link(24)}`,
      `other님이 회원님의 글에 댓글을 남겼습니다.\n「Light up」\n\n${'가'.repeat(199)}…\n\n댓글 보기: ${link(25)}`,
    ]);
    assert.equal(await db.notificationDelivery.count(), 0);

    const pages = Fastify();
    await pages.register(cookie);
    const writer = {
      id: 7,
      username: 'writer',
      hasEditorRole: true,
      isStaff: false,
      hasConnectedTelegram: true,
      notifyCount: 2,
    };
    registerNotifications(pages, db, {
      currentUser: async () => writer,
      validateCsrf: () => true,
      siteUrl: deliverySite,
    });
    await pages.ready();
    try {
      const inbox = (await pages.inject('/v1/setting/notify')).json().body.notify as Array<{
        url: string;
        content: string;
      }>;
      assert.deepEqual(inbox.map(({ url, content }) => [url, content]).sort(), [
        [link(24).slice(20), '"Light up" 글에 작성한 회원님의 댓글에 @other님이 답글을 남겼습니다.'],
        [link(25).slice(20), '"Light up" 글에 @other님이 댓글을 남겼습니다.'],
      ]);
    } finally {
      await pages.close();
    }
    await db.$transaction((tx) => deleteAccountRows(tx, 70));
    assert.equal(await db.notification.count({ where: { userId: 7 } }), 0);
  } finally {
    await close();
  }
});

test('a worker tick delivers up to forty of each kind and the next tick drains the queues', async (context) => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    seedWorkerQueues(fixture, 45);
    context.mock.method(performance, 'now', () => 0);
    const telegram: string[] = [];
    const webhooks: string[] = [];
    mockWebhookRequests(context, (body) => {
      webhooks.push(JSON.parse(body).url);
      return 200;
    });
    const send: typeof fetch = async (_url, init) => {
      telegram.push(JSON.parse(String(init?.body)).text);
      return new Response(null, { status: 200 });
    };
    const tick = () => runNotificationTick(db, deliverySite, cipherKey, send, neverAborted);

    await tick();
    assert.deepEqual([telegram.length, webhooks.length], [40, 40]);
    await tick();
    await tick();
    assert.deepEqual([telegram.length, webhooks.length], [45, 45]);
    assert.deepEqual([new Set(telegram).size, new Set(webhooks).size], [45, 45]);
  } finally {
    await close();
  }
});

test('slow delivery shares the tick time budget across both queues and leaves the rest due', async (context) => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    seedWorkerQueues(fixture, 6);
    let now = 0;
    let sendTime = 1_000;
    context.mock.method(performance, 'now', () => now);
    const sent: string[] = [];
    mockWebhookRequests(context, (body) => {
      sent.push(JSON.parse(body).url);
      now += sendTime;
      return 200;
    });
    const send: typeof fetch = async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)).text);
      now += sendTime;
      return new Response(null, { status: 200 });
    };
    const tick = () => runNotificationTick(db, deliverySite, cipherKey, send, neverAborted);

    await tick();
    assert.equal(sent.length, 4);
    assert.ok(sent.some((url) => url.includes('/notification-')));
    assert.ok(sent.some((url) => url.includes('/post-')));
    sendTime = 0;
    await tick();
    assert.equal(sent.length, 12);
    assert.equal(new Set(sent).size, 12);
    assert.equal(await db.notificationDelivery.count(), 0);
    assert.equal(await db.webhookDelivery.count({ where: { isDone: false } }), 0);
  } finally {
    await close();
  }
});

test('retries HTTP 503 and records one successful webhook delivery after HTTP 200', async (context) => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    seedWebhookChannel(fixture);
    seedDueWebhook(fixture, 1);
    let calls = 0;
    mockWebhookRequests(context, () => (++calls === 1 ? 503 : 200));
    const tick = () => deliverPostWebhook(db, deliverySite, neverAborted);
    const now = Date.now();
    context.mock.timers.enable({ apis: ['Date'], now });

    assert.equal(await tick(), true);
    const pending = await db.webhookDelivery.findFirstOrThrow();
    assert.equal(pending.isDone, false);
    assert.equal(pending.attempts, 1);
    assert.equal(pending.availableAt.getTime(), now + 15_000);
    assert.equal((await db.webhookChannel.findFirstOrThrow()).failureCount, 0);
    context.mock.timers.setTime(now + 15_000);
    assert.equal(await tick(), true);
    assert.equal(await tick(), false);
    assert.equal(calls, 2);
    const completed = await db.webhookDelivery.findFirstOrThrow();
    assert.deepEqual([completed.isDone, completed.attempts], [true, 2]);
    const channel = await db.webhookChannel.findFirstOrThrow();
    assert.deepEqual([channel.isActive, channel.failureCount], [true, 0]);
    assert.ok(channel.lastSuccessAt);
  } finally {
    await close();
  }
});

test('backs off each retryable webhook failure and counts only the fifth against the channel', async (context) => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    seedWebhookChannel(fixture);
    seedDueWebhook(fixture, 1);
    const responses = [429, new Error('connection failed'), new DOMException('timed out', 'TimeoutError'), 503, 500];
    let calls = 0;
    mockWebhookRequests(context, () => responses[calls++]);
    const tick = () => deliverPostWebhook(db, deliverySite, neverAborted);
    let now = Date.now();
    context.mock.timers.enable({ apis: ['Date'], now });

    for (const delay of [15_000, 30_000, 60_000, 120_000]) {
      assert.equal(await tick(), true);
      assert.equal((await db.webhookChannel.findFirstOrThrow()).failureCount, 0);
      const pending = await db.webhookDelivery.findFirstOrThrow();
      assert.equal(pending.isDone, false);
      now += delay;
      assert.equal(pending.availableAt.getTime(), now);
      context.mock.timers.setTime(now - 1);
      assert.equal(await tick(), false);
      context.mock.timers.setTime(now);
    }
    assert.equal(await tick(), true);
    assert.equal(await tick(), false);
    assert.equal(calls, 5);
    const completed = await db.webhookDelivery.findFirstOrThrow();
    assert.deepEqual([completed.isDone, completed.attempts], [true, 5]);
    const channel = await db.webhookChannel.findFirstOrThrow();
    assert.deepEqual([channel.isActive, channel.failureCount], [true, 1]);
  } finally {
    await close();
  }
});

test('finishes HTTP 404 immediately and skips a webhook when its post becomes hidden before retry', async (context) => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    for (const id of [1, 2]) {
      seedWebhookChannel(fixture, id);
      seedDueWebhook(fixture, id, id);
    }
    let calls = 0;
    mockWebhookRequests(context, () => (++calls === 1 ? 404 : 503));
    const tick = () => deliverPostWebhook(db, deliverySite, neverAborted);
    const now = Date.now();
    context.mock.timers.enable({ apis: ['Date'], now });

    assert.equal(await tick(), true);
    assert.equal(await tick(), true);
    assert.equal((await db.webhookDelivery.findFirstOrThrow({ where: { postId: 1 } })).isDone, true);
    assert.equal((await db.webhookChannel.findUniqueOrThrow({ where: { id: 1 } })).failureCount, 1);
    assert.equal((await db.webhookDelivery.findFirstOrThrow({ where: { postId: 2 } })).isDone, false);
    await db.post.update({ where: { id: 2 }, data: { publishedAt: null } });
    context.mock.timers.setTime(now + 15_000);
    assert.equal(await tick(), true);
    assert.equal(await tick(), false);
    assert.equal(calls, 2);
    const hidden = await db.webhookDelivery.findFirstOrThrow({ where: { postId: 2 } });
    assert.deepEqual([hidden.isDone, hidden.attempts], [true, 1]);
    assert.equal((await db.webhookChannel.findUniqueOrThrow({ where: { id: 2 } })).failureCount, 0);
  } finally {
    await close();
  }
});

test('claims a Telegram job once, backs off, and stops at the attempt limit', async () => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    insertRow(fixture.db, 'TelegramConnection', { userId: 7, telegramId: encryptSecret('456', cipherKey) });
    insertRow(fixture.db, 'Notification', {
      id: 1,
      userId: 7,
      key: 'job',
      url: '/x',
      content: 'Hello',
      messageParams: '{}',
    });
    insertRow(fixture.db, 'NotificationDelivery', { notificationId: 1, availableAt: 0 });
    let calls = 0;
    const failing: typeof fetch = async () => {
      calls += 1;
      return new Response(null, { status: 500 });
    };
    const site = new URL('https://site.example');

    const before = Date.now();
    const raced = await Promise.all(
      Array.from({ length: 6 }, () => deliverTelegramNotification(db, site, cipherKey, failing, neverAborted)),
    );
    assert.equal(calls, 1);
    assert.equal(raced.filter(Boolean).length, 1);
    const queued = await db.notificationDelivery.findUniqueOrThrow({ where: { notificationId: 1 } });
    assert.equal(queued.attempts, 1);
    assert.ok(queued.availableAt.getTime() >= before + 15_000 && queued.availableAt.getTime() <= Date.now() + 15_000);
    const pendingResult = await db.telegramDeliveryState.findUniqueOrThrow({ where: { userId: 7 } });
    assert.equal(pendingResult.status, 'retrying');
    assert.equal(pendingResult.failureKind, 'server');
    assert.equal(pendingResult.retryAt?.getTime(), queued.availableAt.getTime());

    for (let attempt = 2; attempt <= 8; attempt += 1) {
      await db.notificationDelivery.updateMany({ data: { availableAt: new Date(0) } });
      assert.equal(await deliverTelegramNotification(db, site, cipherKey, failing, neverAborted), true);
    }
    assert.equal(calls, 8);
    assert.equal(await db.notificationDelivery.count(), 0);
    const exhausted = await db.telegramDeliveryState.findUniqueOrThrow({ where: { userId: 7 } });
    assert.equal(exhausted.status, 'exhausted');
    assert.equal(exhausted.failureKind, 'server');
    assert.equal(exhausted.lastSuccessAt, null);
    assert.equal(exhausted.retryAt, null);
  } finally {
    await close();
  }
});

test('deduplicates notifications by key and leaves updatedAt alone when read', async () => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    insertRow(fixture.db, 'TelegramConnection', { userId: 7, telegramId: 'cipher' });
    const input = { recipientId: 7, actor: 'other', url: '/@writer/post', title: 'Post', key: 'post.liked' as const };
    const results = await db.$transaction(async (tx) => [
      await createNotification(tx, input),
      await createNotification(tx, input),
    ]);
    assert.deepEqual(results, [true, false]);
    assert.equal(await db.notification.count(), 1);
    assert.equal(await db.notificationDelivery.count(), 1);
    const created = await db.notification.findFirstOrThrow();
    assert.deepEqual(created.messageParams, { actor: 'other', post_title: 'Post' });

    const pages = Fastify();
    await pages.register(cookie);
    registerNotifications(pages, db, {
      currentUser: async () => ({ id: 7, username: 'writer', hasEditorRole: true, hasConnectedTelegram: true }),
      validateCsrf: () => true,
      siteUrl: new URL('https://site.example'),
    });
    await pages.ready();
    try {
      const marked = await pages.inject({ method: 'PUT', url: '/v1/setting/notify', payload: { id: created.id } });
      assert.equal(marked.json().status, 'DONE');
      assert.deepEqual(marked.json().body, { unreadCount: 0 });
    } finally {
      await pages.close();
    }
    const read = await db.notification.findFirstOrThrow();
    assert.equal(read.isRead, true);
    assert.equal(read.updatedAt.getTime(), created.updatedAt.getTime());
  } finally {
    await close();
  }
});

test('marks only the owner notifications through the supplied id and requires CSRF', async () => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    for (const [id, userId] of [
      [11, 7],
      [12, 70],
      [13, 7],
      [14, 7],
    ] as const) {
      insertRow(fixture.db, 'Notification', {
        id,
        userId,
        key: `notification-${id}`,
        url: `/notification-${id}`,
        messageParams: '{}',
      });
    }

    const pages = Fastify();
    await pages.register(cookie);
    registerNotifications(pages, db, {
      currentUser: async () => ({ id: 7, username: 'writer', hasEditorRole: true, hasConnectedTelegram: false }),
      validateCsrf: (request) => request.headers['x-csrftoken'] === 'valid',
      siteUrl: deliverySite,
    });
    await pages.ready();
    try {
      const marked = await pages.inject({
        method: 'PUT',
        url: '/v1/setting/notify/read-all',
        headers: { 'x-csrftoken': 'valid' },
        payload: { id: 13 },
      });
      assert.equal(marked.json().status, 'DONE');
      assert.deepEqual(marked.json().body, { unreadCount: 1 });

      const invalid = await pages.inject({
        method: 'PUT',
        url: '/v1/setting/notify/read-all',
        headers: { 'x-csrftoken': 'valid' },
        payload: { id: '0' },
      });
      assert.equal(invalid.json().errorCode, 'error:NF');

      const missingCsrf = await pages.inject({
        method: 'PUT',
        url: '/v1/setting/notify/read-all',
        payload: { id: 13 },
      });
      assert.equal(missingCsrf.statusCode, 403);
    } finally {
      await pages.close();
    }

    const notices = await db.notification.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, userId: true, isRead: true },
    });
    assert.deepEqual(notices, [
      { id: 11, userId: 7, isRead: true },
      { id: 12, userId: 70, isRead: false },
      { id: 13, userId: 7, isRead: true },
      { id: 14, userId: 7, isRead: false },
    ]);
  } finally {
    await close();
  }
});

test('sends each webhook once to the right owner and stops for a removed or failing channel', async () => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    for (const [id, slug] of [
      [1, 'first'],
      [2, 'second'],
      [3, 'third'],
      [4, 'fourth'],
      [5, 'fifth'],
    ] as const)
      seedPost(fixture.db, id, 7, slug);
    insertRow(fixture.db, 'WebhookChannel', {
      id: 1,
      ownerId: 7,
      scope: 'user',
      url: 'https://hooks.example.com/owner',
      isActive: 1,
    });
    insertRow(fixture.db, 'WebhookChannel', {
      id: 2,
      ownerId: 70,
      scope: 'user',
      url: 'https://hooks.example.com/other',
      isActive: 1,
    });
    insertRow(fixture.db, 'WebhookChannel', {
      id: 3,
      ownerId: null,
      scope: 'global',
      url: 'https://hooks.example.com/all',
      isActive: 1,
    });
    const site = new URL('https://site.example');
    const due = () => db.webhookDelivery.updateMany({ where: { isDone: false }, data: { availableAt: new Date(0) } });

    await db.$transaction((tx) => queuePostWebhooks(tx, 1));
    await db.$transaction((tx) => queuePostWebhooks(tx, 1));
    assert.deepEqual(
      (await db.webhookDelivery.findMany({ orderBy: { channelId: 'asc' } })).map((row) => row.channelId),
      [1, 3],
    );
    await due();
    const sent: string[] = [];
    const accept = async (url: URL) => {
      sent.push(url.pathname);
      return 'sent' as const;
    };
    await Promise.all(Array.from({ length: 6 }, () => deliverPostWebhook(db, site, neverAborted, accept)));
    assert.deepEqual(sent.sort(), ['/all', '/owner']);
    assert.ok((await db.webhookChannel.findUniqueOrThrow({ where: { id: 1 } })).lastSuccessAt);

    await db.$transaction((tx) => queuePostWebhooks(tx, 1));
    await due();
    assert.equal(await deliverPostWebhook(db, site, neverAborted, accept), false);
    assert.equal(sent.length, 2);

    await db.$transaction((tx) => queuePostWebhooks(tx, 2));
    await db.webhookChannel.delete({ where: { id: 3 } });
    assert.deepEqual(
      (await db.webhookDelivery.findMany({ where: { postId: 2 } })).map((row) => row.channelId),
      [1],
    );

    const reject = async () => 'permanent' as const;
    await due();
    assert.equal(await deliverPostWebhook(db, site, neverAborted, reject), true);
    for (const postId of [3, 4]) {
      await db.$transaction((tx) => queuePostWebhooks(tx, postId));
      await due();
      assert.equal(await deliverPostWebhook(db, site, neverAborted, reject), true);
    }
    const failed = await db.webhookChannel.findUniqueOrThrow({ where: { id: 1 } });
    assert.deepEqual([failed.failureCount, failed.isActive], [3, false]);
    await db.$transaction((tx) => queuePostWebhooks(tx, 5));
    assert.equal(await db.webhookDelivery.count({ where: { postId: 5 } }), 0);
  } finally {
    await close();
  }
});

test('stores webhook channels under the account and returns their URL only to the owner', async () => {
  const { db, close } = await deliveryFixture();
  const app = Fastify();
  await app.register(cookie);
  registerWebhooks(app, db, {
    currentUser: async (request) => {
      const id = Number(request.headers['x-user']);
      return { id, username: `user-${id}`, hasEditorRole: true, isStaff: false };
    },
    validateCsrf: () => true,
    siteUrl: new URL('https://site.example'),
    send: async () => 'sent',
  });
  await app.ready();
  try {
    const url = 'https://hooks.example.com/services/bearer-secret';
    const headers = { 'x-user': '7' };
    const created = await app.inject({
      method: 'POST',
      url: '/v1/webhook/channels',
      headers,
      payload: { webhookUrl: url, name: 'Alerts' },
    });
    const { channelId } = created.json().body;
    assert.deepEqual(
      await db.webhookChannel.findUniqueOrThrow({ where: { id: channelId }, select: { ownerId: true, url: true } }),
      { ownerId: 7, url },
    );

    await db.webhookChannel.update({ where: { id: channelId }, data: { isActive: false, failureCount: 3 } });
    const saved = await app.inject({
      method: 'POST',
      url: '/v1/webhook/channels',
      headers,
      payload: { webhookUrl: url },
    });
    assert.equal(saved.json().body.channelId, channelId);

    const listed = await app.inject({ url: '/v1/webhook/channels', headers });
    const [channel] = listed.json().body.channels;
    assert.deepEqual(
      {
        name: channel.name,
        webhookUrl: channel.webhookUrl,
        isActive: channel.isActive,
        failureCount: channel.failureCount,
      },
      { name: 'Alerts', webhookUrl: url, isActive: true, failureCount: 0 },
    );
    assert.match(channel.createdDate, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/);

    const otherAccount = await app.inject({ url: '/v1/webhook/channels', headers: { 'x-user': '70' } });
    assert.doesNotMatch(otherAccount.body, /bearer-secret/);

    const foreign = await app.inject({
      method: 'DELETE',
      url: `/v1/webhook/channels/${channelId}`,
      headers: { 'x-user': '70' },
    });
    assert.equal(foreign.json().errorCode, 'error:NF');
    assert.equal(
      (await app.inject({ method: 'DELETE', url: `/v1/webhook/channels/${channelId}`, headers })).json().body.success,
      true,
    );
  } finally {
    await app.close();
    await close();
  }
});

test('keeps pending, connected, and expired Telegram codes distinct', async () => {
  const { db, close } = await deliveryFixture();
  const replies: string[] = [];
  const secretKey = 'synthetic-secret';
  const app = Fastify();
  await app.register(cookie);
  registerTelegram(app, db, {
    currentUser: async () => ({ id: 7, username: 'writer', hasConnectedTelegram: false }),
    validateCsrf: () => true,
    siteUrl: new URL('https://site.example'),
    cipherKey,
    secretKey,
    fetchProvider: async (_url, init) => {
      replies.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true });
    },
  });
  await app.ready();
  const fromBot = (id: number, text: string) =>
    app.inject({
      method: 'POST',
      url: '/v1/telegram/webHook',
      headers: { 'x-telegram-bot-api-secret-token': telegramWebhookSecret(secretKey, botToken) },
      payload: { message: { from: { id }, text } },
    });
  const connection = () => db.telegramConnection.findUniqueOrThrow({ where: { userId: 7 } });
  try {
    const rejected = await app.inject({
      method: 'POST',
      url: '/v1/telegram/webHook',
      headers: { 'x-telegram-bot-api-secret-token': 'f'.repeat(64) },
      payload: {},
    });
    assert.equal(rejected.statusCode, 403);

    const issued = await app.inject({ method: 'POST', url: '/v1/telegram/makeToken' });
    assert.doesNotMatch(issued.body, /dummy-private-listener/);
    const { token } = issued.json().body;
    const pending = await connection();
    assert.deepEqual([pending.telegramId, pending.authToken], ['', token]);
    assert.ok(pending.authTokenExpiresAt && pending.authTokenExpiresAt > new Date());
    assert.equal((await app.inject({ method: 'POST', url: '/v1/telegram/unsync' })).json().errorCode, 'error:AU');
    assert.equal(await db.telegramConnection.count(), 1);

    await fromBot(555, `/start ${token}`);
    const linked = await connection();
    assert.equal(decryptSecret(linked.telegramId, cipherKey), '555');
    assert.deepEqual([linked.authToken, linked.authTokenExpiresAt], ['', null]);
    assert.equal(replies.at(-1), '텔레그램을 연결했습니다.');

    await fromBot(777, `/start ${token}`);
    assert.equal(decryptSecret((await connection()).telegramId, cipherKey), '555');
    assert.match(replies.at(-1) ?? '', /둘러보세요/);

    const reissued = (await app.inject({ method: 'POST', url: '/v1/telegram/makeToken' })).json().body.token;
    assert.equal(decryptSecret((await connection()).telegramId, cipherKey), '555');
    await db.telegramConnection.update({
      where: { userId: 7 },
      data: { authTokenExpiresAt: new Date(Date.now() - 1_000) },
    });
    await fromBot(999, reissued);
    const expired = await connection();
    assert.equal(decryptSecret(expired.telegramId, cipherKey), '555');
    assert.deepEqual([expired.authToken, expired.authTokenExpiresAt], ['', null]);
    assert.match(replies.at(-1) ?? '', /만료/);

    assert.equal((await app.inject({ method: 'POST', url: '/v1/telegram/unsync' })).json().status, 'DONE');
    assert.equal(await db.telegramConnection.count(), 0);
  } finally {
    await app.close();
    await close();
  }
});

test('Telegram tests enforce ownership, CSRF, cooldown, and localized persisted results', async (context) => {
  const { db, close } = await deliveryFixture();
  const app = Fastify();
  let actor: number | null = 7;
  let csrf = true;
  const messages: Array<{ chat_id: string; text: string }> = [];
  let response = () => Promise.resolve(Response.json({ ok: true }));
  const originalLanguage = process.env.BLEX_DEFAULT_LANGUAGE;
  context.after(() => {
    if (originalLanguage === undefined) delete process.env.BLEX_DEFAULT_LANGUAGE;
    else process.env.BLEX_DEFAULT_LANGUAGE = originalLanguage;
  });
  process.env.BLEX_DEFAULT_LANGUAGE = 'ko';
  await db.telegramConnection.create({ data: { userId: 7, telegramId: encryptSecret('456', cipherKey) } });
  await db.telegramConnection.create({ data: { userId: 70, telegramId: encryptSecret('789', cipherKey) } });
  await db.userPreference.create({ data: { userId: 7, language: 'en' } });
  registerTelegram(app, db, {
    currentUser: async () => (actor ? { id: actor, username: 'writer', hasConnectedTelegram: true } : null),
    validateCsrf: () => csrf,
    siteUrl: deliverySite,
    cipherKey,
    secretKey: 'test-secret',
    fetchProvider: async (_url, init) => {
      messages.push(JSON.parse(String(init?.body)));
      return response();
    },
  });
  const read = async () => (await app.inject('/v1/setting/integration-telegram')).json().body;
  const testRequest = () =>
    app.inject({
      method: 'POST',
      url: '/v1/telegram/test',
      headers: { 'accept-language': 'ko' },
      payload: { userId: 70, chat_id: '789' },
    });
  try {
    assert.equal((await read()).delivery, null);
    assert.equal(messages.length, 0);
    actor = null;
    assert.equal((await testRequest()).json().errorCode, 'error:NL');
    actor = 7;
    csrf = false;
    assert.equal((await testRequest()).statusCode, 403);
    csrf = true;
    assert.equal(messages.length, 0);

    const sent = (await testRequest()).json();
    assert.equal(sent.status, 'DONE');
    assert.equal(sent.body.delivery.status, 'sent');
    assert.equal(sent.body.delivery.kind, 'test');
    assert.equal(messages[0].chat_id, '456');
    assert.equal(messages[0].text, 'This is a BLEX Telegram connection test.\n\nhttps://site.example');
    assert.ok(Date.parse(sent.body.delivery.lastSuccessAt) >= Date.parse(sent.body.delivery.lastAttemptAt));
    assert.ok(Date.parse(sent.body.nextTestAt) > Date.now() + 50_000);
    const limited = await testRequest();
    assert.equal(limited.statusCode, 429);
    assert.ok(Number(limited.headers['retry-after']) > 0);
    assert.equal(messages.length, 1);
    assert.deepEqual((await read()).delivery, sent.body.delivery);
    actor = 70;
    assert.equal((await read()).delivery, null);
    actor = 7;

    await db.telegramDeliveryState.update({ where: { userId: 7 }, data: { nextTestAt: new Date(0) } });
    response = () =>
      Promise.resolve(
        Response.json({
          ok: false,
          error_code: 403,
          description: `Forbidden: bot was blocked ${botToken} chat_id=456`,
        }),
      );
    const blocked = (await testRequest()).json().body;
    assert.equal(blocked.delivery.status, 'failed');
    assert.equal(blocked.delivery.failureKind, 'blocked');
    assert.equal(blocked.delivery.lastSuccessAt, sent.body.delivery.lastSuccessAt);
    assert.deepEqual((await read()).delivery, blocked.delivery);
    const stored = await db.telegramDeliveryState.findUniqueOrThrow({ where: { userId: 7 } });
    assert.doesNotMatch(JSON.stringify(stored), /dummy-private-listener|Forbidden|chat_id/);
    assert.doesNotMatch(JSON.stringify(blocked), /dummy-private-listener|Forbidden|chat_id|connectionKey|attemptId/);

    for (const [makeResponse, failureKind] of [
      [
        () => Promise.resolve(Response.json({ ok: false, error_code: 429, parameters: { retry_after: 120 } })),
        'rate-limit',
      ],
      [() => Promise.resolve(Response.json({ ok: false, error_code: 401, description: botToken })), 'authentication'],
      [
        () => Promise.resolve(Response.json({ ok: false, error_code: 404, description: 'Not Found' })),
        'authentication',
      ],
      [() => Promise.resolve(Response.json({ ok: false, error_code: 403, description: 'Forbidden' })), 'permission'],
      [
        () =>
          Promise.resolve(Response.json({ ok: false, error_code: 400, description: 'Bad Request: chat not found' })),
        'destination',
      ],
      [() => Promise.resolve(Response.json({ ok: false, error_code: 503 })), 'server'],
      [() => Promise.reject(new Error(`Network failed ${botToken}`)), 'network'],
      [() => Promise.resolve(new Response('Invalid acknowledgement', { status: 200 })), 'unknown'],
    ] as const) {
      await db.telegramDeliveryState.update({ where: { userId: 7 }, data: { nextTestAt: new Date(0) } });
      response = makeResponse;
      const before = Date.now();
      const result = (await testRequest()).json().body;
      assert.equal(result.delivery.status, 'failed');
      assert.equal(result.delivery.failureKind, failureKind);
      assert.equal(result.delivery.lastSuccessAt, sent.body.delivery.lastSuccessAt);
      if (failureKind === 'rate-limit') assert.ok(Date.parse(result.nextTestAt) >= before + 120_000);
    }
    await db.telegramDeliveryState.update({ where: { userId: 7 }, data: { nextTestAt: new Date(0) } });
    await db.userPreference.update({ where: { userId: 7 }, data: { language: null } });
    process.env.BLEX_DEFAULT_LANGUAGE = 'en';
    response = () => Promise.resolve(Response.json({ ok: true }));
    await testRequest();
    assert.match(messages.at(-1)?.text ?? '', /^This is a BLEX Telegram connection test/);
    await db.telegramDeliveryState.update({ where: { userId: 7 }, data: { nextTestAt: new Date(0) } });
    await db.userPreference.update({ where: { userId: 7 }, data: { language: 'ko' } });
    await testRequest();
    assert.match(messages.at(-1)?.text ?? '', /^BLEX Telegram 연결 시험 알림입니다/);

    await db.integrationSetting.update({ where: { id: 1 }, data: { telegramEnabled: false } });
    const beforeDisabled = messages.length;
    assert.equal((await testRequest()).json().errorCode, 'error:NT');
    const disabled = await read();
    assert.equal(disabled.isConnected, true);
    assert.equal(disabled.isConfigured, false);
    assert.equal(disabled.isEnabled, false);
    assert.equal(messages.length, beforeDisabled);
  } finally {
    await app.close();
    await close();
  }
});

test('concurrent Telegram tests send once and a new connection does not inherit an old result', async () => {
  const { db, close } = await deliveryFixture();
  const app = Fastify();
  await db.telegramConnection.create({ data: { userId: 7, telegramId: encryptSecret('456', cipherKey) } });
  const entered = deferred();
  const release = deferred();
  let calls = 0;
  registerTelegram(app, db, {
    currentUser: async () => ({ id: 7, username: 'writer', hasConnectedTelegram: true }),
    validateCsrf: () => true,
    siteUrl: deliverySite,
    cipherKey,
    secretKey: 'test-secret',
    fetchProvider: async () => {
      calls += 1;
      entered.resolve();
      await release.promise;
      return Response.json({ ok: true });
    },
  });
  try {
    const first = app.inject({ method: 'POST', url: '/v1/telegram/test' });
    await entered.promise;
    assert.equal((await app.inject({ method: 'POST', url: '/v1/telegram/test' })).statusCode, 429);
    assert.equal((await app.inject('/v1/setting/integration-telegram')).json().body.delivery.status, 'sending');
    assert.equal(calls, 1);
    release.resolve();
    const success = (await first).json().body;
    assert.equal(success.delivery.status, 'sent');
    await db.telegramConnection.update({ where: { userId: 7 }, data: { telegramId: encryptSecret('789', cipherKey) } });
    const reconnected = (await app.inject('/v1/setting/integration-telegram')).json().body;
    assert.equal(reconnected.delivery, null);
    assert.equal(reconnected.nextTestAt, success.nextTestAt);
    assert.equal((await app.inject({ method: 'POST', url: '/v1/telegram/test' })).statusCode, 429);
    assert.equal(calls, 1);
  } finally {
    release.resolve();
    await app.close();
    await close();
  }
});

test('a late Telegram notification result preserves a newer test failure and the last success', async () => {
  const { fixture, db, close } = await deliveryFixture();
  const app = Fastify();
  insertRow(fixture.db, 'TelegramConnection', { userId: 7, telegramId: encryptSecret('456', cipherKey) });
  insertRow(fixture.db, 'Notification', {
    id: 1,
    userId: 7,
    key: 'late-delivery',
    content: 'Original notification',
    messageParams: '{}',
  });
  insertRow(fixture.db, 'NotificationDelivery', { notificationId: 1, availableAt: 0 });
  const entered = deferred();
  const release = deferred();
  registerTelegram(app, db, {
    currentUser: async () => ({ id: 7, username: 'writer', hasConnectedTelegram: true }),
    validateCsrf: () => true,
    siteUrl: deliverySite,
    cipherKey,
    secretKey: 'test-secret',
    fetchProvider: async () =>
      Response.json({ ok: false, error_code: 403, description: 'Forbidden: blocked by the user' }),
  });
  let pending: Promise<boolean> | undefined;
  try {
    pending = deliverTelegramNotification(
      db,
      deliverySite,
      cipherKey,
      async () => {
        entered.resolve();
        await release.promise;
        return Response.json({ ok: true });
      },
      neverAborted,
    );
    await entered.promise;
    const failed = (await app.inject({ method: 'POST', url: '/v1/telegram/test' })).json().body;
    assert.equal(failed.delivery.failureKind, 'blocked');
    release.resolve();
    await pending;
    const latest = (await app.inject('/v1/setting/integration-telegram')).json().body.delivery;
    assert.equal(latest.status, 'failed');
    assert.equal(latest.kind, 'test');
    assert.equal(latest.failureKind, 'blocked');
    assert.ok(latest.lastSuccessAt);
    assert.equal(await db.notificationDelivery.count(), 0);
  } finally {
    release.resolve();
    await pending;
    await app.close();
    await close();
  }
});

test('removes only the deleted account notifications, channels, and Telegram connection', async () => {
  const { fixture, db, close } = await deliveryFixture();
  try {
    seedPost(fixture.db, 1, 70, 'kept');
    for (const [id, userId] of [
      [1, 7],
      [2, 70],
    ] as const) {
      insertRow(fixture.db, 'Notification', { id, userId, key: `key-${id}`, messageParams: '{}' });
      insertRow(fixture.db, 'NotificationDelivery', { notificationId: id, availableAt: 0 });
      insertRow(fixture.db, 'TelegramConnection', { userId, telegramId: 'cipher' });
      insertRow(fixture.db, 'TelegramDeliveryState', { userId, status: 'sent' });
      insertRow(fixture.db, 'WebhookChannel', {
        id,
        ownerId: userId,
        scope: 'user',
        url: `https://hooks.example.com/${id}`,
      });
      insertRow(fixture.db, 'WebhookDelivery', { postId: 1, channelId: id, availableAt: 0 });
    }

    await db.$transaction((tx) => deleteAccountRows(tx, 7));

    assert.deepEqual(
      (await db.notification.findMany()).map((row) => row.userId),
      [70],
    );
    assert.deepEqual(
      (await db.notificationDelivery.findMany()).map((row) => row.notificationId),
      [2],
    );
    assert.deepEqual(
      (await db.telegramConnection.findMany()).map((row) => row.userId),
      [70],
    );
    assert.deepEqual(
      (await db.telegramDeliveryState.findMany()).map((row) => row.userId),
      [70],
    );
    assert.deepEqual(
      (await db.webhookChannel.findMany()).map((row) => row.ownerId),
      [70],
    );
    assert.deepEqual(
      (await db.webhookDelivery.findMany()).map((row) => row.channelId),
      [2],
    );
  } finally {
    await close();
  }
});
