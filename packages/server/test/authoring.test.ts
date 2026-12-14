import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Fastify from 'fastify';
import test from 'node:test';
import { processScheduledPublications } from '../src/features/notifications/model.js';
import { PostValidationError, registerAuthoring, updateAuthorPost } from '../src/features/posts/authoring/index.js';
import { markdownToHtml } from '../src/features/posts/authoring/markdown.js';
import { descriptionFromHtml } from '../src/features/posts/services/post-content.js';
import { accountTables, createMigratedTables, migratedTableSql, prismaDate } from './fixtures/migrated-database.js';
import { openPrisma, temporaryDirectory } from './support/database.js';

const { path: directory, cleanup: removeDirectory } = await temporaryDirectory('authoring');
const databasePath = join(directory, 'synthetic authoring.sqlite3');
const database = new DatabaseSync(databasePath);
createMigratedTables(
  database,
  'FormTemplate',
  'StaticPage',
  'SiteBanner',
  'UploadedImage',
  'IntegrationSetting',
  'SiteSetting',
  'Notification',
  'NotificationDelivery',
  'TelegramConnection',
  'WebhookChannel',
  'WebhookDelivery',
);
const now = new Date().toISOString().replace('T', ' ').replace('Z', '');
const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString().replace('T', ' ').replace('Z', '');
const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString().replace('T', ' ').replace('Z', '');
database.exec(`
  ${migratedTableSql(...accountTables)}
  ${migratedTableSql('Series')}
${migratedTableSql('Post', 'PostImageReference', 'PostContent', 'Tag', '_PostToTag', 'PostRevision', 'PostLike', 'PinnedPost', 'PostShareLink', 'PostShareLinkDailyVisit', 'PostDailyVisit', 'ScheduledPublication')}






  ${migratedTableSql('Comment', 'CommentLike')}
  ${migratedTableSql('AuthorSubscription')}




  INSERT INTO "User" ("id", "username", "name", "isActive", "email", "passwordHash", "joinedAt") VALUES
    (1, 'writer', 'Writer', 1, '', '', 1577836800000),
    (2, 'other-writer', 'Other Writer', 1, '', '', 1577836800000),
    (3, 'reader', 'Reader', 1, '', '', 1577836800000),
    (4, 'inactive', 'Inactive', 0, '', '', 1577836800000);
  INSERT INTO "Profile" ("userId", "avatar", "role") VALUES
    (1, 'writer.png', 'EDITOR'),
    (2, '', 'EDITOR'),
    (3, '', 'READER'),
    (4, '', 'EDITOR');
  INSERT INTO "Series" ("id", "order", "descriptionMarkdown", "descriptionHtml", "isHidden", "slug", "layout", "createdAt", "updatedAt", "ownerId", "name") VALUES
    (1, 1, '', '', 0, 'learning', '', ${prismaDate(now)}, ${prismaDate(now)}, 1, 'Learning'),
    (2, 1, '', '', 0, 'other-series', '', ${prismaDate(now)}, ${prismaDate(now)}, 2, 'Other series');
  INSERT INTO FormTemplate (id, title, content, createdAt, updatedAt, userId) VALUES
    (1, 'Short form', '# Template body', ${Date.now()}, ${Date.now()}, 1),
    (2, 'Another writer form', 'Private form body', ${Date.now()}, ${Date.now()}, 2);
  INSERT INTO UploadedImage (id, key, path, size, userId) VALUES
    (1, 'cover-hash', 'images/content/2026/11/21/cover-test.jpg', 12, 1);
  INSERT INTO "Post" ("id", "title", "subtitle", "slug", "image", "imageHash", "readTime", "createdAt", "updatedAt", "authorId", "seriesId", "description", "publishedAt", "deletedAt") VALUES
    (1, 'Existing', 'Existing subtitle', 'existing', '', '', 2, ${prismaDate(now)}, ${prismaDate(now)}, 1, 1, 'Existing description', ${prismaDate(now)}, NULL),
    (2, 'Draft note', '', 'draft-note', '', '', 1, ${prismaDate(now)}, ${prismaDate(now)}, 1, 1, '', NULL, NULL),
    (3, 'Scheduled', '', 'scheduled', '', '', 1, ${prismaDate(now)}, ${prismaDate(now)}, 1, NULL, '', 4070908800000, NULL),
    (4, 'Hidden', '', 'hidden-post', '', '', 1, ${prismaDate(now)}, ${prismaDate(now)}, 1, NULL, '', ${prismaDate(now)}, NULL),
    (5, 'Elapsed schedule', '', 'trashed-schedule', '', '', 1, ${prismaDate(now)}, ${prismaDate(now)}, 1, NULL, '', ${prismaDate(oneHourAgo)}, ${prismaDate(twoHoursAgo)});
  INSERT INTO "PostContent" ("postId", "html") VALUES
    (1, '<h2>Existing content</h2><p>Do not lose this.</p>'),
    (2, '<p>Draft starts here.</p>'),
    (3, '<p>Scheduled content.</p>'),
    (4, '<p>Hidden content.</p>'),
    (5, '<p>Elapsed schedule content.</p>');
  INSERT INTO "PostRevision" (id, postId, actorId, restoredFromId, title, subtitle, content, contentExcerpt, description, tags, sourceUpdatedAt, type, createdAt) VALUES
    (1, 1, 1, NULL, 'Old version', 'Old subtitle', '<p>Old body</p>', 'Old body', 'Old description', '["oldtag"]', ${prismaDate('2020-01-02 03:04:05.123456')}, 'edit', ${prismaDate('2020-01-02 03:04:05.123456')}),
    (2, 1, NULL, NULL, '_NO_CHANGED_', '', '_NO_CHANGED_', '', '', '[]', NULL, 'legacy', ${prismaDate('2021-01-02 03:04:05.000000')});
  UPDATE "Post" SET isHidden = 0, isAdvertised = 0, commentsBlocked = 1, coverLayout = 'split', coverImagePosition = 'left', coverImageRatio = '4:3' WHERE id = 1;
    UPDATE "Post" SET isHidden = 0, isAdvertised = 0, commentsBlocked = 0, coverLayout = 'default', coverImagePosition = 'right', coverImageRatio = 'auto' WHERE id = 2;
    UPDATE "Post" SET isHidden = 0, isAdvertised = 0, commentsBlocked = 0, coverLayout = 'default', coverImagePosition = 'right', coverImageRatio = 'auto' WHERE id = 3;
    UPDATE "Post" SET isHidden = 1, isAdvertised = 0, commentsBlocked = 0, coverLayout = 'default', coverImagePosition = 'right', coverImageRatio = 'auto' WHERE id = 4;
    UPDATE "Post" SET isHidden = 1, isAdvertised = 0, commentsBlocked = 0, coverLayout = 'default', coverImagePosition = 'right', coverImageRatio = 'auto' WHERE id = 5;
  INSERT INTO "Tag" ("id", "name") VALUES
    (1, 'legacy-tag');
  INSERT INTO "_PostToTag" ("A", "B") VALUES
    (1, 1);
  INSERT INTO "PostLike" ("createdAt", "postId", "userId") VALUES
    (${prismaDate(now)}, 1, 3);
  INSERT INTO "Comment" ("id", "markdown", "html", "isEdited", "isHearted", "createdAt", "authorId", "postId", "parentId") VALUES
    (1, 'hello', '<p>hello</p>', 0, 0, ${prismaDate(now)}, 3, 1, NULL);
  INSERT INTO "AuthorSubscription" ("id", "subscriberId", "authorId", "createdAt") VALUES
    (1, 3, 1, ${prismaDate(now)});
  INSERT INTO "ScheduledPublication" VALUES (3, '2099-01-01 00:00:00.000000');
`);
database.close();

