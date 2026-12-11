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

interface DiscoveryData {
  page: string;
  tagName?: string;
  likes?: { csrfToken: string };
  notices?: Array<{ title: string; href: string | null }>;
  posts?: Array<{ title: string; liked: boolean }>;
}

const scriptPattern = /<script type="application\/json" id="blex-discovery-page-data">(.*?)<\/script>/s;

function pageData(html: string): DiscoveryData {
  const match = scriptPattern.exec(html);
  assert.ok(match, 'the page carries its client data');
  assert.doesNotMatch(match[1], /[<>]/, 'embedded JSON cannot close its script');
  return JSON.parse(match[1]) as DiscoveryData;
}

async function discoveryApp() {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'liker');
  fixture.db.prepare('UPDATE "User" SET email = ? WHERE id = 1').run('writer-private@example.test');
  seedPost(fixture.db, 10, 1, 'tagged', { title: 'Tagged post' });
  fixture.db.prepare('UPDATE "PostContent" SET html = ? WHERE postId = 10').run('<p>unique_body_marker</p>');
  insertRow(fixture.db, 'Tag', { id: 1, name: 'alpha' });
  fixture.db.prepare('INSERT INTO "_PostToTag" ("A", "B") VALUES (10, 1)').run();
  insertRow(fixture.db, 'PostLike', { postId: 10, userId: 2 });
  for (const [id, title, url] of [
    [1, 'First notice', '/news/first'],
    [2, 'Second notice', 'javascript:alert(1)'],
  ] as const) {
    insertRow(fixture.db, 'SiteNotice', { id, scope: 'global', title, url, isActive: 1, order: id });
  }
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

test('discovery pages hydrate from a public view without a signed-out CSRF value', async () => {
  const { app, fixture, close } = await discoveryApp();
  try {
    const visitorToken = 'v'.repeat(43);
    for (const url of ['/', '/tags', '/tag/alpha']) {
      const { body, statusCode } = await app.inject({ url, headers: { cookie: `csrftoken=${visitorToken}` } });
      assert.equal(statusCode, 200);
      assert.ok(!body.includes(visitorToken), `${url} leaves the visitor token out of its HTML`);
      const serialized = JSON.stringify(pageData(body));
      assert.doesNotMatch(serialized, /writer-private|unique_body_marker|authorId|passwordHash/);
    }

    const home = await app.inject('/');
    const data = pageData(home.body);
    assert.deepEqual(
      data.notices?.map(({ title, href }) => [title, href]),
      [
        ['First notice', '/news/first'],
        ['Second notice', null],
      ],
    );
    assert.equal(home.body.match(/data-notice-slide=""/g)?.length, 2, 'every notice stays in the server HTML');
    assert.doesNotMatch(home.body, /data-notice-slide=""[^>]*hidden/);

    const headers = signIn(fixture.db, 2);
    const signedIn = pageData((await app.inject({ url: '/tag/alpha', headers })).body);
    assert.equal(signedIn.likes?.csrfToken, /csrftoken=([^;]+)/.exec(headers.cookie)?.[1]);
    assert.equal(signedIn.posts?.[0].liked, true);
  } finally {
    await close();
  }
});

