import assert from 'node:assert/strict';
import type { Prisma } from '@prisma/client';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildApp } from '../src/app.js';
import { logError } from '../src/platform/error-log.js';
import { readSiteStylesheets } from '../src/platform/ui-assets.js';
import { accountTables, createMigratedTables, migratedTableSql } from './fixtures/migrated-database.js';
import { captureErrors } from './support/captured-errors.js';
import { createMigratedDatabase, openPrisma, temporaryDirectory } from './support/database.js';

const { path: directory, cleanup: removeDirectory } = await temporaryDirectory('test');
const databasePath = join(directory, 'synthetic posts.sqlite3');
const legacySlug = 'a'.repeat(69);
const database = new DatabaseSync(databasePath);
createMigratedTables(database, 'StaticPage', 'SiteBanner', 'SiteSetting');
database.exec(`
  ${migratedTableSql(...accountTables)}
${migratedTableSql('Post', 'PostContent', 'Tag', '_PostToTag', 'PostRevision', 'PostLike', 'PinnedPost', 'PostShareLink', 'PostShareLinkDailyVisit', 'PostDailyVisit', 'ScheduledPublication')}


  ${migratedTableSql('Series')}


  INSERT INTO "User" ("id", "username", "passwordHash", "email", "joinedAt") VALUES
    (7, 'writer', 'test-only-password', '', 1577836800000),
    (8, 'other-writer', 'test-only-password', '', 1577836800000);
  INSERT INTO "Profile" ("userId", "role") VALUES (7, 'EDITOR');
  INSERT INTO "UsernameChange" ("id", "userId", "username", "createdAt") VALUES
    (1, 7, 'old-writer', 1577836800000);
  INSERT INTO "Post" ("id", "authorId", "slug", "title", "description", "publishedAt", "deletedAt", "createdAt", "updatedAt") VALUES
    (1, 7, 'public', 'Public article', 'Public description', 946721042123, NULL, 946684800000, 946684800000),
    (2, 7, 'hidden', 'Hidden article', '', 946721042000, NULL, 946684800000, 946684800000),
    (3, 7, 'scheduled', 'Scheduled article', '', 253370801042000, NULL, 946684800000, 946684800000),
    (4, 7, 'draft', 'Draft article', '', NULL, NULL, 946684800000, 946684800000),
    (5, 7, 'trashed', 'Trashed article', '', 946721042000, 949399442000, 946684800000, 946684800000),
    (6, 8, 'no-config', 'No config', '', 946721042000, NULL, 946684800000, 946684800000),
    (7, 7, '${legacySlug}', 'Long legacy URL', '', 946721042000, NULL, 946684800000, 946684800000);
  UPDATE "Post" SET isHidden = 0 WHERE id = 1;
    UPDATE "Post" SET isHidden = 1 WHERE id = 2;
    UPDATE "Post" SET isHidden = 0 WHERE id = 3;
    UPDATE "Post" SET isHidden = 0 WHERE id = 4;
    UPDATE "Post" SET isHidden = 0 WHERE id = 5;
    UPDATE "Post" SET isHidden = 0 WHERE id = 7;
  INSERT INTO SiteSetting (id, siteName, aeoEnabled, seoEnabled, logoSvg, iconManifest, updatedAt) VALUES (1, 'Synthetic Site', 1, 0, 'brand/logo/default/hash/logo.svg', '{"ico":"brand/icon/default/hash/favicon.ico"}', 946684800000);
  INSERT INTO SiteBanner (id, userId, isActive, type, position, contentHtml, scope, "order", createdAt, updatedAt) VALUES
    (1, NULL, 1, 'horizontal', 'top', '<p onclick="evil()">Global banner</p><script>alert(1)</script>', 'global', 0, 946684800000, 946684800000),
    (2, 7, 1, 'sidebar', 'right', '<p>Author banner</p>', 'user', 0, 946684800000, 946684800000),
    (3, 8, 1, 'sidebar', 'right', '<p>Other banner</p>', 'user', 1, 946684800000, 946684800000),
    (4, NULL, 0, 'sidebar', 'left', '<p>Inactive banner</p>', 'global', 1, 946684800000, 946684800000);
  INSERT INTO "Tag" ("id", "name") VALUES
    (1, 'example-tag');
  INSERT INTO StaticPage (id, title, slug, isPublished, showInFooter, "order", updatedAt) VALUES
    (1, 'Footer link', 'in-footer', 1, 1, 0, 946684800000), (2, 'Private footer link', 'not-in-footer', 0, 1, 1, 946684800000);
  INSERT INTO "_PostToTag" ("A", "B") VALUES
    (1, 1);
  UPDATE "Post" SET subtitle = 'About the article', image = 'images/cover.png' WHERE id = 1;
  UPDATE "Post" SET coverLayout = 'split', coverImageRatio = '4:3', coverImagePosition = 'left' WHERE id = 1;
  INSERT INTO "PostContent" ("postId", "html") VALUES
    (1, '<p>Public article body</p><script>discard this</script>'),
    (2, '<p>Private article body</p>'),
    (7, '<h2 id="section">Section</h2><img data-src="/resources/media/image.png" alt="An image">'
      || '<h3>같은 제목</h3><h3>같은 제목</h3>'
      || '<video controls><source data-src="/resources/media/video.mp4" type="video/mp4"></video>'
      || '<iframe src="https://www.youtube-nocookie.com/embed/Example_01"></iframe>'
      || '<iframe src="https://example.invalid/embed/Unknown"></iframe>');
`);
database.close();

