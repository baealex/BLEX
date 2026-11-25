import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';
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

test('a shared work log counts reader visits for its owner', async () => {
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
      assert.equal(views(), 1, 'previews, prefetches, and the owner are not counted');

      const detail = await app.inject({ url: '/work-logs/1/', headers: owner });
      assert.equal(detail.statusCode, 200);
      const shares = pageData(detail.body, 'blex-work-log-page-data').shares;
      assert.deepEqual(shares, [{ token: '01234567-89ab-cdef-0123-456789abcdef', views: 1 }]);
    });
  } finally {
    await fixture.cleanup();
  }
});
