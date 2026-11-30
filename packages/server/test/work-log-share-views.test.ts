import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import { siteDayLabel, storedDay } from '../src/platform/site-day.js';
import {
  createMigratedDatabase,
  insertRow,
  seedEditor,
  signIn,
  testCipherKey,
  testSecretKey,
  testSiteUrl,
} from './fixtures/migrated-database.js';

type Fixture = Awaited<ReturnType<typeof createMigratedDatabase>>;

const shareToken = '0123456789abcdef0123456789abcdef';
const sharePath = '/work-logs/share/01234567-89ab-cdef-0123-456789abcdef/';

async function withApp(fixture: Fixture, run: (app: Awaited<ReturnType<typeof buildApp>>) => Promise<void>) {
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  try {
    await run(app);
  } finally {
    await app.close();
  }
}

function pageData(html: string, id: string): Record<string, unknown> {
  const match = new RegExp(`<script type="application/json" id="${id}">(.*?)</script>`, 's').exec(html);
  assert.ok(match, `the page carries ${id}`);
  return JSON.parse(match[1]) as Record<string, unknown>;
}

function seedShare(fixture: Fixture) {
  insertRow(fixture.db, 'WorkLog', { id: 1, ownerId: 1, title: 'Game notes', createdAt: Date.now() });
  insertRow(fixture.db, 'WorkLogEntry', { id: 1, logId: 1, title: 'First room', text: 'The door opens.' });
  insertRow(fixture.db, 'WorkLogShare', { id: 1, logId: 1, token: shareToken, headline: 'Making the first room' });
  insertRow(fixture.db, '_WorkLogEntryToWorkLogShare', { A: 1, B: 1 });
}

test('a shared work log counts reader visits for its owner, by the site they came from', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedShare(fixture);
  const total = fixture.db.prepare('SELECT COALESCE(SUM(views), 0) AS total FROM WorkLogShareDailyView');
  const views = () => Number((total.get() as { total: number }).total);
  try {
    await withApp(fixture, async (app) => {
      const visit = await app.inject({ url: sharePath });
      assert.equal(visit.statusCode, 200);
      assert.equal(visit.headers['x-robots-tag'], 'noindex, nofollow, noarchive');
      assert.equal(views(), 1);

      await app.inject({ url: sharePath, headers: { 'user-agent': 'Slackbot-LinkExpanding 1.0' } });
      await app.inject({ url: sharePath, headers: { 'sec-purpose': 'prefetch' } });
      const owner = signIn(fixture.db, 1);
      await app.inject({ url: sharePath, headers: owner });
      await app.inject({ url: `${sharePath}?page=1`, headers: { referer: testSiteUrl.origin } });
      assert.equal(views(), 1, 'previews, prefetches, the owner, and paging back to the start are not counted');

      await app.inject({ url: sharePath, headers: { referer: 'https://www.Example.com/team/private-board?id=7' } });
      await app.inject({ url: sharePath, headers: { referer: 'https://example.com/' } });
      await app.inject({ url: sharePath, headers: { referer: 'android-app://com.kakao.talk/' } });
      await app.inject({ url: sharePath, headers: { referer: 'javascript:alert(1)' } });
      assert.deepEqual(
        fixture.db
          .prepare('SELECT source, views FROM WorkLogShareDailyView ORDER BY source')
          .all()
          .map((row) => ({ ...row })),
        [
          { source: '', views: 2 },
          { source: 'com.kakao.talk', views: 1 },
          { source: 'example.com', views: 2 },
        ],
        'only the referring host is kept, without its path',
      );

      const detail = await app.inject({ url: '/work-logs/1/', headers: owner });
      assert.equal(detail.statusCode, 200);
      const [share] = pageData(detail.body, 'blex-work-log-page-data').shares as Array<{
        token: string;
        visits: { total: number; last7Days: number; last30Days: number; daily: Array<{ count: number }> };
      }>;
      assert.equal(share.token, '01234567-89ab-cdef-0123-456789abcdef');
      assert.deepEqual(
        [share.visits.total, share.visits.last7Days, share.visits.last30Days, share.visits.daily.at(-1)?.count],
        [5, 5, 5, 5],
        "today's visits fill every period and the chart's last day",
      );

      const today = storedDay(siteDayLabel()).getTime();
      for (let index = 0; index < 47; index += 1)
        insertRow(fixture.db, 'WorkLogShareDailyView', { shareId: 1, day: today, source: `forged${index}.example` });
      await app.inject({ url: sharePath, headers: { referer: 'https://late.example/' } });
      await app.inject({ url: sharePath, headers: { referer: 'https://example.com/' } });
      const late = fixture.db.prepare(
        "SELECT source, views FROM WorkLogShareDailyView WHERE source IN ('', 'late.example', 'example.com') ORDER BY source",
      );
      assert.deepEqual(
        late.all().map((row) => ({ ...row })),
        [
          { source: '', views: 3 },
          { source: 'example.com', views: 3 },
        ],
        'past 50 hosts in a day, a new host counts as unknown while a counted one keeps counting',
      );
    });
  } finally {
    await fixture.cleanup();
  }
});
