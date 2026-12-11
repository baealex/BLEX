import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../src/app.js';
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

const scriptPattern = /<script type="application\/json" id="blex-work-log-page-data">(.*?)<\/script>/s;
const shareToken = '11111111-1111-4111-8111-111111111111';
const forged = '</script><script type="application/json" id="blex-work-log-page-data">{"page":"index"}</script>';
const authored =
  /log_title_marker|entry_title_marker|entry_text_marker|share_headline_marker|author_bio_marker|post_title_marker|post_summary_marker|blex-work-log-page-data/;

function pageData(html: string): Record<string, unknown> {
  const match = scriptPattern.exec(html);
  assert.ok(match, 'the page carries its client data');
  assert.doesNotMatch(match[1], /[<>]/, 'embedded JSON cannot close its script');
  assert.equal(html.match(/<script type="application\/json" id="blex-work-log-page-data">/g)?.length, 1);
  assert.match(html, /<\/div><\/div><script type="application\/json" id="blex-work-log-page-data">/);
  return JSON.parse(match[1]) as Record<string, unknown>;
}

async function workLogApp() {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'other');
  fixture.db.prepare('UPDATE Profile SET bio = ? WHERE userId = 1').run(`author_bio_marker ${forged}`);
  seedPost(fixture.db, 30, 1, 'newest-post', {
    title: `post_title_marker ${forged}`,
    subtitle: `post_summary_marker ${forged}`,
    image: 'images/newest.png',
    readTime: 4,
  });
  const created = Date.now();
  insertRow(fixture.db, 'WorkLog', { id: 7, ownerId: 1, title: `log_title_marker ${forged}`, createdAt: created });
  for (const [id, title, text, minutesAgo] of [
    [21, 'entry_title_marker', `entry_text_marker ${forged}`, 1],
    [22, '', 'entry_text_marker only text', 2],
  ] as const) {
    insertRow(fixture.db, 'WorkLogEntry', { id, logId: 7, title, text, createdAt: created - minutesAgo * 60_000 });
  }
  insertRow(fixture.db, 'WorkLogShare', {
    id: 3,
    logId: 7,
    token: shareToken.replaceAll('-', ''),
    headline: 'share_headline_marker',
    createdAt: Date.now(),
  });
  fixture.db.exec('INSERT INTO "_WorkLogEntryToWorkLogShare" (A, B) VALUES (21, 3), (22, 3)');
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  return {
    app,
    fixture,
    async close() {
      await app.close();
      await fixture.cleanup();
    },
  };
}

test('work log pages list their data by hand and leave what the writer wrote in the markup', async () => {
  const { app, fixture, close } = await workLogApp();
  try {
    const writer = { ...signIn(fixture.db, 1), accept: 'text/html' };
    const token = writer['x-csrftoken'];

    const index = pageData((await app.inject({ url: '/work-logs/', headers: writer })).body);
    assert.deepEqual(Object.keys(index), [
      'brand',
      'copyrightYear',
      'page',
      'canWrite',
      'csrfToken',
      'error',
      'logs',
      'links',
    ]);
    assert.deepEqual(index.logs, [{ id: 7, entryCount: 2 }]);
    assert.equal(index.csrfToken, token, 'the writer posts with their own token');

    const detail = await app.inject({ url: '/work-logs/7/', headers: writer });
    assert.equal(detail.statusCode, 200);
    const log = pageData(detail.body);
    assert.equal(log.page, 'detail');
    assert.deepEqual(
      (log.timeline as Array<{ id: number }>).map(({ id }) => id),
      [21, 22],
    );
    const shares = log.shares as Array<{ token: string; visits: { total: number; daily: unknown[] } }>;
    assert.deepEqual(
      shares.map((share) => Object.keys(share)),
      [['token', 'visits']],
      'share links appear by the token their links show, with their visits and no headline',
    );
    assert.deepEqual(
      shares.map(({ token, visits }) => [token, visits.total, visits.daily.length]),
      [[shareToken, 0, 30]],
    );
    assert.ok(detail.body.includes('entry_text_marker') && detail.body.includes('share_headline_marker'));

    const removal = pageData((await app.inject({ url: '/work-logs/7/entry/21/delete/', headers: writer })).body);
    assert.deepEqual(Object.keys(removal.entry as object), ['id', 'date', 'hasExcerpt']);

    for (const body of [detail.body, (await app.inject({ url: '/work-logs/', headers: writer })).body]) {
      assert.doesNotMatch(scriptPattern.exec(body)?.[1] ?? '', authored);
    }

    const visitor = { accept: 'text/html', cookie: `csrftoken=${'v'.repeat(43)}` };
    const other = { ...signIn(fixture.db, 2), accept: 'text/html' };
    const sharePath = `/work-logs/share/${shareToken}/`;
    for (const headers of [visitor, writer, other]) {
      const shared = await app.inject({ url: `${sharePath}?new=1`, headers });
      assert.equal(shared.statusCode, 200);
      const data = pageData(shared.body);
      const serialized = JSON.stringify(data);
      assert.doesNotMatch(serialized, authored);
      assert.doesNotMatch(serialized, /csrf|"id":|"logId"|v{43}/i);
      assert.ok(!serialized.includes(token) && !serialized.includes(other['x-csrftoken']));
      assert.equal(data.preview, null);
      assert.equal(
        data.newLinkUrl,
        headers === writer ? `${testSiteUrl.origin}${sharePath}` : null,
        'only the owner sees the new link box',
      );

      const subscription =
        headers === writer
          ? null
          : {
              action: '/v1/users/@writer/subscription',
              returnTo: sharePath,
              subscribed: false,
              signedIn: headers === other,
            };
      assert.deepEqual(data.author, {
        profileUrl: '/@writer',
        avatar: '/resources/avatars/writer.svg',
        hasBio: true,
        subscription,
        posts: [
          {
            url: '/@writer/newest-post',
            date: (data.author as { posts: Array<{ date: unknown }> }).posts[0].date,
            image: '/resources/media/images/newest.png',
            readTime: 4,
            hasSummary: true,
          },
        ],
      });
      for (const marker of ['author_bio_marker', 'post_title_marker', 'post_summary_marker'])
        assert.ok(shared.body.includes(marker), `${marker} stays in the markup`);
      if (headers === other)
        assert.ok(
          shared.body.includes(`name="csrfmiddlewaretoken" value="${other['x-csrftoken']}"`),
          'a signed-in reader subscribes with the form, whose token stays in the markup',
        );
      if (headers === visitor) assert.match(shared.body, /href="\/login\?next=[^"]*share/);
    }

    const denied = await app.inject({ url: '/work-logs/7/', headers: other });
    assert.equal(denied.statusCode, 404);
    assert.doesNotMatch(denied.body, /blex-work-log-page-data|log_title_marker/);
  } finally {
    await close();
  }
});

test('an existing work log share omits a demoted owner’s profile', async () => {
  const { app, fixture, close } = await workLogApp();
  try {
    fixture.db
      .prepare('UPDATE "Profile" SET role = ?, avatar = ?, bio = ? WHERE userId = ?')
      .run('READER', 'private-avatar.png', 'private-bio', 1);
    const shared = await app.inject(`/work-logs/share/${shareToken}/`);
    assert.equal(shared.statusCode, 200);
    assert.match(shared.body, /share_headline_marker/);
    assert.doesNotMatch(shared.body, /private-avatar|private-bio|href="\/@writer"/);
  } finally {
    await close();
  }
});