const db = openPrisma(databasePath);
const app = Fastify();
registerAuthoring(app, db, {
  siteUrl: new URL('https://blog.example'),
  currentUser: async (request) => {
    const rawId = request.headers['x-user-id'];
    const id = Number(Array.isArray(rawId) ? rawId[0] : rawId);
    if (!Number.isSafeInteger(id) || id < 1) return null;
    const rows = await db.$queryRaw<Array<{ username: string }>>`
      SELECT username FROM "User" WHERE id = ${id} LIMIT 1
    `;
    return rows[0] ? { id, username: rows[0].username } : null;
  },
  validateCsrf: (request) => request.headers['x-test-csrf'] === 'good',
});
await app.ready();

test.after(async () => {
  await app.close();
  await db.$disconnect();
  await removeDirectory();
});

const writerHeaders = { 'x-user-id': '1', 'x-test-csrf': 'good', cookie: 'csrftoken=good' };

test('renders only same-site uploaded MP4 and WebM links as video embeds', () => {
  const mp4 = markdownToHtml('![A short clip](/resources/media/images/content/2026/11/21/clip.mp4)');
  assert.match(mp4, /<video[^>]*controls[^>]*>/);
  assert.match(mp4, /<source src="\/resources\/media\/images\/content\/2026\/11\/21\/clip\.mp4" type="video\/mp4"/);
  assert.match(mp4, /<figcaption>A short clip<\/figcaption>/);
  assert.doesNotMatch(mp4, /<p><\/p>/);
  const webm = markdownToHtml('![](/resources/media/images/content/2026/11/21/clip.webm)');
  assert.match(webm, /type="video\/webm"/);
  assert.doesNotMatch(markdownToHtml('![remote](https://media.example/clip.mp4)'), /<video/);
  assert.doesNotMatch(markdownToHtml('![traversal](/resources/media/%2e%2e/private/clip.mp4)'), /<video/);
});

test('gates editor URLs, rejects a bad cover without saving, and serves draft-only previews', async () => {
  const unauthorized = await app.inject({ url: '/write', headers: { 'x-user-id': '3' } });
  assert.equal(unauthorized.statusCode, 302);
  assert.equal(unauthorized.headers.location, '/');
  const anonymous = await app.inject('/write');
  assert.equal(anonymous.statusCode, 302);
  assert.equal(anonymous.headers.location, '/login');

  assert.equal((await app.inject({ url: '/@writer/existing/edit', headers: { 'x-user-id': '2' } })).statusCode, 404);

  const editFields = {
    title: 'Existing',
    url: 'existing',
    subtitle: 'Existing subtitle',
    metaDescription: 'Existing description',
    contentHtml: '<h2>Existing content</h2><p>Do not lose this.</p>',
    coverLayout: 'split',
    coverImagePosition: 'left',
    coverImageRatio: '4:3',
    blockComment: 'false',
  };
  const boundary = 'blexboundary';
  const editHeaders = { ...writerHeaders, 'content-type': `multipart/form-data; boundary=${boundary}` };
  const editorForm = (fields: Record<string, string>) =>
    `${Object.entries(fields)
      .map(([name, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)
      .join('')}--${boundary}--\r\n`;
  const metadataEdit = await app.inject({
    method: 'POST',
    url: '/v1/users/@writer/posts/existing',
    headers: editHeaders,
    payload: editorForm({ ...editFields, coverImageUrl: '/resources/media/images/content/2026/11/21/cover-test.jpg' }),
  });
  assert.equal(metadataEdit.json().status, 'DONE', metadataEdit.body);
  const unchangedBody = await db.$queryRaw<Array<{ html: string }>>`
    SELECT html FROM "PostContent" WHERE postId = 1
  `;
  assert.equal(unchangedBody[0]?.html, '<h2>Existing content</h2><p>Do not lose this.</p>');
  const selectedCover = await db.$queryRaw<Array<{ image: string }>>`
    SELECT image FROM "Post" WHERE id = 1
  `;
  assert.equal(selectedCover[0]?.image, 'images/content/2026/11/21/cover-test.jpg');

  const rejectedCover = await app.inject({
    method: 'POST',
    url: '/v1/users/@writer/posts/existing',
    headers: editHeaders,
    payload: editorForm({ ...editFields, title: 'Must not save', coverImageUrl: 'https://external.example/cover.jpg' }),
  });
  assert.deepEqual([rejectedCover.statusCode, rejectedCover.json().status], [200, 'ERROR']);
  const afterRejectedCover = await db.$queryRaw<
    Array<{ title: string; image: string }>
  >`SELECT title, image FROM "Post" WHERE id = 1`;
  assert.deepEqual(afterRejectedCover[0], { title: 'Existing', image: 'images/content/2026/11/21/cover-test.jpg' });
  const removeCover = await app.inject({
    method: 'POST',
    url: '/v1/users/@writer/posts/existing',
    headers: editHeaders,
    payload: editorForm({ ...editFields, removeCoverImage: 'on' }),
  });
  assert.equal(removeCover.json().status, 'DONE', removeCover.body);
  const removedCover = await db.$queryRaw<Array<{ image: string }>>`SELECT image FROM "Post" WHERE id = 1`;
  assert.equal(removedCover[0]?.image, '');

  const preview = await app.inject({ url: '/write/preview/draft-note', headers: writerHeaders });
  assert.equal(preview.statusCode, 200, preview.body);
  assert.match(preview.body, /Draft starts here/);
  assert.match(preview.body, /noindex,nofollow/);
  assert.equal((await app.inject({ url: '/write/preview/scheduled', headers: writerHeaders })).statusCode, 404);
  assert.equal((await app.inject({ url: '/write/preview/draft-note', headers: { 'x-user-id': '2' } })).statusCode, 404);
});