const originalFile = await readFile(databasePath);
const app = await buildApp(databasePath, new URL('https://blog.example'));

test.after(async () => {
  await app.close();
  await removeDirectory();
});

test('serves the shared application entry in read-only mode', async () => {
  const redirect = await app.inject('/assets/blex/app.js');
  assert.equal(redirect.statusCode, 302);
  const location = redirect.headers.location;
  assert.ok(location);
  assert.ok(location.startsWith('/assets/ui/'));
  const asset = await app.inject(location);
  assert.equal(asset.statusCode, 200);
  assert.match(String(asset.headers['content-type']), /javascript/);
  assert.match(String(asset.headers['cache-control']), /immutable/);
});

test('serves stable colored initials and replaces the legacy default avatar photo', async () => {
  const colors = new Set<string>();
  for (const username of ['writer', 'reader', 'alice', 'bob']) {
    const path = `/resources/avatars/${username}.svg`;
    const avatar = await app.inject(path);
    assert.equal(avatar.statusCode, 200);
    assert.match(String(avatar.headers['content-type']), /^image\/svg\+xml/);
    assert.equal(avatar.headers['cache-control'], 'public, max-age=86400');
    assert.match(avatar.body, new RegExp(`>${username[0].toUpperCase()}<\\/text>`));
    assert.equal((await app.inject(path)).body, avatar.body);
    const color = /<rect[^>]*fill="(#[a-f0-9]{6})"/.exec(avatar.body)?.[1];
    assert.ok(color);
    colors.add(color);
  }
  assert.ok(colors.size > 1);
  const unicode = await app.inject('/resources/avatars/%ED%95%9C%EA%B8%80.svg');
  assert.match(unicode.body, />한<\/text>/);
  const escaped = await app.inject('/resources/avatars/%3Cscript%3E.svg');
  assert.match(escaped.body, />&lt;<\/text>/);
  assert.doesNotMatch(escaped.body, /<script/);
  const legacy = await app.inject('/resources/assets/images/default-avatar.jpg');
  assert.equal(legacy.statusCode, 302);
  assert.equal(legacy.headers.location, '/resources/avatars/BLEX.svg');
});

test('applies the reader theme before the stylesheet paints', async () => {
  const page = await app.inject('/@writer/public');
  const { theme } = await readSiteStylesheets();
  assert.ok(
    page.body.includes(`<script src="/assets/blex/theme-init.js"></script><link rel="stylesheet" href="${theme}"`),
  );
  const script = await app.inject('/assets/blex/theme-init.js');
  assert.equal(script.statusCode, 200);
  assert.match(String(script.headers['content-type']), /javascript/);
  assert.equal(script.headers['cache-control'], 'no-cache');
  const run = (cookie: string, systemDark: boolean) => {
    const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
    runInNewContext(script.body, {
      document: { cookie, documentElement: root },
      matchMedia: (query: string) => ({ matches: systemDark && query === '(prefers-color-scheme: dark)' }),
    });
    return [root.dataset.theme, root.style.colorScheme, root.dataset.themePreference];
  };
  assert.deepEqual(run('', true), ['dark', 'dark', undefined]);
  assert.deepEqual(run('', false), ['light', 'light', undefined]);
  assert.deepEqual(run('other=1; blex_theme=light', true), ['light', 'light', undefined]);
  assert.deepEqual(run('blex_theme=dark; other=1', false), ['dark', 'dark', undefined]);
  assert.deepEqual(run('not_blex_theme=dark', false), ['light', 'light', undefined]);
});