test('liked posts and the server search page hydrate from public views', async () => {
  const { app, fixture, close } = await discoveryApp();
  try {
    const liker = signIn(fixture.db, 2);
    const token = /csrftoken=([^;]+)/.exec(liker.cookie)?.[1];
    const interests = await app.inject({ url: '/interests', headers: liker });
    assert.equal(interests.statusCode, 200);
    const liked = pageData(interests.body) as DiscoveryData & { likes: { csrfToken: string; returnTo: string } };
    assert.equal(liked.page, 'interests');
    assert.deepEqual(liked.likes, { csrfToken: token, returnTo: '/interests' });
    assert.deepEqual(
      liked.posts?.map(({ title, liked: isLiked }) => [title, isLiked]),
      [['Tagged post', true]],
    );
    assert.doesNotMatch(JSON.stringify(liked), /writer-private|unique_body_marker|authorId|"id":/);

    assert.match((await app.inject({ url: '/search?q=Tagged', headers: liker })).body, /data-screen="SearchPage"/);
    const readOnly = await buildApp(fixture.path, testSiteUrl, undefined, fixture.mediaRoot);
    try {
      for (const headers of [{ cookie: `csrftoken=${'v'.repeat(43)}` }, liker]) {
        const search = await readOnly.inject({ url: '/search?q=Tagged', headers });
        assert.equal(search.statusCode, 200);
        const data = pageData(search.body) as DiscoveryData & { results: Array<Record<string, unknown>> };
        assert.equal(data.page, 'search');
        assert.deepEqual(Object.keys(data.results[0]), [
          'href',
          'title',
          'image',
          'author',
          'date',
          'readTime',
          'description',
          'matched',
        ]);
        assert.deepEqual(data.results[0].matched, ['title']);
        const serialized = JSON.stringify(data);
        assert.doesNotMatch(serialized, /writer-private|unique_body_marker|authorId|csrf|"id":/i);
        assert.ok(!serialized.includes('v'.repeat(43)) && !(token && serialized.includes(token)));
      }
    } finally {
      await readOnly.close();
    }
  } finally {
    await close();
  }
});

test('public search matches only the first eight distinct keywords', async (t) => {
  const { app, fixture, close } = await discoveryApp();
  const readOnly = await buildApp(fixture.path, testSiteUrl);
  try {
    const words = ['Z', ...Array.from({ length: 49 }, (_, index) => String.fromCharCode(0xac00 + index))];
    for (const [index, title] of words.entries()) {
      seedPost(fixture.db, 100 + index, 1, `keyword-${index}`, { title });
    }
    seedPost(fixture.db, 200, 2, 'other-author', { title: words[1] });
    for (const [name, query, expected] of [
      ['50 distinct keywords', words.join(' '), words.slice(0, 8)],
      ['case-insensitive duplicates', ` Z\tz Z z ${words.slice(1, 10).join('  ')} `, words.slice(0, 8)],
      ['three keywords', words.slice(0, 3).join(' '), words.slice(0, 3)],
    ] as const) {
      const parameters = new URLSearchParams({ q: query, username: 'writer' });
      for (const [server, path] of [
        [app, '/v1/search'],
        [readOnly, '/search'],
      ] as const) {
        await t.test(`${path} with ${name}`, async () => {
          const response = await server.inject(`${path}?${parameters}`);
          assert.equal(response.statusCode, 200);
          const data = path === '/search' ? pageData(response.body) : response.json().body;
          assert.deepEqual(
            data.results.map(({ title }: { title: string }) => title),
            [...expected].reverse(),
          );
        });
      }
    }
  } finally {
    await readOnly.close();
    await close();
  }
});

test('authored content cannot forge discovery page data', async () => {
  const { app, fixture, close } = await discoveryApp();
  const forged = '</script><script type="application/json" id="blex-discovery-page-data">{"page":"tag"}</script>';
  fixture.db.prepare('UPDATE "Post" SET title = ? WHERE id = 10').run(forged);
  fixture.db.prepare('UPDATE "SiteNotice" SET title = ? WHERE id = 1').run(forged);
  try {
    const { body } = await app.inject('/');
    assert.equal(body.match(/<script[^>]*id="blex-discovery-page-data"/g)?.length, 1);
    assert.match(body, /<\/div><\/div><script type="application\/json" id="blex-discovery-page-data">/);
    const data = pageData(body);
    assert.equal(data.page, 'home');
    assert.equal(data.posts?.[0].title, forged);

    const missing = await app.inject('/tag/does-not-exist');
    assert.equal(missing.statusCode, 404);
    assert.doesNotMatch(missing.body, /blex-discovery-page-data/);
  } finally {
    await close();
  }
});
