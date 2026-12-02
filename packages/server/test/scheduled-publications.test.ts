import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { buildApp } from '../src/app.js';
import { processScheduledPublications, syncPostPublication } from '../src/features/notifications/model.js';
import {
  createMigratedDatabase,
  insertRow,
  seedEditor,
  seedPost,
  signIn,
  testCipherKey,
  testSecretKey,
  testSiteUrl,
} from './fixtures/migrated-database.js';

type Fixture = Awaited<ReturnType<typeof createMigratedDatabase>>;

function addSubscribers(fixture: Fixture, authorId: number, firstId: number, count: number) {
  fixture.db.exec(`
    WITH RECURSIVE ids(id) AS (SELECT ${firstId} UNION ALL SELECT id + 1 FROM ids WHERE id < ${firstId + count - 1})
    INSERT INTO "User" (id, username, email, passwordHash, joinedAt, isActive)
    SELECT id, 'reader' || id, '', 'pbkdf2_sha256$fixture$reader', 1577836800000, 1 FROM ids;
    WITH RECURSIVE ids(id) AS (SELECT ${firstId} UNION ALL SELECT id + 1 FROM ids WHERE id < ${firstId + count - 1})
    INSERT INTO "AuthorSubscription" (subscriberId, authorId, createdAt) SELECT id, ${authorId}, 1577836800000 FROM ids;
  `);
}

function schedule(fixture: Fixture, postId: number, authorId: number, slug: string, publishAt = Date.now() - 1000) {
  seedPost(fixture.db, postId, authorId, slug, { publishedAt: publishAt, updatedAt: publishAt });
  insertRow(fixture.db, 'ScheduledPublication', { postId, publishAt });
}

const count = (fixture: Fixture, table: string) =>
  (fixture.db.prepare(`SELECT COUNT(*) AS total FROM "${table}"`).get() as { total: number }).total;

async function expectSubscribersNotified(db: PrismaClient, firstId: number, subscriberCount: number) {
  const notifications = await db.notification.findMany({
    where: { messageKey: 'post.published' },
    orderBy: { userId: 'asc' },
    select: { userId: true },
  });
  assert.deepEqual(
    notifications.map(({ userId }) => userId),
    Array.from({ length: subscriberCount }, (_, index) => firstId + index),
  );
}

test('publishing immediately returns before the worker notifies subscribers and queues webhooks', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  addSubscribers(fixture, 1, 100, 2_100);
  insertRow(fixture.db, 'WebhookChannel', {
    id: 1,
    scope: 'global',
    isActive: 1,
    name: 'all',
    url: 'https://hooks.example/a',
  });
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  try {
    const published = await app.inject({
      method: 'POST',
      url: '/v1/posts',
      headers: signIn(fixture.db, 1),
      payload: { title: 'Immediate post', contentHtml: '<p>New post</p>' },
    });
    assert.equal(published.statusCode, 200, published.body);
    assert.equal(published.json().body?.url, 'immediate-post', published.body);
    assert.equal(count(fixture, 'Notification'), 0);
    assert.equal(count(fixture, 'WebhookDelivery'), 0);
    assert.equal(count(fixture, 'ScheduledPublication'), 1);

    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 2_000);
    assert.equal(count(fixture, 'WebhookDelivery'), 0);

    await processScheduledPublications(db);
    await processScheduledPublications(db);
    await expectSubscribersNotified(db, 100, 2_100);
    assert.equal(count(fixture, 'ScheduledPublication'), 0);
    assert.equal(count(fixture, 'WebhookDelivery'), 1);
  } finally {
    await app.close();
    await db.$disconnect();
    await fixture.cleanup();
  }
});

test('a large scheduled post notifies in steps without duplicates', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  addSubscribers(fixture, 1, 100, 2_100);
  schedule(fixture, 10, 1, 'large-post');
  insertRow(fixture.db, 'WebhookChannel', {
    id: 1,
    scope: 'global',
    isActive: 1,
    name: 'all',
    url: 'https://hooks.example/a',
  });
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  try {
    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 2_000);
    assert.equal(count(fixture, 'ScheduledPublication'), 1);
    assert.equal(count(fixture, 'WebhookDelivery'), 0);

    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 2_100);
    assert.equal(count(fixture, 'ScheduledPublication'), 0);
    assert.equal(count(fixture, 'WebhookDelivery'), 1);
  } finally {
    await db.$disconnect();
    await fixture.cleanup();
  }
});

test('a restart resumes a scheduled post without notifying anyone twice', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  addSubscribers(fixture, 1, 100, 2_100);
  schedule(fixture, 10, 1, 'large-post');
  const first = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  const restarted = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  try {
    await processScheduledPublications(first);
    assert.equal(count(fixture, 'Notification'), 2_000);
    await first.post.update({ where: { id: 10 }, data: { title: 'Edited title' } });
    await first.$disconnect();
    await processScheduledPublications(restarted);
    await processScheduledPublications(restarted);
    await expectSubscribersNotified(restarted, 100, 2_100);
    assert.equal(count(fixture, 'ScheduledPublication'), 0);
  } finally {
    await first.$disconnect();
    await restarted.$disconnect();
    await fixture.cleanup();
  }
});

