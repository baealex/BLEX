import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import type { ViewTicket } from '@blex/contracts/visits';
import { buildApp } from '../src/app.js';
import { siteDayLabel, storedDay } from '../src/platform/site-day.js';
import { readingMs } from '../src/platform/view-tickets.js';
import { createMigratedDatabase } from './support/database.js';
import {
  insertRow,
  seedEditor,
  seedPost,
  signIn,
  testCipherKey,
  testSecretKey,
  testSiteUrl,
} from './fixtures/migrated-database.js';

type Fixture = Awaited<ReturnType<typeof createMigratedDatabase>>;
type App = Awaited<ReturnType<typeof buildApp>>;

const shareToken = '0123456789abcdef0123456789abcdef';
const sharePath = '/work-logs/share/01234567-89ab-cdef-0123-456789abcdef/';

async function withApp(context: TestContext, fixture: Fixture, run: (app: App, wait: () => void) => Promise<void>) {
  let now = Date.now();
  context.mock.timers.enable({ apis: ['Date'], now });
  const wait = () => {
    now += readingMs;
    context.mock.timers.setTime(now);
  };
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  try {
    await run(app, wait);
  } finally {
    await app.close();
    await fixture.cleanup();
  }
}

function pageData(html: string, id: string): Record<string, unknown> {
  const match = new RegExp(`<script type="application/json" id="${id}">(.*?)</script>`, 's').exec(html);
  assert.ok(match, `the page carries ${id}`);
  return JSON.parse(match[1]) as Record<string, unknown>;
}

async function ticketFor(app: App, url: string, id: string, headers: Record<string, string> = {}) {
  const page = await app.inject({ url, headers });
  assert.equal(page.statusCode, 200);
  return { page, ticket: pageData(page.body, id).viewTicket as ViewTicket | null };
}

function send(app: App, ticket: ViewTicket | null, headers: Record<string, string> = {}) {
  assert.ok(ticket, 'the reader has a ticket to send');
  return app.inject({
    method: 'POST',
    url: '/v1/views',
    payload: ticket.ticket,
    headers: { 'content-type': 'text/plain;charset=UTF-8', origin: testSiteUrl.origin, ...headers },
  });
}

function rows(fixture: Fixture, table: string) {
  return fixture.db
    .prepare(`SELECT source, count FROM "${table}" ORDER BY source`)
    .all()
    .map((row) => ({ ...row }));
}