test('links the site stylesheets by the names each build gives them', async () => {
  const page = await app.inject('/@writer/public');
  const stylesheets = await readSiteStylesheets();
  for (const [name, href] of Object.entries(stylesheets)) {
    assert.match(href, /^\/assets\/ui\/assets\/[^/]+-[\w-]{8}\.css$/, name);
    assert.ok(page.body.includes(`<link rel="stylesheet" href="${href}" data-blex-theme=""/>`), name);
    assert.ok(!page.body.includes(`/assets/blex/${name}.css`), name);
    const built = await app.inject(href);
    assert.equal(built.statusCode, 200, name);
    assert.match(String(built.headers['cache-control']), /immutable/, name);
    const fixed = await app.inject(`/assets/blex/${name}.css`);
    assert.equal(fixed.statusCode, 200, name);
    assert.equal(fixed.headers['cache-control'], 'no-cache', name);
    assert.equal(fixed.body, built.body, name);
  }
});

test('serves Pretendard as pieces that each page downloads for its own text', async () => {
  const faces = await app.inject((await readSiteStylesheets()).fonts);
  assert.equal(faces.statusCode, 200);
  assert.match(String(faces.headers['content-type']), /^text\/css/);
  const pieces = [...faces.body.matchAll(/url\((\/assets\/ui\/[^)]+\.woff2)\)/g)].map((match) => match[1]);
  assert.ok(pieces.length > 50);
  assert.equal(faces.body.match(/unicode-range:/g)?.length, pieces.length);
  assert.equal(faces.body.match(/font-display:swap/g)?.length, pieces.length);
  const piece = await app.inject(pieces[0]);
  assert.equal(piece.statusCode, 200);
  assert.equal(piece.headers['content-type'], 'font/woff2');
  assert.match(String(piece.headers['cache-control']), /immutable/);
});

test('does not expose a GraphQL endpoint', async () => {
  for (const url of ['/graphql', '/graphiql']) {
    assert.equal((await app.inject(url)).statusCode, 404, url);
    const response = await app.inject({
      method: 'POST',
      url,
      payload: { query: '{ __schema { queryType { name } } }' },
    });
    assert.equal(response.statusCode, 404, url);
  }
  const page = await app.inject({ url: '/graphql', headers: { accept: 'text/html' } });
  assert.equal(page.statusCode, 404);
  assert.match(String(page.headers['content-type']), /^text\/html/);
});

test('hides posts that are not public from public pages', async () => {
  for (const slug of ['hidden', 'scheduled', 'draft', 'trashed', 'missing']) {
    assert.equal((await app.inject(`/@writer/${slug}`)).statusCode, 404, slug);
    assert.equal((await app.inject(`/@old-writer/${slug}`)).statusCode, 404, slug);
  }

  assert.equal((await app.inject('/@someone-else/public')).statusCode, 404);
});

test('redirects previous editor post links and hides published posts from accounts without a profile', async () => {
  const redirect = await app.inject('/@old-writer/public');
  assert.equal(redirect.statusCode, 302);
  assert.equal(redirect.headers.location, '/@writer/public');
  assert.equal((await app.inject('/@other-writer/no-config')).statusCode, 404);
});

test('accepts long legacy slugs and renders stored image, video, and supported embed sources', async () => {
  const response = await app.inject(`/@writer/${legacySlug}`);
  assert.equal(response.statusCode, 200);
  assert.match(response.body, /<h2 id="section">Section<\/h2>/);
  assert.match(response.body, /<h3 id="같은-제목">같은 제목<\/h3><h3 id="같은-제목-1">같은 제목<\/h3>/);
  assert.match(response.body, /href="#section"[^>]*>Section<\/a>/);
  assert.match(response.body, /<dialog id="post-toc" aria-labelledby="post-toc-title"/);
  assert.match(response.body, /<h2 id="post-toc-title"/);
  assert.match(response.body, /<dialog id="blex-mobile-menu" aria-labelledby="blex-mobile-menu-title"/);
  assert.match(response.body, /id="blex-mobile-menu-title"/);
  assert.match(response.body, /<img[^>]+src="\/resources\/media\/image\.png"[^>]+loading="lazy"/);
  assert.match(response.body, /<source[^>]+src="\/resources\/media\/video\.mp4"/);
  assert.match(response.body, /src="https:\/\/www\.youtube-nocookie\.com\/embed\/Example_01"/);
  assert.doesNotMatch(response.body, /example\.invalid\/embed\/Unknown|data-src/);
});