test('syncing an edited post keeps the remaining announcement pending', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  addSubscribers(fixture, 1, 100, 2_100);
  schedule(fixture, 10, 1, 'edited-post');
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  try {
    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 2_000);
    await db.$transaction(async (tx) => {
      await tx.post.update({ where: { id: 10 }, data: { title: 'Edited title' } });
      await syncPostPublication(tx, 10);
    });
    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 2_100);
    await expectSubscribersNotified(db, 100, 2_100);
    assert.equal(count(fixture, 'ScheduledPublication'), 0);
  } finally {
    await db.$disconnect();
    await fixture.cleanup();
  }
});

test('hiding a partially announced post pauses notifications until it is visible again', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  addSubscribers(fixture, 1, 100, 2_100);
  schedule(fixture, 10, 1, 'hidden-post');
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  try {
    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 2_000);
    const setHidden = (isHidden: boolean) =>
      db.$transaction(async (tx) => {
        await tx.post.update({ where: { id: 10 }, data: { isHidden } });
        await syncPostPublication(tx, 10);
      });

    await setHidden(true);
    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 2_000);
    assert.equal(count(fixture, 'ScheduledPublication'), 1);
    await setHidden(false);
    await processScheduledPublications(db);
    await expectSubscribersNotified(db, 100, 2_100);
    assert.equal(count(fixture, 'ScheduledPublication'), 0);
  } finally {
    await db.$disconnect();
    await fixture.cleanup();
  }
});

test('older hidden posts do not delay a visible post announcement', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  addSubscribers(fixture, 1, 100, 1);
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  try {
    const now = Date.now();
    for (let id = 1; id <= 21; id += 1) {
      schedule(fixture, id, 1, `hidden-${id}`, now - 2_000);
    }
    await db.post.updateMany({ data: { isHidden: true } });
    schedule(fixture, 22, 1, 'visible', now - 1_000);

    await processScheduledPublications(db);
    const notices = await db.notification.findMany({ select: { url: true, userId: true } });
    assert.deepEqual(notices, [{ url: '/@writer/visible', userId: 100 }]);
    assert.equal(count(fixture, 'ScheduledPublication'), 21);
  } finally {
    await db.$disconnect();
    await fixture.cleanup();
  }
});

test('a post reusing a deleted post URL still notifies its subscribers exactly once', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  addSubscribers(fixture, 1, 100, 2);
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  try {
    schedule(fixture, 10, 1, 'reused');
    await processScheduledPublications(db);
    await expectSubscribersNotified(db, 100, 2);
    await db.post.delete({ where: { id: 10 } });
    schedule(fixture, 11, 1, 'reused');

    const messageParams = { actor: 'writer', post_title: 'Before the edit' };
    const url = '/@writer/reused';
    const key = createHash('sha256')
      .update(`reader100${url}post.published:${JSON.stringify(messageParams)}post-published:11`)
      .digest('base64');
    await db.notification.create({ data: { userId: 100, url, key, messageKey: 'post.published', messageParams } });
    await db.$transaction(async (tx) => {
      await tx.usernameChange.create({ data: { userId: 100, username: 'reader100' } });
      await tx.user.update({ where: { id: 100 }, data: { username: 'renamed100' } });
    });

    await processScheduledPublications(db);
    const notices = await db.notification.findMany({ orderBy: { id: 'asc' }, select: { userId: true } });
    assert.deepEqual(
      notices.map(({ userId }) => userId),
      [100, 101, 100, 101],
    );
    assert.equal(count(fixture, 'ScheduledPublication'), 0);
  } finally {
    await db.$disconnect();
    await fixture.cleanup();
  }
});

test('one failing scheduled post does not stop the next one', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'other');
  addSubscribers(fixture, 1, 100, 1);
  addSubscribers(fixture, 2, 200, 1);
  schedule(fixture, 10, 1, 'failing-post');
  schedule(fixture, 11, 2, 'working-post');
  fixture.db.exec(`CREATE TRIGGER reject_one BEFORE INSERT ON "Notification" WHEN NEW.userId = 100
    BEGIN SELECT RAISE(ABORT, 'rejected'); END;`);
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  const logged = console.error;
  console.error = () => undefined;
  try {
    await processScheduledPublications(db);
    assert.equal(count(fixture, 'Notification'), 1);
    const left = fixture.db.prepare('SELECT postId FROM "ScheduledPublication"').all() as Array<{ postId: number }>;
    assert.deepEqual(
      left.map(({ postId }) => postId),
      [10],
    );
  } finally {
    console.error = logged;
    await db.$disconnect();
    await fixture.cleanup();
  }
});