test('a post counts a reader once they stay, under where they came from, and never its author', async (context) => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'reader');
  seedPost(fixture.db, 10, 1, 'first-post');
  const postPath = '/@writer/first-post';
  const postData = 'blex-post-page-data';
  await withApp(context, fixture, async (app, wait) => {
    const author = signIn(fixture.db, 1);
    const own = await ticketFor(app, postPath, postData, author);
    assert.equal(own.ticket, null, 'the author reading their own post gets no ticket');

    const fromNews = await ticketFor(app, postPath, postData, { referer: 'https://news.example.com/item?id=1' });
    assert.equal(
      fromNews.page.headers['cache-control'],
      'private, no-cache',
      'no shared cache hands one ticket around',
    );
    assert.deepEqual(
      [fromNews.ticket?.key, fromNews.ticket?.day],
      ['post:writer/first-post', siteDayLabel()],
      'the browser remembers the post by its address, for the day the ticket counts',
    );
    assert.deepEqual(rows(fixture, 'PostDailyVisit'), [], 'opening the page writes nothing');

    assert.equal((await send(app, fromNews.ticket)).statusCode, 400, 'a ticket sent at once is refused');
    wait();
    assert.equal((await send(app, fromNews.ticket, { origin: 'https://elsewhere.example' })).statusCode, 403);
    assert.equal((await send(app, fromNews.ticket)).statusCode, 204);
    assert.equal((await send(app, fromNews.ticket)).statusCode, 204, 'a ticket sent again is answered, not counted');
    assert.deepEqual(rows(fixture, 'PostDailyVisit'), [{ source: 'news.example.com', count: 1 }]);

    const fromSite = await ticketFor(app, postPath, postData, { referer: `${testSiteUrl.origin}/@writer` });
    const signedIn = await ticketFor(app, postPath, postData, signIn(fixture.db, 2));
    const authorLater = await ticketFor(app, postPath, postData);
    wait();
    for (const ticket of [fromSite.ticket, signedIn.ticket]) assert.equal((await send(app, ticket)).statusCode, 204);
    assert.equal((await send(app, authorLater.ticket, author)).statusCode, 204);
    assert.deepEqual(
      rows(fixture, 'PostDailyVisit'),
      [
        { source: '', count: 1 },
        { source: '@site', count: 1 },
        { source: 'news.example.com', count: 1 },
      ],
      'readers from the site count apart, and the author signed in before sending does not count',
    );

    const beforeHiding = await ticketFor(app, postPath, postData);
    fixture.db.prepare('UPDATE "Post" SET isHidden = 1 WHERE id = 10').run();
    wait();
    assert.equal((await send(app, beforeHiding.ticket)).statusCode, 204);
    assert.equal(rows(fixture, 'PostDailyVisit').length, 3, 'a post hidden meanwhile counts no more views');

    const list = JSON.parse((await app.inject({ url: '/v1/setting/posts', headers: author })).body);
    assert.deepEqual(
      list.body.posts.map(({ url, countViews }: { url: string; countViews: number }) => [url, countViews]),
      [['first-post', 3]],
    );
    assert.deepEqual(
      { ...fixture.db.prepare('SELECT postId, count FROM "PostVisitTotal"').get() },
      { postId: 10, count: 3 },
      'every counted view also adds to the total the post list sorts by',
    );
    const statsPath = '/v1/users/@writer/posts/first-post/views';
    const stats = JSON.parse((await app.inject({ url: statsPath, headers: author })).body);
    assert.deepEqual(
      [stats.body.visits.total, stats.body.visits.internal, stats.body.visits.direct, stats.body.visits.sources],
      [3, 1, 1, [{ source: 'news.example.com', count: 1 }]],
    );
    assert.equal(stats.body.visits.daily.at(-1).count, 3);
    const stranger = await app.inject({ url: statsPath, headers: signIn(fixture.db, 2) });
    assert.equal(stranger.statusCode, 404, "another writer cannot see someone else's views");
    assert.equal(JSON.parse((await app.inject({ url: statsPath })).body).status, 'ERROR');
  });
});

test('a shared work log counts readers once they stay, and pages through it as one view', async (context) => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  insertRow(fixture.db, 'WorkLog', { id: 1, ownerId: 1, title: 'Game notes', createdAt: Date.now() });
  insertRow(fixture.db, 'WorkLogEntry', { id: 1, logId: 1, title: 'First room', text: 'The door opens.' });
  insertRow(fixture.db, 'WorkLogShare', { id: 1, logId: 1, token: shareToken, headline: 'Making the first room' });
  insertRow(fixture.db, '_WorkLogEntryToWorkLogShare', { A: 1, B: 1 });
  const logData = 'blex-work-log-page-data';
  await withApp(context, fixture, async (app, wait) => {
    const owner = signIn(fixture.db, 1);
    assert.equal((await ticketFor(app, sharePath, logData, owner)).ticket, null, 'the owner gets no ticket');

    const opened = await ticketFor(app, sharePath, logData, { referer: 'https://www.Example.com/team/board?id=7' });
    assert.equal(opened.page.headers['x-robots-tag'], 'noindex, nofollow, noarchive');
    const paged = await ticketFor(app, `${sharePath}?page=1`, logData);
    assert.equal(paged.ticket?.key, opened.ticket?.key, 'every page of the log is remembered as the same view');
    assert.equal(opened.ticket?.key, `share:${shareToken}`);

    wait();
    assert.equal((await send(app, opened.ticket)).statusCode, 204);
    assert.deepEqual(rows(fixture, 'WorkLogShareDailyVisit'), [{ source: 'example.com', count: 1 }]);

    const detail = await app.inject({ url: '/work-logs/1/', headers: owner });
    const [share] = pageData(detail.body, logData).shares as Array<{
      visits: { total: number; last7Days: number; daily: Array<{ count: number }>; sources: unknown[] };
    }>;
    assert.deepEqual(
      [share.visits.total, share.visits.last7Days, share.visits.daily.at(-1)?.count, share.visits.sources],
      [1, 1, 1, [{ source: 'example.com', count: 1 }]],
      "today's view fills every period and the chart's last day",
    );

    const today = storedDay(siteDayLabel()).getTime();
    for (let index = 0; index < 49; index += 1)
      insertRow(fixture.db, 'WorkLogShareDailyVisit', { shareId: 1, day: today, source: `forged${index}.example` });
    const late = await ticketFor(app, sharePath, logData, { referer: 'https://late.example/' });
    wait();
    await send(app, late.ticket);
    assert.deepEqual(
      fixture.db
        .prepare("SELECT source, count FROM WorkLogShareDailyVisit WHERE source IN ('', 'late.example')")
        .all()
        .map((row) => ({ ...row })),
      [{ source: '', count: 1 }],
      'past 50 sources in a day, a new host counts as unknown',
    );
  });
});