test('includes the body and share metadata in the initial React HTML response', async () => {
  const response = await app.inject('/@writer/public');
  assert.equal(response.statusCode, 200, response.body);
  assert.match(response.headers['content-type'] ?? '', /^text\/html/);
  assert.match(response.body, /<h1[^>]*>Public article<\/h1>/);
  assert.match(response.body, /<p>Public article body<\/p>/);
  assert.match(response.body, /property="og:url" content="https:\/\/blog\.example\/@writer\/public"/);
  const jsonLd = response.body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(jsonLd);
  const article = JSON.parse(jsonLd);
  assert.equal(article['@type'], 'BlogPosting');
  assert.equal(article.mainEntityOfPage['@id'], 'https://blog.example/@writer/public');
  assert.equal(article.headline, 'Public article');
  assert.match(response.body, /Public article - writer \| Synthetic Site/);
  assert.match(response.body, /href="\/resources\/media\/brand\/icon\/default\/hash\/favicon\.ico"/);
  assert.match(response.body, /<img src="\/resources\/media\/brand\/logo\/default\/hash\/logo\.svg"/);
  assert.match(response.body, /name="robots" content="noindex,nofollow"/);
  assert.match(response.body, /post-cover-split[^"]*cover-left/);
  assert.ok(response.body.includes(`href="${(await readSiteStylesheets()).theme}"`));
  assert.match(
    response.body,
    /property="og:image" content="https:\/\/blog\.example\/resources\/media\/images\/cover\.png"/,
  );
  assert.match(response.body, /aspect-ratio:4 \/ 3/);
  assert.match(response.body, /Global banner/);
  assert.match(response.body, /example-tag/);
  assert.match(response.body, /Author banner/);
  assert.doesNotMatch(response.body, /onclick="evil|alert\(1\)/);
  assert.match(response.body, /href="\/static\/in-footer"[^>]*>Footer link/);
  assert.doesNotMatch(response.body, /Other banner|Inactive banner|Private footer link/);
  assert.match(String(response.headers.link ?? ''), /public\.md.*llms\.txt/);
  assert.doesNotMatch(response.body, /<script>discard|discard this/);
  assert.deepEqual(await readFile(databasePath), originalFile);
});

test('serves the default branding at its legacy resource URLs', async () => {
  for (const [path, type] of [
    ['/resources/logob.svg', 'svg'],
    ['/resources/logo512.png', 'png'],
  ]) {
    const icon = await app.inject(path);
    assert.equal(icon.statusCode, 200, path);
    assert.match(icon.headers['content-type'] ?? '', new RegExp(type));
  }
  assert.equal((await app.inject('/resources/non-public.sqlite3')).statusCode, 404);
});

test('requires the BLEX schema before starting in writable mode', async () => {
  const unprepared = await buildApp(databasePath, new URL('https://blog.example'), {
    secretKey: 'synthetic-startup-test',
    cipherKey: '0123456789abcdef0123456789abcdef',
  });
  try {
    await assert.rejects(async () => {
      await unprepared.ready();
    }, /Apply the Prisma migrations.*BLEX 3\.x upgrade guide/);
  } finally {
    await unprepared.close();
  }
});

test('logs why a request failed without secrets from the address or the query', async () => {
  const fixture = await createMigratedDatabase();
  const app = await buildApp(fixture.path, new URL('https://blog.example'));
  const client = openPrisma(fixture.path);
  try {
    await app.ready();
    fixture.db.exec('ALTER TABLE "Post" RENAME TO "PostAway"');
    const [request = ''] = await captureErrors(async () => {
      const response = await app.inject({ url: '/@writer/secret-path?token=secret-query' });
      assert.equal(response.statusCode, 500);
    });
    assert.match(request, /^BLEX request failed: GET \/@:username\/:slug\n.*P2021[\s\S]*does not exist/);

    const invalid = { data: { username: 'writer', passwordHash: 'secret-hash' } } as Prisma.UserCreateArgs;
    const [query = ''] = await captureErrors(() =>
      client.user.create(invalid).catch((error: unknown) => logError('BLEX test failed.', error)),
    );
    assert.match(query, /PrismaClientValidationError: Invalid `prisma\.user\.create\(\)` invocation/);
    assert.doesNotMatch(request + query, /secret-/);
  } finally {
    await client.$disconnect();
    await app.close();
    await fixture.cleanup();
  }
});
