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

interface AuthorData {
  page: string;
  profile?: { subscription: { csrfToken: string | null } | null };
  subscription?: { action: string; returnTo: string; subscribed: boolean; csrfToken: string | null } | null;
  about?: { editable: boolean } | null;
  name?: string;
  posts?: Array<{ title: string }>;
}

const scriptPattern = /<script type="application\/json" id="blex-author-page-data">(.*?)<\/script>/s;

function pageData(html: string): AuthorData {
  const match = scriptPattern.exec(html);
  assert.ok(match, 'the page carries its client data');
  assert.doesNotMatch(match[1], /[<>]/, 'embedded JSON cannot close its script');
  return JSON.parse(match[1]) as AuthorData;
}

async function authorApp() {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'reader');
  fixture.db.prepare(`UPDATE "Profile" SET role = 'READER' WHERE userId = 2`).run();
  fixture.db.prepare('UPDATE "User" SET email = ? WHERE id = 1').run('writer-private@example.test');
  fixture.db
    .prepare('UPDATE "Profile" SET aboutMarkdown = ?, aboutHtml = ? WHERE userId = 1')
    .run('about_markdown_marker', '<p>about_html_marker</p>');
  insertRow(fixture.db, 'Series', {
    id: 1,
    ownerId: 1,
    slug: 'collected',
    name: 'Collected',
    descriptionMarkdown: 'series_markdown_marker',
    descriptionHtml: '<p>series_html_marker</p>',
  });
  seedPost(fixture.db, 10, 1, 'in-series', { title: 'In series', seriesId: 1 });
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