function addViews(fixture: Fixture, views: Record<number, number[]>) {
  const today = storedDay(siteDayLabel()).getTime();
  for (const [postId, counts] of Object.entries(views)) {
    for (const [index, count] of counts.entries()) {
      insertRow(fixture.db, 'PostDailyVisit', {
        postId: Number(postId),
        day: today - index * 86_400_000,
        source: index % 2 ? 'news.example.com' : '',
        count,
      });
    }
    insertRow(fixture.db, 'PostVisitTotal', {
      postId: Number(postId),
      count: counts.reduce((sum, count) => sum + count, 0),
    });
  }
}

test('the post list sorts by views across pages and filters, newest first among equals', async (context) => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'other');
  insertRow(fixture.db, 'User', {
    id: 3,
    username: 'reader',
    passwordHash: 'pbkdf2_sha256$fixture$reader',
    isActive: 1,
  });
  insertRow(fixture.db, 'Series', { id: 1, ownerId: 1, slug: 'notes', name: 'Notes' });
  insertRow(fixture.db, 'Tag', { id: 1, name: 'popular' });
  for (let id = 1; id <= 12; id += 1)
    seedPost(fixture.db, id, 1, `post-${id}`, {
      ...(id === 5 ? { isHidden: 1 } : {}),
      ...(id === 1 || id === 7 ? { seriesId: 1 } : {}),
    });
  for (const id of [3, 5, 12]) insertRow(fixture.db, '_PostToTag', { A: id, B: 1 });
  seedPost(fixture.db, 13, 1, 'trashed', { deletedAt: Date.now() });
  seedPost(fixture.db, 14, 1, 'scheduled-busy', { publishedAt: Date.now() + 86_400_000 });
  seedPost(fixture.db, 15, 1, 'scheduled-quiet', { publishedAt: Date.now() + 86_400_000 });
  seedPost(fixture.db, 20, 2, 'elsewhere');
  addViews(fixture, { 3: [30, 20], 7: [50], 5: [25, 10, 5], 11: [10], 1: [2, 3], 13: [999], 14: [999], 20: [999] });
  await withApp(context, fixture, async (app) => {
    const writer = signIn(fixture.db, 1);
    const list = async (query: string, headers: Record<string, string> = writer, path = '/v1/setting/posts') =>
      JSON.parse((await app.inject({ url: `${path}?${query}`, headers })).body);
    const order = (body: { body: { posts: Array<{ url: string; countViews: number }> } }) =>
      body.body.posts.map(({ url, countViews }) => `${url}:${countViews}`);

    const mostViewed = await list('order=-countViews');
    assert.deepEqual(order(mostViewed), [
      'post-7:50',
      'post-3:50',
      'post-5:40',
      'post-11:10',
      'post-1:5',
      'post-12:0',
      'post-10:0',
      'post-9:0',
      'post-8:0',
      'post-6:0',
    ]);
    assert.deepEqual([mostViewed.body.totalCount, mostViewed.body.lastPage], [12, 2]);
    assert.deepEqual(order(await list('order=-countViews&page=2')), ['post-4:0', 'post-2:0']);
    assert.deepEqual(order(await list('order=countViews')), [
      'post-12:0',
      'post-10:0',
      'post-9:0',
      'post-8:0',
      'post-6:0',
      'post-4:0',
      'post-2:0',
      'post-1:5',
      'post-11:10',
      'post-5:40',
    ]);
    assert.deepEqual(order(await list('order=countViews&page=2')), ['post-7:50', 'post-3:50']);

    assert.deepEqual(order(await list('order=-countViews&tag=popular')), ['post-3:50', 'post-5:40', 'post-12:0']);
    assert.deepEqual(order(await list('order=-countViews&series=notes')), ['post-7:50', 'post-1:5']);
    assert.deepEqual(order(await list('order=-countViews&search=post-1')), [
      'post-11:10',
      'post-1:5',
      'post-12:0',
      'post-10:0',
    ]);
    assert.deepEqual(order(await list('order=-countViews&visibility=hidden')), ['post-5:40']);
    assert.deepEqual(
      order(await list('order=-countViews&visibility=public&tag=popular')),
      ['post-3:50', 'post-12:0'],
      'filters combine with the view order',
    );
    assert.deepEqual(order(await list('order=-countViews', writer, '/v1/setting/reserved-posts')), [
      'scheduled-busy:999',
      'scheduled-quiet:0',
    ]);
    assert.equal(
      (await app.inject({ url: '/v1/setting/posts?order=-countViews&page=3', headers: writer })).statusCode,
      404,
    );

    const newest = await list('');
    assert.deepEqual(Object.keys(mostViewed.body).sort(), Object.keys(newest.body).sort());
    assert.deepEqual(
      Object.keys(mostViewed.body.posts[0]).sort(),
      Object.keys(newest.body.posts[0]).sort(),
      'the view order returns the same fields as every other order',
    );

    assert.deepEqual(order(await list('order=-countViews', signIn(fixture.db, 2))), ['elsewhere:999']);
    assert.equal((await list('order=-countViews', signIn(fixture.db, 3))).errorCode, 'error:RJ');
    assert.equal((await list('order=-countViews', {})).errorCode, 'error:NL');
  });
});