test('creates a published Markdown post with config, content, tags and series', async () => {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      title: 'Markdown launch',
      url: 'hello-world',
      subtitle: 'A small subtitle',
      metaDescription: 'A saved description',
      textMd: '# Hello\n\nThis is **bold**.\n\n<script>bad()</script>',
      contentType: 'markdown',
      tag: 'TypeScript, Python',
      series: 'learning',
      blockComment: 'false',
      coverLayout: 'split',
      coverImagePosition: 'left',
      coverImageRatio: '4:3',
    }).toString(),
  });
  assert.equal(response.json().status, 'DONE');
  assert.equal(response.json().body.url, 'hello-world');
  assert.ok(Number.isFinite(Date.parse(response.json().body.updatedDate)));

  const post = await db.$queryRaw<
    Array<{ id: number; publishedDate: string; seriesId: number; title: string; readTime: number }>
  >`
    SELECT id, publishedAt AS publishedDate, seriesId, title, readTime
    FROM "Post" WHERE slug = 'hello-world'
  `;
  assert.ok(post[0]);
  assert.equal(post[0].title, 'Markdown launch');
  assert.ok(post[0]?.publishedDate);
  assert.equal(post[0]?.seriesId, 1);
  assert.equal(post[0]?.readTime, 1);
  const content = await db.$queryRaw<Array<{ html: string }>>`
    SELECT html FROM "PostContent" WHERE postId = ${post[0].id}
  `;
  assert.ok(content[0]);
  assert.match(content[0].html, /<h2 id="hello">Hello<\/h2>/);
  assert.match(content[0].html, /<strong>bold<\/strong>/);
  assert.doesNotMatch(content[0].html, /<script/i);
  assert.match(content[0].html, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  const config = await db.$queryRaw<
    Array<{ hide: number | bigint; coverLayout: string; blockComment: number | bigint }>
  >`
    SELECT CAST(isHidden AS INTEGER) AS hide, coverLayout, CAST(commentsBlocked AS INTEGER) AS blockComment
    FROM "Post" WHERE id = ${post[0].id}
  `;
  assert.equal(Number(config[0]?.hide), 0);
  assert.equal(config[0]?.coverLayout, 'split');
  assert.equal(Number(config[0]?.blockComment), 0);
  const tags = await db.$queryRaw<Array<{ value: string }>>`
    SELECT tag.name AS value FROM "Tag" AS tag JOIN "_PostToTag" AS link ON link.B = tag.id WHERE link.A = ${post[0].id} ORDER BY tag.name
  `;
  assert.deepEqual(
    tags.map((tag) => tag.value),
    ['python', 'typescript'],
  );
  const notices = () => db.notification.count({ where: { url: '/@writer/hello-world' } });
  assert.equal(await notices(), 0);
  await processScheduledPublications(db);
  assert.equal(await notices(), 1);
});

test('creates and reschedules future posts from an ISO reservedDate', async () => {
  const initialAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const create = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      title: 'Scheduled through editor',
      url: 'scheduled-through-editor',
      textMd: '# Ready later',
      contentType: 'markdown',
      reservedDate: initialAt,
    }).toString(),
  });
  assert.equal(create.json().status, 'DONE', create.body);
  const created = await db.$queryRaw<Array<{ id: number; published: string }>>`
    SELECT id, publishedAt AS published FROM "Post" WHERE slug = 'scheduled-through-editor'
  `;
  assert.ok(created[0]);
  assert.equal(Number(created[0].published), Date.parse(initialAt));
  const initialQueue = await db.$queryRaw<Array<{ date: string }>>`
    SELECT publishAt AS date FROM "ScheduledPublication" WHERE postId = ${created[0].id}
  `;
  assert.equal(Number(initialQueue[0]?.date), Number(created[0]?.published));

  const laterAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const reschedule = await app.inject({
    method: 'PUT',
    url: '/v1/users/@writer/posts/scheduled-through-editor?reservedDate=1',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { reservedDate: laterAt },
  });
  assert.equal(reschedule.json().status, 'DONE', reschedule.body);
  const queued = await db.$queryRaw<Array<{ date: string }>>`
    SELECT publishAt AS date FROM "ScheduledPublication" WHERE postId = ${created[0].id}
  `;
  assert.equal(Number(queued[0]?.date), Date.parse(laterAt));

  const hide = await app.inject({
    method: 'PUT',
    url: '/v1/users/@writer/posts/scheduled-through-editor?hide=1',
    headers: writerHeaders,
  });
  assert.equal(hide.json().body.isHide, true);
  const hiddenQueue = await db.scheduledPublication.findUniqueOrThrow({ where: { postId: created[0].id } });
  assert.equal(hiddenQueue.publishAt.toISOString(), laterAt);
  const unhide = await app.inject({
    method: 'PUT',
    url: '/v1/users/@writer/posts/scheduled-through-editor?hide=1',
    headers: writerHeaders,
  });
  assert.equal(unhide.json().body.isHide, false);
  assert.equal(await db.notification.count({ where: { url: '/@writer/scheduled-through-editor' } }), 0);
});

