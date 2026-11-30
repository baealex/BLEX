import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { ViewTicket } from '@blex/contracts/visits';
import { buildApp } from '../src/app.js';
import { siteDayLabel, storedDay } from '../src/platform/site-day.js';
import { readingMs } from '../src/platform/view-tickets.js';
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
type App = Awaited<ReturnType<typeof buildApp>>;

const shareToken = '0123456789abcdef0123456789abcdef';
const sharePath = '/work-logs/share/01234567-89ab-cdef-0123-456789abcdef/';

async function withApp(context: TestContext, fixture: Fixture, run: (app: App, wait: () => void) => Promise<void>) {
  // Tickets count only once a reader could have stayed, so the tests move the clock instead of waiting.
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

    // The author's post list shows each post's views, and its stats keep them while the post is hidden.
    const list = JSON.parse((await app.inject({ url: '/v1/setting/posts', headers: author })).body);
    assert.deepEqual(
      list.body.posts.map(({ url, countViews }: { url: string; countViews: number }) => [url, countViews]),
      [['first-post', 3]],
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