test('views counted before the post totals existed are carried into them', () => {
  const migrations = readdirSync(new URL('../../prisma/migrations/', import.meta.url))
    .filter((name) => /^\d/.test(name))
    .sort();
  const totals = migrations.indexOf('0005_visit_totals_totp_step_webhook_attempts');
  const db = new DatabaseSync(':memory:');
  const apply = (name: string) =>
    db.exec(readFileSync(new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8'));
  try {
    migrations.slice(0, totals).forEach(apply);
    seedEditor(db, 1, 'writer');
    seedPost(db, 1, 1, 'read');
    seedPost(db, 2, 1, 'unread');
    insertRow(db, 'PostDailyVisit', { postId: 1, day: 1, source: '', count: 4 });
    insertRow(db, 'PostDailyVisit', { postId: 1, day: 1, source: 'news.example.com', count: 2 });
    insertRow(db, 'PostDailyVisit', { postId: 1, day: 2, source: '', count: 1 });
    apply(migrations[totals]);
    assert.deepEqual(
      db
        .prepare('SELECT postId, count FROM "PostVisitTotal"')
        .all()
        .map((row) => ({ ...row })),
      [{ postId: 1, count: 7 }],
    );
  } finally {
    db.close();
  }
});

test('an author sees only their own views for a period, against the period before, with their most read posts', async (context) => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'other');
  insertRow(fixture.db, 'User', {
    id: 3,
    username: 'reader',
    passwordHash: 'pbkdf2_sha256$fixture$reader',
    isActive: 1,
  });
  insertRow(fixture.db, 'User', {
    id: 4,
    username: 'inactive-reader',
    passwordHash: 'pbkdf2_sha256$fixture$inactive-reader',
    isActive: 0,
  });
  insertRow(fixture.db, 'User', {
    id: 5,
    username: 'second-reader',
    passwordHash: 'pbkdf2_sha256$fixture$second-reader',
    isActive: 1,
  });
  insertRow(fixture.db, 'AuthorSubscription', { id: 1, authorId: 1, subscriberId: 3 });
  insertRow(fixture.db, 'AuthorSubscription', { id: 2, authorId: 1, subscriberId: 4 });
  insertRow(fixture.db, 'AuthorSubscription', { id: 3, authorId: 1, subscriberId: 5 });
  insertRow(fixture.db, 'AuthorSubscription', { id: 4, authorId: 2, subscriberId: 3 });
  seedPost(fixture.db, 1, 1, 'alpha');
  seedPost(fixture.db, 2, 1, 'beta');
  seedPost(fixture.db, 3, 1, 'gamma', { isHidden: 1 });
  seedPost(fixture.db, 4, 1, 'trashed', { deletedAt: Date.now() });
  seedPost(fixture.db, 20, 2, 'elsewhere');
  const today = storedDay(siteDayLabel()).getTime();
  const visits: Array<[number, number, string, number]> = [
    [1, 0, '', 3],
    [1, 1, 'news.example.com', 2],
    [1, 8, '', 4],
    [1, 40, '@site', 5],
    [2, 0, 'news.example.com', 6],
    [2, 20, '', 1],
    [3, 2, 'search.example', 1],
    [4, 0, '', 100],
    [20, 0, '', 100],
  ];
  const totals = new Map<number, number>();
  for (const [postId, daysAgo, source, count] of visits) {
    insertRow(fixture.db, 'PostDailyVisit', { postId, day: today - daysAgo * 86_400_000, source, count });
    totals.set(postId, (totals.get(postId) ?? 0) + count);
  }
  for (const [postId, count] of totals) insertRow(fixture.db, 'PostVisitTotal', { postId, count });

  await withApp(context, fixture, async (app) => {
    const writer = signIn(fixture.db, 1);
    const stats = async (query: string, headers: Record<string, string> = writer) => {
      const response = await app.inject({ url: `/v1/setting/views${query}`, headers });
      return { response, payload: JSON.parse(response.body) };
    };
    const ranking = (visits: { posts: Array<{ url: string; count: number }> }) =>
      visits.posts.map(({ url, count }) => `${url}:${count}`);

    const week = await stats('?period=7d');
    assert.equal(week.response.headers['cache-control'], 'private, no-store');
    assert.equal(week.payload.body.username, 'writer');
    assert.equal(week.payload.body.subscriberCount, 2);
    const weekly = week.payload.body.visits;
    assert.deepEqual(
      [weekly.period, weekly.total, weekly.previousTotal, weekly.direct, weekly.internal, weekly.sources],
      [
        '7d',
        12,
        4,
        3,
        0,
        [
          { source: 'news.example.com', count: 8 },
          { source: 'search.example', count: 1 },
        ],
      ],
      'only views of their posts that are not in the trash count, compared with the seven days before',
    );
    assert.deepEqual(ranking(weekly), ['beta:6', 'alpha:5', 'gamma:1']);
    assert.equal(weekly.timeline.unit, 'day');
    assert.deepEqual(
      weekly.timeline.counts.map(({ count }: { count: number }) => count),
      [0, 0, 0, 0, 1, 2, 9],
    );
    assert.equal(weekly.timeline.counts.at(-1).day, siteDayLabel());

    const monthResponse = await stats('');
    const month = monthResponse.payload.body.visits;
    assert.equal(monthResponse.payload.body.subscriberCount, 2);
    assert.deepEqual(
      [month.period, month.total, month.previousTotal, month.timeline.counts.length],
      ['30d', 17, 5, 30],
      'thirty days is the default period',
    );
    assert.deepEqual(ranking(month), ['alpha:9', 'beta:7', 'gamma:1']);

    const all = (await stats('?period=all')).payload.body.visits;
    assert.deepEqual(
      [all.total, all.previousTotal, all.direct, all.internal, all.timeline.unit],
      [22, null, 8, 5, 'month'],
    );
    assert.deepEqual(ranking(all), ['alpha:14', 'beta:7', 'gamma:1']);
    assert.equal(
      all.timeline.counts.reduce((sum: number, { count }: { count: number }) => sum + count, 0),
      22,
    );
    assert.equal(all.timeline.counts.at(-1).day, `${siteDayLabel().slice(0, 7)}-01`);

    assert.equal((await app.inject({ url: '/v1/setting/views?period=yesterday', headers: writer })).statusCode, 404);
    assert.deepEqual(ranking((await stats('?period=7d', signIn(fixture.db, 2))).payload.body.visits), [
      'elsewhere:100',
    ]);
    assert.equal((await stats('?period=7d', signIn(fixture.db, 2))).payload.body.subscriberCount, 1);
    assert.equal((await stats('', signIn(fixture.db, 3))).payload.errorCode, 'error:AT');
    assert.equal((await stats('', {})).payload.errorCode, 'error:NL');
  });
});