test('serves legacy create/edit/view contracts and keeps an existing post configuration intact', async () => {
  const deniedAnonymous = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { 'x-test-csrf': 'good' },
    payload: { title: 'No session' },
  });
  assert.equal(deniedAnonymous.statusCode, 404);
  const deniedReader = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { 'x-user-id': '3', 'x-test-csrf': 'good', 'content-type': 'application/json' },
    payload: { title: 'Reader post', textHtml: '# no', contentType: 'markdown' },
  });
  assert.equal(deniedReader.json().errorCode, 'error:RJ');
  const noCsrf = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { 'x-user-id': '1' },
    payload: { title: 'No CSRF' },
  });
  assert.equal(noCsrf.statusCode, 403);

  const created = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'API markdown', textHtml: '# API\n\nA `code` sample', contentType: 'markdown', tag: 'api,one' },
  });
  assert.equal(created.json().status, 'DONE', created.body);
  const apiUrl = created.json().body.url;
  const editMode = await app.inject({
    url: `/v1/users/@writer/posts/${apiUrl}?mode=edit`,
    headers: { 'x-user-id': '1' },
  });
  assert.equal(editMode.json().status, 'DONE');
  assert.match(editMode.json().body.contentHtml, /<h2 id="api">API<\/h2>/);
  assert.deepEqual(editMode.json().body.tags, ['api', 'one']);
  const view = await app.inject({ url: `/v1/users/@writer/posts/${apiUrl}?mode=view` });
  assert.equal(view.json().status, 'DONE');
  assert.equal(view.json().body.countLikes, 0);
  assert.match(view.json().body.renderedContent, /<code>code<\/code>/);
  const hiddenView = await app.inject({ url: '/v1/users/@writer/posts/hidden-post?mode=view' });
  assert.equal(hiddenView.statusCode, 404);
  const wrongOwner = await app.inject({
    url: `/v1/users/@writer/posts/${apiUrl}?mode=edit`,
    headers: { 'x-user-id': '2' },
  });
  assert.equal(wrongOwner.statusCode, 404);

  await db.post.updateMany({ where: { slug: apiUrl }, data: { coverLayout: 'split', commentsBlocked: true } });
  const edited = await app.inject({
    method: 'POST',
    url: `/v1/users/@writer/posts/${apiUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      title: 'API markdown updated',
      textHtml: '# Updated\n\n**new** body',
      contentType: 'markdown',
      tag: 'new_tag',
      series: 'learning',
      isHide: false,
      isAdvertise: false,
    },
  });
  assert.equal(edited.json().status, 'DONE');
  assert.equal(edited.json().body.url, apiUrl);
  assert.ok(Number.isFinite(Date.parse(edited.json().body.updatedDate)));
  const updatedPost = await db.$queryRaw<Array<{ title: string; seriesId: number | null }>>`
    SELECT title, seriesId AS seriesId FROM "Post" WHERE slug = ${apiUrl}
  `;
  assert.equal(updatedPost[0]?.title, 'API markdown updated');
  assert.equal(updatedPost[0]?.seriesId, 1);
  assert.deepEqual(
    await db.post.findFirstOrThrow({
      where: { slug: apiUrl },
      select: { coverLayout: true, commentsBlocked: true },
    }),
    { coverLayout: 'split', commentsBlocked: true },
  );
  const updatedContent = await db.$queryRaw<Array<{ html: string }>>`
    SELECT html FROM "PostContent" WHERE postId = (SELECT id FROM "Post" WHERE slug = ${apiUrl})
  `;
  assert.ok(updatedContent[0]);
  assert.match(updatedContent[0].html, /<strong>new<\/strong>/);
  const updatedTags = await db.$queryRaw<Array<{ value: string }>>`
    SELECT tag.name AS value FROM "Tag" AS tag JOIN "_PostToTag" AS link ON link.B = tag.id
    WHERE link.A = (SELECT id FROM "Post" WHERE slug = ${apiUrl}) ORDER BY tag.name
  `;
  assert.deepEqual(
    updatedTags.map((tag) => tag.value),
    ['new', 'tag'],
  );

  const hide = await app.inject({
    method: 'PUT',
    url: `/v1/users/@writer/posts/${apiUrl}?hide=hide`,
    headers: writerHeaders,
  });
  assert.deepEqual(hide.json().body, { isHide: true });
  assert.equal((await app.inject({ url: `/v1/users/@writer/posts/${apiUrl}?mode=view` })).statusCode, 404);
  const ownerView = await app.inject({
    url: `/v1/users/@writer/posts/${apiUrl}?mode=view`,
    headers: { 'x-user-id': '1' },
  });
  assert.equal(ownerView.statusCode, 200);
  const unhide = await app.inject({
    method: 'PUT',
    url: `/v1/users/@writer/posts/${apiUrl}?hide=hide`,
    headers: writerHeaders,
  });
  assert.deepEqual(unhide.json().body, { isHide: false });
});

test('serves settings management lists, filters and restores expired scheduled trash', async () => {
  await db.$executeRaw`INSERT INTO "Tag" (name) VALUES ('popular') ON CONFLICT(name) DO NOTHING`;
  const popular = await db.$queryRaw<Array<{ id: number }>>`SELECT id FROM "Tag" WHERE name = 'popular'`;
  assert.ok(popular[0]);
  await db.$executeRaw`INSERT INTO "_PostToTag" (A, B) VALUES (3, ${popular[0].id}), (4, ${popular[0].id})`;

  const published = await app.inject({ url: '/v1/setting/posts?order=title', headers: { 'x-user-id': '1' } });
  assert.equal(published.json().status, 'DONE', published.body);
  const titles = published.json().body.posts.map((post: { title: string }) => post.title);
  assert.ok(titles.includes('Existing') && titles.indexOf('Existing') < titles.indexOf('Hidden'));
  const hidden = await app.inject({ url: '/v1/setting/posts?visibility=hidden', headers: { 'x-user-id': '1' } });
  assert.deepEqual(
    hidden.json().body.posts.map((post: { url: string }) => post.url),
    ['hidden-post'],
  );
  const invalidOrder = await app.inject({ url: '/v1/setting/posts?order=unknown', headers: { 'x-user-id': '1' } });
  assert.equal(invalidOrder.statusCode, 404);
  const inheritedOrder = await app.inject({
    url: '/v1/setting/reserved-posts?order=__proto__',
    headers: { 'x-user-id': '1' },
  });
  assert.equal(inheritedOrder.statusCode, 404);

  const tagManagement = await app.inject({ url: '/v1/setting/tag', headers: { 'x-user-id': '1' } });
  assert.deepEqual(tagManagement.json().body.tags[0], { name: 'popular', count: 2 });
  assert.equal(tagManagement.json().body.username, 'writer');
  assert.equal((await app.inject('/v1/setting/tag')).json().errorCode, 'error:NL');
  assert.equal(
    (await app.inject({ url: '/v1/setting/tag', headers: { 'x-user-id': '3' } })).json().errorCode,
    'error:RJ',
  );

  const scheduled = await app.inject({ url: '/v1/setting/reserved-posts', headers: { 'x-user-id': '1' } });
  assert.ok(scheduled.json().body.posts.some((post: { url: string }) => post.url === 'scheduled'));
  const drafts = await app.inject({ url: '/v1/drafts', headers: { 'x-user-id': '1' } });
  assert.ok(drafts.json().body.drafts.some((draft: { url: string }) => draft.url === 'draft-note'));
  const trash = await app.inject({ url: '/v1/setting/trash-posts?page=1', headers: { 'x-user-id': '1' } });
  assert.equal(trash.json().status, 'DONE', trash.body);
  assert.equal(trash.json().body.posts[0].sourceStatus, 'scheduled');
  assert.equal(trash.json().body.posts[0].scheduleElapsed, true);
  assert.equal(trash.json().body.retention.mode, 'manual');

  const expectedDeletedDate = trash.json().body.posts[0].deletedDate;
  const stale = await app.inject({
    method: 'POST',
    url: '/v1/setting/trash-posts/trashed-schedule/restore',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedDeletedDate: '2001-01-01T00:00:00+00:00' },
  });
  assert.equal(stale.json().errorCode, 'error:RJ');
  const restore = await app.inject({
    method: 'POST',
    url: '/v1/setting/trash-posts/trashed-schedule/restore',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedDeletedDate },
  });
  assert.deepEqual(restore.json().body, { url: 'trashed-schedule', status: 'published', restored: true });
  const restored = await db.$queryRaw<Array<{ deletedDate: string | null; hide: number }>>`
    SELECT deletedAt AS deletedDate, CAST(isHidden AS INTEGER) AS hide FROM "Post" WHERE slug = 'trashed-schedule'
  `;
  assert.equal(restored[0]?.deletedDate, null);
  assert.equal(Number(restored[0]?.hide), 1);
});

test('pages revision history, restores with version checks, deletes revisions and builds timelapse frames', async () => {
  const base = '/v1/users/@writer/posts/existing/revisions';
  const oversizedId = '9'.repeat(40);
  const oversizedForm = new URLSearchParams({
    expectedUpdatedDate: '2026-01-01T00:00:00.000Z',
    confirmDelete: 'yes',
  }).toString();
  const oversizedResponses = await Promise.all([
    app.inject({ url: `${base}/${oversizedId}`, headers: { 'x-user-id': '1' } }),
    app.inject({ method: 'DELETE', url: `${base}/${oversizedId}`, headers: writerHeaders }),
    app.inject({
      method: 'POST',
      url: `${base}/${oversizedId}/restore`,
      headers: { ...writerHeaders, 'content-type': 'application/json' },
      payload: { expectedUpdatedDate: '2026-01-01T00:00:00.000Z' },
    }),
    app.inject({
      method: 'POST',
      url: `/@writer/existing/revisions/${oversizedId}/restore`,
      headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
      payload: oversizedForm,
    }),
    app.inject({
      method: 'POST',
      url: `/@writer/existing/revisions/${oversizedId}/delete`,
      headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
      payload: oversizedForm,
    }),
  ]);
  for (const response of oversizedResponses) assert.equal(response.statusCode, 404, response.body);

  const list = await app.inject({ url: base, headers: { 'x-user-id': '1' } });
  assert.equal(list.json().status, 'DONE', list.body);
  assert.deepEqual(list.json().body.pagination, { page: 1, limit: 20, totalCount: 2, lastPage: 1 });
  const summaries = list.json().body.revisions;
  assert.equal(summaries[0].changeType, 'legacy');
  assert.equal(summaries[0].canRestore, false);
  assert.equal(summaries[1].contentExcerpt, 'Old body');
  assert.equal(Object.hasOwn(summaries[0], 'contentHtml'), false);
  assert.equal((await app.inject({ url: base, headers: { 'x-user-id': '2' } })).statusCode, 404);
  assert.equal((await app.inject(base)).json().errorCode, 'error:NL');

  const detail = await app.inject({ url: `${base}/1`, headers: { 'x-user-id': '1' } });
  assert.equal(detail.json().body.revision.contentHtml, '<p>Old body</p>');
  assert.equal(detail.json().body.revision.contentText, 'Old body');
  const expected = list.json().body.currentUpdatedDate;
  const restored = await app.inject({
    method: 'POST',
    url: `${base}/1/restore`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedUpdatedDate: expected },
  });
  assert.equal(restored.json().body.restored, true, restored.body);
  const fields = await db.$queryRaw<Array<{ title: string; subtitle: string; description: string; html: string }>>`
    SELECT post.title, post.subtitle, post.description, content.html
      FROM "Post" AS post JOIN "PostContent" AS content ON content.postId = post.id
     WHERE post.id = 1
  `;
  assert.deepEqual(fields[0], {
    title: 'Old version',
    subtitle: 'Old subtitle',
    description: 'Old description',
    html: '<p>Old body</p>',
  });
  const restoredTags = await db.$queryRaw<Array<{ value: string }>>`
    SELECT tag.name AS value FROM "_PostToTag" AS link JOIN "Tag" AS tag ON tag.id = link.B WHERE link.A = 1
  `;
  assert.deepEqual(
    restoredTags.map((tag) => tag.value),
    ['oldtag'],
  );

  const stale = await app.inject({
    method: 'POST',
    url: `${base}/1/restore`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedUpdatedDate: expected },
  });
  assert.equal(stale.json().errorCode, 'error:CF');
  const legacyRestore = await app.inject({
    method: 'POST',
    url: `${base}/2/restore`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedUpdatedDate: restored.json().body.updatedDate },
  });
  assert.equal(legacyRestore.json().errorCode, 'error:RJ');

  const noChange = await app.inject({
    method: 'POST',
    url: `${base}/1/restore`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedUpdatedDate: restored.json().body.updatedDate },
  });
  assert.equal(noChange.json().body.restored, false);
  const timelapse = await app.inject({
    url: '/v1/users/@writer/posts/existing/timelapse',
    headers: { 'x-user-id': '1' },
  });
  assert.equal(timelapse.json().body.totalCount, 3);
  assert.deepEqual(
    timelapse.json().body.frames.map((frame: { title: string }) => frame.title),
    ['Old version', 'Existing', 'Old version'],
  );
  assert.equal(timelapse.json().body.frames.at(-1).stage, 'published');

  const removed = await app.inject({ method: 'DELETE', url: `${base}/1`, headers: writerHeaders });
  assert.deepEqual(removed.json().body, { revisionId: 1, deleted: true });
  assert.equal((await app.inject({ url: `${base}/1`, headers: { 'x-user-id': '1' } })).statusCode, 404);
});

test('serves owner-only revision and timelapse pages with restore and delete actions', async () => {
  const postPath = '/@writer/existing';
  const historyPath = `${postPath}/revisions`;
  const unauthorized = await app.inject({ url: historyPath, headers: { 'x-user-id': '2' } });
  assert.equal(unauthorized.statusCode, 404);
  assert.equal((await app.inject(historyPath)).headers.location, '/login');

  const history = await app.inject({ url: historyPath, headers: writerHeaders });
  assert.equal(history.statusCode, 200, history.body);
  assert.match(String(history.headers['x-robots-tag'] ?? ''), /noindex/);
  assert.match(history.body, /name="expectedUpdatedDate"/);
  assert.match(history.body, /confirmDelete/);

  const timeline = await app.inject({ url: `${postPath}/timelapse`, headers: writerHeaders });
  assert.equal(timeline.statusCode, 200, timeline.body);
  assert.match(timeline.body, /Existing/);
  assert.equal((await app.inject({ url: `${postPath}/timelapse`, headers: { 'x-user-id': '2' } })).statusCode, 404);

  const saved = await db.post.findUniqueOrThrow({
    where: { id: 1 },
    select: { content: { select: { html: true } } },
  });
  const { id: restoreId } = await db.postRevision.create({
    data: { postId: 1, type: 'restore', title: 'Existing', content: saved.content?.html ?? '', tags: [] },
    select: { id: true },
  });
  const staleDelete = await app.inject({
    method: 'POST',
    url: `${historyPath}/${restoreId}/delete`,
    headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      confirmDelete: 'yes',
      expectedUpdatedDate: '2001-01-01 00:00:00.000000',
    }).toString(),
  });
  assert.equal(staleDelete.statusCode, 303);
  assert.match(staleDelete.headers.location ?? '', /conflict=1/);

  const current = await db.post.findMany({ where: { id: 1 }, select: { updatedAt: true } });
  assert.ok(current[0]);
  const restore = await app.inject({
    method: 'POST',
    url: `${historyPath}/${restoreId}/restore`,
    headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ expectedUpdatedDate: current[0].updatedAt.toISOString() }).toString(),
  });
  assert.equal(restore.statusCode, 303, restore.body);
  assert.match(restore.headers.location ?? '', /restored=1/);

  const afterRestore = await db.post.findMany({ where: { id: 1 }, select: { updatedAt: true, title: true } });
  assert.ok(afterRestore[0]);
  assert.equal(afterRestore[0].title, 'Existing');
  const remove = await app.inject({
    method: 'POST',
    url: `${historyPath}/${restoreId}/delete`,
    headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      confirmDelete: 'yes',
      expectedUpdatedDate: afterRestore[0].updatedAt.toISOString(),
    }).toString(),
  });
  assert.equal(remove.statusCode, 303, remove.body);
  assert.match(remove.headers.location ?? '', /deleted=1/);
  const deletedHistory = await app.inject({ url: remove.headers.location, headers: writerHeaders });
  assert.doesNotMatch(deletedHistory.body, new RegExp(`/revisions/${restoreId}/delete`));
});

test('acknowledges a renamed draft and its persisted save time', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/v1/drafts',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'Save feedback original', content: '<p>Keep this draft.</p>' },
  });
  const original = created.json().body;
  const renamed = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${original.url}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'Save feedback renamed', customUrl: 'save-feedback-renamed' },
  });
  assert.equal(renamed.json().body.url, 'save-feedback-renamed');
  const loaded = await app.inject({ url: '/v1/drafts/save-feedback-renamed', headers: writerHeaders });
  assert.equal(loaded.json().body.updatedDate, renamed.json().body.updatedDate);
  assert.ok(Number.isFinite(Date.parse(original.updatedDate)));
  assert.ok(Date.parse(renamed.json().body.updatedDate) >= Date.parse(original.updatedDate));
  const savedAgain = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${renamed.json().body.url}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { content: '<p>Saved after the rename.</p>' },
  });
  assert.equal(savedAgain.json().status, 'DONE');
});

test('rejects stale editor writes and records a deliberate draft overwrite', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/v1/drafts',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'Versioned draft', content: '<p>Initial draft</p>' },
  });
  const draftUrl = created.json().body.url as string;
  const initialVersion = created.json().body.updatedDate as string;
  const firstSave = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${draftUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      expectedUpdatedDate: initialVersion,
      title: 'Versioned draft',
      content: '<p>First tab text</p>',
    },
  });
  assert.equal(firstSave.json().status, 'DONE', firstSave.body);
  const firstVersion = firstSave.json().body.updatedDate as string;
  const staleDraftSave = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${draftUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      expectedUpdatedDate: initialVersion,
      title: 'Versioned draft',
      content: '<p>Stale tab text</p>',
    },
  });
  assert.equal(staleDraftSave.json().errorCode, 'error:CF');
  assert.equal(
    (await db.postContent.findFirstOrThrow({ where: { post: { slug: draftUrl } } })).html,
    '<p>First tab text</p>',
  );

  const malformedVersion = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${draftUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedUpdatedDate: 'not-a-date', content: '<p>Malformed version</p>' },
  });
  assert.equal(malformedVersion.json().errorCode, 'error:VA');
  const invalidCalendarVersion = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${draftUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedUpdatedDate: '2026-02-30T12:00:00.000Z', content: '<p>Invalid date</p>' },
  });
  assert.equal(invalidCalendarVersion.json().errorCode, 'error:VA');

  const unversionedSave = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${draftUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { content: '<p>Unversioned compatibility</p>' },
  });
  assert.equal(unversionedSave.json().status, 'DONE', unversionedSave.body);
  const currentVersion = unversionedSave.json().body.updatedDate as string;
  const overwrite = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${draftUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      expectedUpdatedDate: currentVersion,
      forceDraftRevision: true,
      content: '<p>Deliberate overwrite</p>',
    },
  });
  assert.equal(overwrite.json().status, 'DONE', overwrite.body);
  const draftRevisions = await db.postRevision.findMany({
    where: { post: { slug: draftUrl }, type: 'draft' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  assert.equal(draftRevisions.length, 2);
  assert.equal(draftRevisions[0]?.content, '<p>Unversioned compatibility</p>');
  assert.ok(Date.parse(firstVersion) > Date.parse(initialVersion));

  const publishedVersion = (
    await app.inject({ url: '/v1/users/@writer/posts/existing?mode=edit', headers: writerHeaders })
  ).json().body.updatedDate as string;
  const publishedSave = await app.inject({
    method: 'POST',
    url: '/v1/users/@writer/posts/existing',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      expectedUpdatedDate: publishedVersion,
      title: 'Existing first tab',
      contentHtml: '<p>Published first tab text</p>',
    },
  });
  assert.equal(publishedSave.json().status, 'DONE', publishedSave.body);
  assert.ok(Number.isFinite(Date.parse(publishedSave.json().body.updatedDate)));
  const stalePublishedSave = await app.inject({
    method: 'POST',
    url: '/v1/users/@writer/posts/existing',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      expectedUpdatedDate: publishedVersion,
      title: 'Existing stale tab',
      contentHtml: '<p>Published stale tab text</p>',
    },
  });
  assert.equal(stalePublishedSave.json().errorCode, 'error:CF');
  assert.equal(
    (await db.postContent.findUniqueOrThrow({ where: { postId: 1 } })).html,
    '<p>Published first tab text</p>',
  );

  const publishDraft = await app.inject({
    method: 'POST',
    url: '/v1/drafts',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'Versioned publish', content: '<p>Publish base</p>' },
  });
  const publishUrl = publishDraft.json().body.url as string;
  const publishInitialVersion = publishDraft.json().body.updatedDate as string;
  const changedDraft = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${publishUrl}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { expectedUpdatedDate: publishInitialVersion, content: '<p>Latest draft before publish</p>' },
  });
  assert.equal(changedDraft.json().status, 'DONE', changedDraft.body);
  const stalePublish = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      draftUrl: publishUrl,
      expectedUpdatedDate: publishInitialVersion,
      title: 'Versioned publish',
      url: publishUrl,
      contentHtml: '<p>Stale publish text</p>',
    },
  });
  assert.equal(stalePublish.json().errorCode, 'error:CF');
  assert.equal(
    (await db.postContent.findFirstOrThrow({ where: { post: { slug: publishUrl } } })).html,
    '<p>Latest draft before publish</p>',
  );
  assert.equal((await db.post.findFirstOrThrow({ where: { slug: publishUrl } })).publishedAt, null);
});

test('saves, previews, edits and publishes drafts while keeping only owner access', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/v1/drafts',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'Draft from API', content: '# Private draft', contentType: 'markdown', tags: 'draft,notes' },
  });
  assert.equal(created.json().status, 'DONE', created.body);
  const slug = created.json().body.url;
  const detail = await app.inject({ url: `/v1/drafts/${slug}`, headers: { 'x-user-id': '1' } });
  assert.equal(detail.json().body.url, slug);
  assert.match(detail.json().body.contentHtml, /<h2 id="private-draft">Private draft<\/h2>/);
  const list = await app.inject({ url: '/v1/drafts', headers: { 'x-user-id': '1' } });
  const listedDraft = list.json().body.drafts.find((draft: { url: string; updatedAt: string }) => draft.url === slug);
  assert.ok(listedDraft);
  assert.ok(Number.isFinite(Date.parse(listedDraft.updatedAt)));
  assert.equal((await app.inject({ url: `/v1/drafts/${slug}`, headers: { 'x-user-id': '2' } })).statusCode, 404);

  const saveDraft = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${slug}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: {
      title: 'Draft from API',
      url: slug,
      contentHtml: '<h1>Private draft</h1>',
      tag: 'draft, notes',
      metaDescription: 'Private draft',
      coverLayout: 'default',
      coverImagePosition: 'right',
      coverImageRatio: 'auto',
      blockComment: 'false',
    },
  });
  assert.equal(saveDraft.json().status, 'DONE');
  assert.equal(saveDraft.json().body.url, slug);
  assert.ok(Number.isFinite(Date.parse(saveDraft.json().body.updatedDate)));
  const updatedList = await app.inject({ url: '/v1/drafts', headers: { 'x-user-id': '1' } });
  const updatedListedDraft = updatedList
    .json()
    .body.drafts.find((draft: { url: string; updatedAt: string }) => draft.url === slug);
  assert.equal(updatedListedDraft.updatedAt, saveDraft.json().body.updatedDate);
  const preview = await app.inject({ url: `/write/preview/${slug}`, headers: writerHeaders });
  assert.equal(preview.statusCode, 200, preview.body);

  const publish = await app.inject({
    method: 'POST',
    url: '/v1/posts',
    headers: { ...writerHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      draftUrl: slug,
      title: 'Draft published',
      url: slug,
      textMd: '# Now public\n\nPublished **safely**.',
      contentType: 'markdown',
      tag: 'live',
      series: 'learning',
      blockComment: 'false',
      coverLayout: 'default',
      coverImagePosition: 'right',
      coverImageRatio: 'auto',
    }).toString(),
  });
  assert.equal(publish.json().status, 'DONE');
  assert.equal(publish.json().body.url, slug);
  assert.ok(Number.isFinite(Date.parse(publish.json().body.updatedDate)));
  const published = await db.$queryRaw<Array<{ published: string | null; title: string }>>`
    SELECT CAST(publishedAt AS TEXT) AS published, title FROM "Post" WHERE slug = ${slug}
  `;
  assert.ok(published[0]?.published);
  assert.equal(published[0]?.title, 'Draft published');
});

test('automatic descriptions add spaces at block boundaries without splitting inline text', () => {
  const html =
    '<h2>시작하기</h2><p>작은 <strong>서버</strong>에서 <a>실행</a><code>가능</code></p>' +
    '<ul><li>목록</li></ul><blockquote>인용</blockquote>' +
    '<table><tr><td>첫 셀</td><th>둘째 셀</th></tr></table>' +
    '<pre>명령</pre><div>영역</div><figcaption>설명</figcaption>' +
    '<span>전</span><hr><span>후</span><p>끝<br>다음</p>';
  assert.equal(
    descriptionFromHtml(html),
    '시작하기 작은 서버에서 실행가능 목록 인용 첫 셀 둘째 셀 명령 영역 설명 전 후 끝 다음',
  );
});

test('keeps generated and loaded descriptions within the limit so a reloaded draft saves again', async () => {
  const longBody = Array.from({ length: 60 }, (_, index) => `descriptionword${index}`).join(' ');
  const created = await app.inject({
    method: 'POST',
    url: '/v1/drafts',
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'Long description draft', content: `<p>${longBody}</p>` },
  });
  assert.equal(created.json().status, 'DONE', created.body);
  const slug = created.json().body.url;
  const loaded = (await app.inject({ url: `/v1/drafts/${slug}`, headers: { 'x-user-id': '1' } })).json().body;
  assert.ok(Array.from(loaded.description as string).length <= 250, loaded.description);
  assert.match(loaded.description, /^descriptionword0 descriptionword1 .+…$/);

  const resaved = await app.inject({
    method: 'PUT',
    url: `/v1/drafts/${slug}`,
    headers: { ...writerHeaders, 'content-type': 'application/json' },
    payload: { title: 'Long description draft', content: loaded.contentHtml, description: loaded.description },
  });
  assert.equal(resaved.json().status, 'DONE', resaved.body);

  await db.post.update({ where: { slug: 'existing' }, data: { description: 'x'.repeat(300) } });
  const editable = (
    await app.inject({ url: '/v1/users/@writer/posts/existing?mode=edit', headers: { 'x-user-id': '1' } })
  ).json().body.description as string;
  assert.equal(Array.from(editable).length, 250);
  assert.ok(editable.endsWith('…'));
  await db.post.update({ where: { slug: 'existing' }, data: { description: 'Existing description' } });
});

test('supports schedule cancel and publish-now, and soft-deletes an owned post', async () => {
  const cancel = await app.inject({
    method: 'POST',
    url: '/v1/users/@writer/posts/scheduled/schedule/cancel',
    headers: writerHeaders,
  });
  assert.deepEqual(cancel.json().body, { url: 'scheduled', status: 'draft' });
  const state = await db.$queryRaw<Array<{ published: string | null }>>`
    SELECT CAST(publishedAt AS TEXT) AS published FROM "Post" WHERE slug = 'scheduled'
  `;
  assert.equal(state[0]?.published, null);

  await db.post.update({ where: { slug: 'scheduled' }, data: { publishedAt: new Date(Date.UTC(2099, 0, 1)) } });
  const publishNow = await app.inject({
    method: 'POST',
    url: '/v1/users/@writer/posts/scheduled/schedule/publish-now',
    headers: writerHeaders,
  });
  assert.equal(publishNow.json().body.status, 'published');
  const published = await db.$queryRaw<Array<{ published: string | null }>>`
    SELECT CAST(publishedAt AS TEXT) AS published FROM "Post" WHERE slug = 'scheduled'
  `;
  assert.ok(published[0]?.published);

  const trashed = await app.inject({
    method: 'DELETE',
    url: '/v1/users/@writer/posts/existing',
    headers: writerHeaders,
  });
  assert.equal(trashed.json().body.trashed, true);
  const deleted = await db.$queryRaw<Array<{ deleted: string | null }>>`
    SELECT CAST(deletedAt AS TEXT) AS deleted FROM "Post" WHERE slug = 'existing'
  `;
  assert.ok(deleted[0]?.deleted);
  assert.equal((await app.inject({ url: '/v1/users/@writer/posts/existing?mode=view' })).statusCode, 404);
});

test('exports ID-based PATCH persistence with preserved omissions and stale-write conflicts', async () => {
  await db.$executeRaw`INSERT INTO "_PostToTag" (A, B) VALUES (2, 1)`;
  await db.$executeRaw`UPDATE "Post" SET updatedAt = ${Date.UTC(2020, 0, 2, 3, 4, 5, 123)} WHERE id = 2`;
  const expected = '2020-01-02T03:04:05.123456+00:00';
  const saved = await updateAuthorPost(
    db,
    { id: 1, username: 'writer' },
    2,
    {
      title: 'Patched by ID',
    },
    expected,
  );
  assert.equal(saved.id, 2);
  assert.equal(saved.url, 'draft-note');

  const preserved = await db.$queryRaw<Array<{ title: string; html: string; seriesId: number | null }>>`
    SELECT post.title, content.html, post.seriesId
      FROM "Post" AS post JOIN "PostContent" AS content ON content.postId = post.id
     WHERE post.id = 2
  `;
  assert.equal(preserved[0]?.title, 'Patched by ID');
  assert.equal(preserved[0]?.html, '<p>Draft starts here.</p>');
  assert.equal(preserved[0]?.seriesId, 1);
  assert.deepEqual(
    await db.$queryRaw<Array<{ value: string }>>`
    SELECT tag.name AS value FROM "Tag" AS tag
      JOIN "_PostToTag" AS link ON link.B = tag.id WHERE link.A = 2
  `,
    [{ value: 'legacy-tag' }],
  );

  await assert.rejects(
    updateAuthorPost(db, { id: 1, username: 'writer' }, 2, { title: 'Stale write' }, expected),
    (error: unknown) => error instanceof PostValidationError && error.errorCode === 'CF',
  );
  const current = await db.$queryRaw<Array<{ title: string }>>`SELECT title FROM "Post" WHERE id = 2`;
  assert.equal(current[0]?.title, 'Patched by ID');
});