test('author pages hydrate from a public view without a signed-out CSRF value', async () => {
  const { app, fixture, close } = await authorApp();
  try {
    for (let id = 11; id <= 20; id++) {
      seedPost(fixture.db, id, 1, `in-series-${id}`, { seriesId: 1 });
    }
    const visitorToken = 'v'.repeat(43);
    for (const url of ['/@writer', '/@writer/posts', '/@writer/series', '/@writer/series/collected']) {
      const { body, statusCode } = await app.inject({ url, headers: { cookie: `csrftoken=${visitorToken}` } });
      assert.equal(statusCode, 200);
      assert.ok(!body.includes(visitorToken), `${url} leaves the visitor token out of its HTML`);
      const serialized = JSON.stringify(pageData(body));
      assert.doesNotMatch(serialized, /writer-private|about_markdown_marker|passwordHash|"id":/);
    }

    const overview = await app.inject('/@writer');
    assert.match(overview.body, /about_html_marker/);
    assert.doesNotMatch(JSON.stringify(pageData(overview.body)), /about_html_marker/);
    const series = await app.inject('/@writer/series/collected');
    assert.match(series.body, /series_html_marker/);
    assert.doesNotMatch(JSON.stringify(pageData(series.body)), /series_html_marker/);

    const reader = signIn(fixture.db, 2);
    const signedIn = pageData((await app.inject({ url: '/@writer', headers: reader })).body);
    assert.equal(signedIn.profile?.subscription?.csrfToken, /csrftoken=([^;]+)/.exec(reader.cookie)?.[1]);
    assert.equal(signedIn.about?.editable, false);

    const seriesUrl = '/@writer/series/collected?sort=asc&page=2';
    const seriesVisitor = await app.inject({ url: seriesUrl, headers: { cookie: `csrftoken=${visitorToken}` } });
    const visitorData = pageData(seriesVisitor.body);
    assert.deepEqual(visitorData.subscription, {
      action: '/v1/users/@writer/subscription',
      returnTo: seriesUrl,
      subscribed: false,
      csrfToken: null,
    });
    assert.doesNotMatch(JSON.stringify(visitorData), new RegExp(visitorToken));
    assert.match(seriesVisitor.body, /data-blex-login-prompt="subscribe"/);

    const seriesNonSubscriber = await app.inject({ url: seriesUrl, headers: reader });
    const nonSubscriberData = pageData(seriesNonSubscriber.body);
    assert.equal(nonSubscriberData.subscription?.subscribed, false);
    assert.equal(nonSubscriberData.subscription?.csrfToken, /csrftoken=([^;]+)/.exec(reader.cookie)?.[1]);
    assert.match(seriesNonSubscriber.body, /name="returnTo" value="\/@writer\/series\/collected\?sort=asc&amp;page=2"/);
    assert.match(seriesNonSubscriber.body, /aria-pressed="false"/);

    insertRow(fixture.db, 'AuthorSubscription', { authorId: 1, subscriberId: 2 });
    const seriesSubscriber = await app.inject({ url: seriesUrl, headers: reader });
    assert.equal(pageData(seriesSubscriber.body).subscription?.subscribed, true);
    assert.match(seriesSubscriber.body, /aria-pressed="true"/);
    assert.match(seriesSubscriber.body, /name="action" value="unsubscribe"/);

    const owner = signIn(fixture.db, 1);
    const ownerSeries = await app.inject({ url: seriesUrl, headers: owner });
    assert.equal(pageData(ownerSeries.body).subscription, null);
    assert.doesNotMatch(ownerSeries.body, /\/subscription"|data-blex-login-prompt="subscribe"/);
    for (const url of ['/@writer', '/@writer/about/edit']) {
      const { body } = await app.inject({ url, headers: owner });
      assert.match(body, /about_html_marker/);
      assert.doesNotMatch(body, /about_markdown_marker/);
      assert.doesNotMatch(JSON.stringify(pageData(body)), /about_html_marker/);
    }
  } finally {
    await close();
  }
});

test('series descriptions drop classes that are not part of the writing format', async () => {
  const { app, fixture, close } = await authorApp();
  fixture.db
    .prepare('UPDATE "Series" SET descriptionHtml = ? WHERE id = 1')
    .run('<div class="fixed inset-0 z-50">Overlay</div><pre><code class="language-js fixed">const a = 1;</code></pre>');
  try {
    const response = await app.inject('/@writer/series/collected');
    assert.equal(response.statusCode, 200);
    assert.doesNotMatch(response.body, /fixed inset-0 z-50|language-js fixed/);
    assert.match(response.body, /Overlay/);
    assert.match(response.body, /language-js/);
  } finally {
    await close();
  }
});

test('authored content cannot forge author page data', async () => {
  const { app, fixture, close } = await authorApp();
  const forged = '</script><script type="application/json" id="blex-author-page-data">{"page":"posts"}</script>';
  fixture.db.prepare('UPDATE "Profile" SET bio = ?, aboutHtml = ? WHERE userId = 1').run(forged, `<p>${forged}</p>`);
  fixture.db.prepare('UPDATE "Series" SET name = ?, descriptionHtml = ? WHERE id = 1').run(forged, `<p>${forged}</p>`);
  fixture.db.prepare('UPDATE "Post" SET title = ? WHERE id = 10').run(forged);
  try {
    for (const [url, page] of [
      ['/@writer', 'overview'],
      ['/@writer/posts', 'posts'],
      ['/@writer/series/collected', 'series-detail'],
    ]) {
      const { body } = await app.inject(url);
      assert.equal(body.match(/<script[^>]*id="blex-author-page-data"/g)?.length, 1, url);
      assert.match(body, /<\/div><\/div><script type="application\/json" id="blex-author-page-data">/);
      assert.equal(pageData(body).page, page);
    }
    assert.equal(pageData((await app.inject('/@writer/series/collected')).body).name, forged);

    for (const url of ['/@nobody', '/@writer/series/missing']) {
      const missing = await app.inject(url);
      assert.equal(missing.statusCode, 404);
      assert.doesNotMatch(missing.body, /blex-author-page-data/);
    }
  } finally {
    await close();
  }
});

test('public profile routes follow the author role without discarding stored data', async (t) => {
  const { app, fixture, close } = await authorApp();
  try {
    const { db } = fixture;
    db.prepare('UPDATE "Profile" SET aboutMarkdown = ?, aboutHtml = ? WHERE userId = 2').run(
      'Stored reader introduction',
      '<p>Stored reader introduction</p>',
    );
    insertRow(db, 'UsernameChange', { userId: 1, username: 'old-writer' });
    insertRow(db, 'UsernameChange', { userId: 2, username: 'old-reader' });
    insertRow(db, 'SiteSetting', { id: 1, aeoEnabled: 1 });
    const reader = signIn(db, 2);
    const editor = signIn(db, 1);
    const browser = { accept: 'text/html' };

    for (const [suffix, status] of [
      ['', 200],
      ['/about', 302],
      ['/about/edit', 200],
      ['/posts', 200],
      ['/series', 200],
      ['/partials/featured-posts', 200],
    ] as const) {
      await t.test(`reader profile ${suffix || 'overview'} is hidden`, async () => {
        const url = `/@reader${suffix}`;
        const denied = await app.inject({ url, headers: { ...reader, ...browser } });
        assert.equal(denied.statusCode, 404);
        assert.match(denied.body, /"page":"not-found"/);
        assert.equal((await app.inject({ url, headers: browser })).statusCode, 404);
        assert.equal((await app.inject({ url: `/@writer${suffix}`, headers: editor })).statusCode, status);
      });
    }
    for (const [url, editorUrl, status] of [
      ['/@old-reader', '/@old-writer', 302],
      ['/v1/users/@reader/heatmap', '/v1/users/@writer/heatmap', 200],
      ['/v1/users/@old-reader/check-redirect', '/v1/users/@old-writer/check-redirect', 200],
      ['/rss/@reader', '/rss/@writer', 200],
      ['/rss/@old-reader', '/rss/@old-writer', 302],
    ] as const) {
      await t.test(`${url} does not expose reader data`, async () => {
        const denied = await app.inject(url);
        assert.equal(denied.statusCode, 404);
        assert.equal(denied.headers.location, undefined);
        const allowed = await app.inject(editorUrl);
        assert.equal(allowed.statusCode, status);
      });
    }

    await t.test('promotion restores the introduction and demotion hides an existing author series', async () => {
      db.prepare('UPDATE "Profile" SET role = ? WHERE userId = ?').run('EDITOR', 2);
      const promoted = await app.inject('/@reader');
      assert.equal(promoted.statusCode, 200);
      assert.match(promoted.body, /Stored reader introduction/);
      assert.equal((await app.inject('/@writer/series/collected')).statusCode, 200);
      assert.equal((await app.inject('/@writer/series/collected.md')).statusCode, 200);
      db.prepare('UPDATE "Profile" SET role = ? WHERE userId = ?').run('READER', 1);
      for (const url of ['/user/sitemap.xml', '/series/sitemap.xml']) {
        assert.doesNotMatch((await app.inject(url)).body, /\/@writer(?:<|\/series)/, url);
      }
      for (const url of ['/@writer', '/@writer/series/collected', '/@writer/series/collected.md']) {
        assert.equal((await app.inject(url)).statusCode, 404, url);
      }
      assert.equal(
        db.prepare('SELECT aboutMarkdown FROM "Profile" WHERE userId = 1').get()?.aboutMarkdown,
        'about_markdown_marker',
      );
    });
  } finally {
    await close();
  }
});

test('public post reads follow promotions and demotions without removing stored posts', async (t) => {
  const { app, fixture, close } = await authorApp();
  try {
    const { db } = fixture;
    seedPost(db, 11, 2, 'imported-article', { title: 'Imported article' });
    insertRow(db, 'UsernameChange', { userId: 1, username: 'old-writer' });
    insertRow(db, 'SiteSetting', { id: 1, aeoEnabled: 1 });
    insertRow(db, 'Tag', { id: 1, name: 'shared-tag' });
    insertRow(db, '_PostToTag', { A: 10, B: 1 });
    insertRow(db, '_PostToTag', { A: 11, B: 1 });
    insertRow(db, 'Comment', {
      id: 1,
      authorId: 1,
      postId: 11,
      markdown: 'Imported reply',
      html: '<p>Imported reply</p>',
    });
    const reader = signIn(db, 2);
    const writer = signIn(db, 1);
    const files = ['/@reader/imported-article', '/@writer/in-series'] as const;
    const titles = ['Imported article', 'In series'] as const;
    const stored = () => db.prepare('SELECT * FROM "Post" ORDER BY id').all();
    const before = stored();
    const roles = db.prepare('UPDATE "Profile" SET role = ? WHERE userId = ?');

    const directReads = [
      ['HTML', files],
      ['Markdown', files.map((url) => `${url}.md`)],
      [
        'legacy post view API',
        ['/v1/users/@reader/posts/imported-article?mode=view', '/v1/users/@writer/posts/in-series?mode=view'],
      ],
    ] as const;
    const listings = [
      ['home', '/', titles],
      ['search', '/v1/search?q=shared-tag', titles],
      ['tag', '/tag/shared-tag', titles],
      ['posts sitemap', '/posts/sitemap.xml', files],
      ['RSS', '/rss', files],
    ] as const;
    const expected = {
      readerHidden: [false, true],
      published: [true, true],
      writerHidden: [true, false],
    } as const;

    for (const [name, urls] of directReads) {
      await t.test(name, async () => {
        for (const [stage, visible] of Object.entries(expected)) {
          roles.run(stage === 'readerHidden' ? 'READER' : 'EDITOR', 2);
          roles.run(stage === 'writerHidden' ? 'READER' : 'EDITOR', 1);
          for (const [index, url] of urls.entries()) {
            const response = await app.inject({ url, headers: { accept: 'text/html' } });
            assert.equal(response.statusCode, visible[index] ? 200 : 404, `${stage} ${url}`);
            if (visible[index]) assert.ok(response.body.includes(titles[index]), url);
          }
        }
      });
    }
    for (const [name, url, markers] of listings) {
      await t.test(name, async () => {
        for (const [stage, visible] of Object.entries(expected)) {
          roles.run(stage === 'readerHidden' ? 'READER' : 'EDITOR', 2);
          roles.run(stage === 'writerHidden' ? 'READER' : 'EDITOR', 1);
          const response = await app.inject(url);
          assert.equal(response.statusCode, 200, url);
          assert.deepEqual(
            markers.map((marker) => response.body.includes(marker)),
            visible,
            `${stage} ${url}`,
          );
        }
      });
    }
    await t.test('old URLs redirect only while the post is public', async () => {
      roles.run('EDITOR', 1);
      for (const suffix of ['', '.md']) {
        const url = `/@old-writer/in-series${suffix}`;
        const redirected = await app.inject(url);
        assert.equal(redirected.statusCode, 302, url);
        assert.equal(redirected.headers.location, `/@writer/in-series${suffix}`);
      }
      roles.run('READER', 1);
      for (const suffix of ['', '.md']) {
        const denied = await app.inject(`/@old-writer/in-series${suffix}`);
        assert.equal(denied.statusCode, 404);
        assert.equal(denied.headers.location, undefined);
      }
    });
    await t.test('comments and related posts follow the post author role', async () => {
      roles.run('EDITOR', 1);
      for (const [role, visible] of [
        ['EDITOR', true],
        ['READER', false],
      ] as const) {
        roles.run(role, 2);
        const related = await app.inject('/v1/users/@writer/posts/in-series/related');
        assert.equal(related.statusCode, 200);
        const comments = await app.inject('/v1/posts/imported-article/comments');
        assert.equal(comments.statusCode, 200);
        const comment = await app.inject({ url: '/v1/comments/1', headers: writer });
        assert.deepEqual(
          {
            related: related.body.includes(titles[0]),
            totalComments: comments.json().body.totalComments,
            commentStatus: comment.statusCode,
          },
          { related: visible, totalComments: visible ? 1 : 0, commentStatus: visible ? 200 : 404 },
        );
      }
    });
    await t.test('owner and admin access survive when public access is removed', async () => {
      roles.run('READER', 2);
      db.prepare('UPDATE "User" SET isStaff = 1, isSuperuser = 1 WHERE id = 1').run();
      const owner = await app.inject({ url: files[0], headers: reader });
      assert.equal(owner.statusCode, 200);
      assert.match(owner.body, /Imported article/);
      assert.match(String(owner.headers['x-robots-tag'] ?? ''), /noindex/);
      const legacy = await app.inject({ url: '/v1/users/@reader/posts/imported-article?mode=view', headers: reader });
      assert.equal(legacy.statusCode, 200);
      assert.match(legacy.body, /Imported article/);
      const moderated = await app.inject({ url: '/v1/admin/posts', headers: writer });
      assert.equal(moderated.statusCode, 200);
      assert.match(moderated.body, /Imported article/);
      assert.equal((await app.inject(files[0])).statusCode, 404);
    });
    const llms = await app.inject('/llms.txt');
    assert.equal(llms.statusCode, 200);
    assert.match(llms.body, /\/posts\/sitemap\.xml/);
    assert.ok(files.every((url) => !llms.body.includes(url)));
    assert.deepEqual(stored(), before);
  } finally {
    await close();
  }
});
