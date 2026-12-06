import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readdir, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import sharp from 'sharp';
import type { CoverImageLibrary } from '@blex/contracts/cover-images';
import { PrismaClient } from '@prisma/client';
import { listAuthorCovers } from '../src/features/media/services/cover-library.js';
import { buildApp } from '../src/app.js';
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

interface MediaUsage {
  type: string;
  label: string;
  url: string | null;
  state: string | null;
}

interface MediaItem {
  path: string;
  name: string;
  size: number;
  uploader: string | null;
  uploadedDate: string | null;
  isUsed: boolean;
  isRecent: boolean;
  usageCount: number;
  usages: MediaUsage[];
}

interface MediaList {
  items: MediaItem[];
  pagination: { page: number; total: number; totalPages: number };
  summary: { total: number; used: number; unused: number; unusedSize: number };
}

interface Deletion {
  deleted: string[];
  deletedSize: number;
  kept: Array<{ path: string; reason: string }>;
}

const threeDaysAgo = () => new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

async function mediaFile(root: string, path: string, bytes: string | Buffer = path) {
  const absolute = join(root, ...path.split('/'));
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, bytes);
  await utimes(absolute, threeDaysAgo(), threeDaysAgo());
  return absolute;
}

async function libraryApp() {
  const fixture = await createMigratedDatabase();
  const { db } = fixture;
  seedEditor(db, 1, 'writer');
  insertRow(db, 'User', {
    id: 2,
    username: 'admin',
    passwordHash: 'pbkdf2_sha256$fixture$admin',
    isActive: 1,
    isStaff: 1,
    isSuperuser: 1,
  });
  insertRow(db, 'Profile', { userId: 2, role: 'EDITOR' });
  insertRow(db, 'User', {
    id: 3,
    username: 'delegate',
    passwordHash: 'pbkdf2_sha256$fixture$delegate',
    isActive: 1,
    isStaff: 1,
    canManageSiteSettings: 1,
  });
  insertRow(db, 'Profile', { userId: 3, role: 'EDITOR' });
  insertRow(db, 'User', { id: 4, username: 'reader', passwordHash: 'pbkdf2_sha256$fixture$reader', isActive: 1 });
  insertRow(db, 'Profile', { userId: 4, role: 'READER' });
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  await app.ready();
  const admin = signIn(db, 2);
  return {
    ...fixture,
    app,
    admin,
    async list(query = '', headers: Record<string, string> = admin) {
      const response = await app.inject({ url: `/v1/admin/media?refresh=1${query}`, headers });
      return response.json() as { status: string; errorCode?: string; body: MediaList };
    },
    async remove(paths: unknown, headers: Record<string, string> = admin) {
      const response = await app.inject({
        method: 'POST',
        url: '/v1/admin/media/delete',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: JSON.stringify({ paths }),
      });
      return response;
    },
    async close() {
      await app.close();
      await fixture.cleanup();
    },
  };
}

function itemOf(list: MediaList, path: string): MediaItem {
  const item = list.items.find((candidate) => candidate.path === path);
  assert.ok(item, `${path} is listed`);
  return item;
}

function adminLogs(db: DatabaseSync) {
  return db
    .prepare(`SELECT userId, target, objectName, action FROM AdminLog ORDER BY id`)
    .all()
    .map((row) => ({ ...row }));
}

test('lists uploaded media with usage, uploaders, and filtered pages', async () => {
  const fixture = await libraryApp();
  try {
    const { db, mediaRoot } = fixture;
    seedPost(db, 10, 1, 'published-guide', { title: 'Published guide' });
    db.prepare(`UPDATE PostContent SET html = ? WHERE postId = 10`).run(
      '<p><img src="/resources/media/images/content/2026/3/4/used.png"></p>',
    );
    seedPost(db, 11, 1, 'draft-notes', { title: 'Draft notes', publishedAt: null });
    db.prepare(`UPDATE PostContent SET html = ? WHERE postId = 11`).run(
      '<img src="/resources/media/images/content/2026/3/4/used.png">',
    );
    await mediaFile(mediaRoot, 'images/content/2026/3/4/used.png', 'used image');
    await mediaFile(mediaRoot, 'images/content/2026/3/4/used.png.preview.jpg', 'preview');
    insertRow(db, 'UploadedImage', {
      id: 1,
      key: 'used',
      path: 'images/content/2026/3/4/used.png',
      size: 10,
      userId: 1,
    });
    for (let index = 0; index < 23; index += 1) {
      await mediaFile(mediaRoot, `images/content/2025/1/${(index % 9) + 1}/unused-${index}.png`, 'x'.repeat(index + 1));
    }

    const all = await fixture.list();
    assert.equal(all.status, 'DONE');
    assert.deepEqual(
      { ...all.body.summary },
      { total: 24, totalSize: 10 + 7 + 276, used: 1, unused: 23, unusedSize: 276 },
    );
    assert.equal(all.body.items.length, 20);
    const used = itemOf(all.body, 'images/content/2026/3/4/used.png');
    assert.equal(used.size, 17);
    assert.equal(used.uploader, 'writer');
    assert.equal(used.uploadedDate, '2026-03-04');
    assert.equal(used.isUsed, true);
    assert.equal(used.usageCount, 2);
    assert.deepEqual(used.usages, [
      { type: 'post', label: 'Published guide', url: '/@writer/published-guide', state: null },
      { type: 'post', label: 'Draft notes', url: null, state: 'draft' },
    ]);
    assert.equal(
      all.body.items.some((item) => item.name.includes('.preview')),
      false,
    );

    const unusedFirst = await fixture.list('&filter=unused');
    assert.deepEqual(
      { total: unusedFirst.body.pagination.total, pages: unusedFirst.body.pagination.totalPages },
      { total: 23, pages: 2 },
    );
    assert.equal(
      unusedFirst.body.items.every((item) => !item.isUsed && !item.isRecent),
      true,
    );
    const unusedSecond = await fixture.list('&filter=unused&page=2');
    assert.equal(unusedSecond.body.pagination.page, 2);
    assert.equal(unusedSecond.body.items.length, 3);
    const seen = new Set([...unusedFirst.body.items, ...unusedSecond.body.items].map((item) => item.path));
    assert.equal(seen.size, 23);

    const usedOnly = await fixture.list('&filter=used&page=9');
    assert.equal(usedOnly.body.pagination.page, 1);
    assert.deepEqual(
      usedOnly.body.items.map((item) => item.path),
      ['images/content/2026/3/4/used.png'],
    );
  } finally {
    await fixture.close();
  }
});

test('treats every stored reference as a use and refuses to delete those files', async () => {
  const fixture = await libraryApp();
  try {
    const { db, mediaRoot } = fixture;
    const sources: Array<[string, (url: string) => void]> = [
      ['images/title/2020/1/2/cover.jpg', (url) => seedPost(db, 20, 1, 'cover', { image: url.slice(17) })],
      [
        'images/content/2026/1/1/body.png',
        (url) => {
          seedPost(db, 21, 1, 'body');
          db.prepare(`UPDATE PostContent SET html = ? WHERE postId = 21`).run(`<img src="https://old.cdn.test${url}">`);
        },
      ],
      [
        'images/content/2026/1/1/history.png',
        (url) => insertRow(db, 'PostRevision', { id: 1, postId: 21, type: 'edit', content: `![](${url})` }),
      ],
      [
        'images/content/2026/1/1/comment-markdown.png',
        (url) => insertRow(db, 'Comment', { id: 1, postId: 21, authorId: 1, markdown: `![](${url})` }),
      ],
      [
        'images/content/2026/1/1/comment-html.png',
        (url) => insertRow(db, 'Comment', { id: 2, postId: 21, authorId: 1, html: `<img src="${url}">` }),
      ],
      [
        'images/content/2026/1/1/about.png',
        (url) => db.prepare(`UPDATE Profile SET aboutHtml = ? WHERE userId = 1`).run(`<img src="${url}">`),
      ],
      [
        'images/avatar/w/writer/avatar.png',
        () => db.prepare(`UPDATE Profile SET avatar = ? WHERE userId = 1`).run('images/avatar/w/writer/avatar.png'),
      ],
      [
        'images/avatar/w/writer/cover.png',
        () => db.prepare(`UPDATE Profile SET cover = ? WHERE userId = 1`).run('images/avatar/w/writer/cover.png'),
      ],
      [
        'images/content/2026/1/1/series.png',
        (url) => insertRow(db, 'Series', { id: 1, ownerId: 1, name: 'Guide', slug: 'guide', descriptionHtml: url }),
      ],
      [
        'images/content/2026/1/1/page.png',
        (url) => insertRow(db, 'StaticPage', { id: 1, slug: 'about', title: 'About', content: `![](${url})` }),
      ],
      [
        'images/content/2026/1/1/template.png',
        (url) => insertRow(db, 'FormTemplate', { id: 1, userId: 1, title: 'Weekly', content: `![](${url})` }),
      ],
      [
        'images/content/2026/1/1/notice.png',
        (url) => insertRow(db, 'SiteNotice', { id: 1, scope: 'global', title: 'Notice', isActive: 0, url }),
      ],
      [
        'images/content/2026/1/1/banner.png',
        (url) =>
          insertRow(db, 'SiteBanner', {
            id: 1,
            scope: 'global',
            type: 'horizontal',
            position: 'top',
            title: 'Banner',
            isActive: 0,
            contentHtml: `<img src="${url}">`,
          }),
      ],
      [
        'images/content/2026/1/1/work-log.png',
        (url) => {
          insertRow(db, 'WorkLog', { id: 1, ownerId: 1, title: 'Private log' });
          insertRow(db, 'WorkLogEntry', { id: 1, logId: 1, text: `![](${url})` });
        },
      ],
      [
        'images/content/2026/1/1/site script.png',
        () =>
          insertRow(db, 'SiteSetting', {
            id: 1,
            headerScript:
              '<style>body{background:url(/resources/media/images/content/2026/1/1/site%20script.png)}</style>',
          }),
      ],
      [
        'images/content/2026/1/1/preview-only.png',
        (url) => insertRow(db, 'Comment', { id: 3, postId: 21, authorId: 1, html: `<img src="${url}.preview.jpg">` }),
      ],
    ];
    for (const [path, reference] of sources) {
      await mediaFile(mediaRoot, path);
      reference(`/resources/media/${path.split('/').map(encodeURIComponent).join('/')}`);
    }
    await mediaFile(mediaRoot, 'images/content/2026/1/1/orphan.png');
    await mediaFile(mediaRoot, 'images/content/2026/1/1/orphan.png.preview.jpg', 'orphan preview');

    const list = await fixture.list();
    assert.equal(list.status, 'DONE');
    for (const [path] of sources) assert.equal(itemOf(list.body, path).isUsed, true, `${path} is in use`);
    assert.equal(itemOf(list.body, 'images/content/2026/1/1/orphan.png').isUsed, false);
    assert.deepEqual(itemOf(list.body, 'images/avatar/w/writer/avatar.png').usages, [
      { type: 'profile', label: 'writer', url: '/@writer', state: null },
    ]);

    const response = await fixture.remove([...sources.map(([path]) => path), 'images/content/2026/1/1/orphan.png']);
    const result = response.json() as { status: string; body: Deletion };
    assert.equal(result.status, 'DONE', response.body);
    assert.deepEqual(result.body.deleted, ['images/content/2026/1/1/orphan.png']);
    assert.deepEqual(
      result.body.kept.map(({ reason }) => reason),
      sources.map(() => 'inUse'),
    );
    for (const [path] of sources) assert.equal(existsSync(join(mediaRoot, path)), true, `${path} remains`);
    assert.equal(existsSync(join(mediaRoot, 'images/content/2026/1/1/orphan.png')), false);
    assert.equal(existsSync(join(mediaRoot, 'images/content/2026/1/1/orphan.png.preview.jpg')), false);
    assert.equal(result.body.deletedSize, 'images/content/2026/1/1/orphan.png'.length + 'orphan preview'.length);
  } finally {
    await fixture.close();
  }
});

test('refuses a file that becomes used after the list was loaded', async () => {
  const fixture = await libraryApp();
  try {
    const { db, mediaRoot } = fixture;
    seedPost(db, 30, 1, 'late-reference');
    const path = 'images/content/2026/2/2/adopted.png';
    await mediaFile(mediaRoot, path);
    insertRow(db, 'UploadedImage', { id: 1, key: 'adopted', path, size: 10, userId: 1 });
    assert.equal(itemOf((await fixture.list()).body, path).isUsed, false);

    insertRow(db, 'Comment', { id: 1, postId: 30, authorId: 1, markdown: `![](/resources/media/${path})` });
    const result = (await fixture.remove([path])).json() as { body: Deletion };
    assert.deepEqual(result.body, { deleted: [], deletedSize: 0, kept: [{ path, reason: 'inUse' }] });
    assert.equal(existsSync(join(mediaRoot, path)), true);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM UploadedImage`).get()?.count, 1);
    assert.deepEqual(adminLogs(db), []);
  } finally {
    await fixture.close();
  }
});

test('keeps a file that an upload handed out again after the list was loaded', async () => {
  const fixture = await libraryApp();
  try {
    const { app, admin, db, mediaRoot } = fixture;
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#33aa66' } })
      .png()
      .toBuffer();
    const upload = async () => {
      const boundary = 'blex-media-library-boundary';
      const response = await app.inject({
        method: 'POST',
        url: '/v1/image',
        headers: { ...admin, 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="photo.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          png,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
      const payload = response.json() as { status: string; body: { url: string } };
      assert.equal(payload.status, 'DONE', response.body);
      return decodeURIComponent(payload.body.url.slice('/resources/media/'.length));
    };

    const path = await upload();
    const file = join(mediaRoot, path);
    assert.equal(itemOf((await fixture.list()).body, path).isRecent, true);
    assert.equal(((await fixture.remove([path])).json() as { body: Deletion }).body.kept[0]?.reason, 'recent');

    await utimes(file, threeDaysAgo(), threeDaysAgo());
    await utimes(`${file}.preview.jpg`, threeDaysAgo(), threeDaysAgo());
    const listed = itemOf((await fixture.list()).body, path);
    assert.deepEqual({ isUsed: listed.isUsed, isRecent: listed.isRecent }, { isUsed: false, isRecent: false });

    assert.equal(await upload(), path);
    const refused = (await fixture.remove([path])).json() as { body: Deletion };
    assert.equal(existsSync(file), true);
    assert.deepEqual(refused.body.kept, [{ path, reason: 'recent' }]);

    await utimes(file, threeDaysAgo(), threeDaysAgo());
    const removed = (await fixture.remove([path])).json() as { body: Deletion };
    assert.deepEqual(removed.body.deleted, [path]);
    assert.equal(existsSync(file), false);
    assert.equal(existsSync(`${file}.preview.jpg`), false);
    assert.equal(db.prepare(`SELECT COUNT(*) AS count FROM UploadedImage`).get()?.count, 0);

    const replacement = await upload();
    assert.notEqual(replacement, path);
    assert.equal(existsSync(join(mediaRoot, replacement)), true);
  } finally {
    await fixture.close();
  }
});

test('limits the media library to superusers with a valid CSRF token and logs each deletion', async () => {
  const fixture = await libraryApp();
  try {
    const { app, admin, db, mediaRoot } = fixture;
    const first = 'images/content/2026/5/5/first.png';
    const second = 'images/title/2019/5/5/second.png';
    await mediaFile(mediaRoot, first);
    await mediaFile(mediaRoot, second);

    assert.equal((await app.inject('/v1/admin/media')).json().errorCode, 'error:NL');
    assert.equal((await fixture.list('', signIn(db, 4))).errorCode, 'error:RJ');
    assert.equal((await fixture.list('', signIn(db, 3))).errorCode, 'error:RJ');
    assert.equal(
      ((await fixture.remove([first], signIn(db, 3))).json() as { errorCode: string }).errorCode,
      'error:RJ',
    );

    const { 'x-csrftoken': _token, ...withoutToken } = admin;
    const forged = await fixture.remove([first], withoutToken);
    assert.equal(forged.statusCode, 403);
    assert.equal(existsSync(join(mediaRoot, first)), true);

    const notList = '삭제할 미디어 파일을 경로 목록으로 보내 주세요.';
    const badPath = '미디어 경로는 images/content, images/title, images/avatar 안의 파일이어야 합니다.';
    const rejections: Array<[unknown, string]> = [
      ['x', notList],
      [undefined, notList],
      [[], '삭제할 미디어 파일을 하나 이상 선택해 주세요.'],
      [
        Array.from({ length: 101 }, (_, index) => `images/content/2026/5/5/${index}.png`),
        '삭제할 미디어 파일을 100개 이하로 선택해 주세요.',
      ],
      [[first, '../secret.png'], badPath],
      [[first, 'images/brand/logo.svg'], badPath],
      [['_work_logs/ab/private.png'], badPath],
      [['images/content/2026/5/5/.hidden.png'], badPath],
      [[first, 42], badPath],
    ];
    for (const [paths, message] of rejections) {
      const rejected = (await fixture.remove(paths)).json() as { errorCode: string; errorMessage: string };
      assert.deepEqual([rejected.errorCode, rejected.errorMessage], ['error:VA', message], JSON.stringify(paths));
    }
    assert.equal(existsSync(join(mediaRoot, first)), true);

    const result = (await fixture.remove([first, second])).json() as { status: string; body: Deletion };
    assert.equal(result.status, 'DONE');
    assert.deepEqual(result.body.deleted, [first, second]);
    assert.deepEqual(adminLogs(db), [
      { userId: 2, target: 'media', objectName: first, action: 3 },
      { userId: 2, target: 'media', objectName: second, action: 3 },
    ]);
    const again = (await fixture.remove([first])).json() as { body: Deletion };
    assert.deepEqual(again.body.kept, [{ path: first, reason: 'missing' }]);
  } finally {
    await fixture.close();
  }
});

test('removes date folders left empty by a deletion and keeps folders that still hold files', async () => {
  const fixture = await libraryApp();
  try {
    const { db, mediaRoot } = fixture;
    seedPost(db, 40, 1, 'kept-image');
    db.prepare(`UPDATE PostContent SET html = ? WHERE postId = 40`).run(
      '<img src="/resources/media/images/content/2024/7/9/used.png">',
    );
    await mediaFile(mediaRoot, 'images/content/2024/7/8/first.png');
    await mediaFile(mediaRoot, 'images/content/2024/7/8/first.png.preview.jpg');
    await mediaFile(mediaRoot, 'images/content/2024/7/8/second.png');
    await mediaFile(mediaRoot, 'images/content/2024/7/9/used.png');
    await mediaFile(mediaRoot, 'images/content/2023/1/1/old.png');
    await mediaFile(mediaRoot, 'images/content/2023/1/2/uploading.png');
    await mkdir(join(mediaRoot, 'images/content/2023/1/2/.upload-pending'));
    await mediaFile(mediaRoot, 'images/content/2022/6/6/stale.png');
    await mediaFile(mediaRoot, 'images/content/2022/6/6/new.png');
    await utimes(join(mediaRoot, 'images/content/2022/6/6/new.png'), new Date(), new Date());
    await mediaFile(mediaRoot, 'images/title/2019/3/3/only.png');
    await mediaFile(mediaRoot, 'images/avatar/z/zed/old.png');

    const result = (
      await fixture.remove([
        'images/content/2024/7/8/first.png',
        'images/content/2024/7/8/second.png',
        'images/content/2024/7/9/used.png',
        'images/content/2023/1/1/old.png',
        'images/content/2023/1/2/uploading.png',
        'images/content/2022/6/6/stale.png',
        'images/title/2019/3/3/only.png',
        'images/avatar/z/zed/old.png',
      ])
    ).json() as { status: string; body: Deletion };
    assert.equal(result.status, 'DONE');
    assert.deepEqual(result.body.kept, [{ path: 'images/content/2024/7/9/used.png', reason: 'inUse' }]);

    const listing = async (path: string) => (await readdir(join(mediaRoot, path))).sort();
    assert.deepEqual(await listing('images/content/2024/7'), ['9']);
    assert.deepEqual(await listing('images/content/2024/7/9'), ['used.png']);
    assert.deepEqual(await listing('images/content/2023'), ['1']);
    assert.deepEqual(await listing('images/content/2023/1'), ['2']);
    assert.deepEqual(await listing('images/content/2023/1/2'), ['.upload-pending']);
    assert.deepEqual(await listing('images/content/2022/6/6'), ['new.png']);
    assert.deepEqual(await listing('images/title'), []);
    assert.deepEqual(await listing('images/avatar'), []);
    assert.deepEqual(await listing('images'), ['avatar', 'content', 'title']);
  } finally {
    await fixture.close();
  }
});

test('cover library searches and pages owned covers without listing body-only or foreign images', async () => {
  const context = await libraryApp();
  try {
    const { db, app } = context;
    const path = 'images/content/2026/11/21/shared.jpg';
    insertRow(db, 'UploadedImage', { key: 'shared-cover-library', path, userId: 2, size: 10 });
    seedPost(db, 101, 1, 'own-cover', { title: '여행 사진', image: path, updatedAt: Date.UTC(2026, 11, 1) });
    seedPost(db, 102, 1, 'own-draft-cover', {
      title: '초안 여행',
      image: path,
      publishedAt: null,
      updatedAt: Date.UTC(2026, 11, 2),
    });
    seedPost(db, 103, 2, 'foreign', { title: 'Secret foreign title', image: 'images/title/secret.jpg', isHidden: 1 });
    seedPost(db, 104, 1, 'deleted-own', { image: 'images/title/deleted.jpg', deletedAt: Date.now() });
    seedPost(db, 105, 1, 'legacy-cover', { image: 'images/title/legacy.jpg' });
    seedPost(db, 106, 1, 'body-only');
    db.prepare('UPDATE PostContent SET html = ? WHERE postId = 106').run(
      '<img src="/resources/media/images/content/body-only.jpg">',
    );
    insertRow(db, 'UploadedImage', {
      key: 'unused-own-upload',
      path: 'images/content/unused.jpg',
      userId: 1,
      size: 10,
    });
    const headers = signIn(db, 1);
    const response = await app.inject({ url: '/v1/images/covers', headers });
    assert.equal(response.headers['cache-control'], 'private, no-store');
    const result = response.json<{ status: string; body: CoverImageLibrary }>();
    assert.equal(result.status, 'DONE');
    assert.equal(result.body.items.length, 2);
    assert.equal(result.body.hasNext, false);
    const shared = result.body.items.find((image) => image.url === `/resources/media/${path}`);
    assert.equal(shared?.title, '초안 여행');
    assert.equal(shared?.lastUsedAt, new Date(Date.UTC(2026, 11, 2)).toISOString());
    assert.doesNotMatch(JSON.stringify(result), /Secret foreign|secret\.jpg|deleted\.jpg|body-only\.jpg|unused\.jpg/);
    const byTitle = (
      await app.inject({ url: `/v1/images/covers?search=${encodeURIComponent('여행 사진')}`, headers })
    ).json<{ body: CoverImageLibrary }>();
    assert.equal(byTitle.body.items.length, 1);
    assert.equal(byTitle.body.items[0]?.title, '여행 사진');
    assert.equal((await app.inject({ url: '/v1/images/covers' })).json().errorCode, 'error:NL');
    assert.equal((await app.inject({ url: '/v1/images/covers', headers: signIn(db, 4) })).json().errorCode, 'error:RJ');
    for (let index = 0; index < 26; index++)
      seedPost(db, 200 + index, 1, `page-image-${index}`, { image: `images/title/page-${index}.jpg` });
    const first = (await app.inject({ url: '/v1/images/covers', headers })).json<{ body: CoverImageLibrary }>().body;
    const second = (await app.inject({ url: '/v1/images/covers?page=2', headers })).json<{ body: CoverImageLibrary }>()
      .body;
    assert.equal(first.items.length, 24);
    assert.equal(first.hasNext, true);
    assert.equal(second.hasNext, false);
    assert.equal(new Set([...first.items, ...second.items].map((image) => image.url)).size, 28);
    assert.deepEqual((await app.inject({ url: '/v1/images/covers?page=999', headers })).json().body.items, []);
  } finally {
    await context.close();
  }
});

test('shared and legacy covers persist without body scans and unrelated body images cannot grant cover access', async () => {
  const context = await libraryApp();
  try {
    const { db, app } = context;
    const path = 'images/content/2026/11/21/shared-cover.jpg';
    await mediaFile(context.mediaRoot, path);
    insertRow(db, 'UploadedImage', { key: 'shared-cover-library', path, userId: 2, size: 10 });
    seedPost(db, 101, 1, 'source-cover', { image: path });
    seedPost(db, 102, 2, 'foreign-cover', { image: 'images/title/foreign-only.jpg', isHidden: 1 });
    seedPost(db, 103, 1, 'old-cover', { image: 'images/title/old-import.jpg' });
    seedPost(db, 104, 1, 'own-body');
    const bodyPath = 'images/content/foreign-first-body.jpg';
    insertRow(db, 'UploadedImage', { key: 'foreign-first-body', path: bodyPath, userId: 2, size: 10 });
    db.prepare('UPDATE PostContent SET html = ? WHERE postId = 104').run(`<img src="/resources/media/${bodyPath}">`);
    const headers = { ...signIn(db, 1), 'content-type': 'application/json' };
    const create = await app.inject({
      method: 'POST',
      url: '/v1/drafts',
      headers,
      payload: { title: 'Reusable cover', content: '<p>Body</p>', coverImageUrl: `/resources/media/${path}` },
    });
    assert.equal(create.json().status, 'DONE');
    const slug = create.json().body.url;
    const draft = (await app.inject({ url: `/v1/drafts/${slug}`, headers })).json().body;
    assert.equal(draft.image, `/resources/media/${path}`);
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/posts',
          headers,
          payload: { title: 'Reusable cover', content: '<p>Body</p>', draftUrl: slug, coverImageUrl: draft.image },
        })
      ).json().status,
      'DONE',
    );
    db.prepare('UPDATE Post SET image = ? WHERE id = 101').run('');
    assert.deepEqual((await context.remove([path])).json().body.kept, [{ path, reason: 'inUse' }]);
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/drafts',
          headers,
          payload: { title: 'Imported cover', coverImageUrl: '/resources/media/images/title/old-import.jpg' },
        })
      ).json().status,
      'DONE',
    );
    for (const url of [
      '/resources/media/images/title/foreign-only.jpg',
      `/resources/media/${bodyPath}`,
      '/resources/media/images/title/%2e%2e/secret.jpg',
    ]) {
      assert.equal(
        (
          await app.inject({
            method: 'POST',
            url: '/v1/drafts',
            headers,
            payload: { title: 'Must not save', coverImageUrl: url },
          })
        ).json().status,
        'ERROR',
      );
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM UploadedImage').get()?.count, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM Post WHERE title = ?').get('Must not save')?.count, 0);
  } finally {
    await context.close();
  }
});

test('cover pagination keeps queries bounded as posts grow and never reads PostContent', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  const prisma = new PrismaClient({ datasourceUrl: `file:${fixture.path}`, log: [{ level: 'query', emit: 'event' }] });
  let queries: string[] = [];
  prisma.$on('query', (event) => {
    queries.push(event.query);
  });
  try {
    await prisma.$connect();
    const counts: number[] = [];
    for (const count of [30, 1000]) {
      fixture.db.exec('BEGIN');
      try {
        const insert = fixture.db.prepare(
          'INSERT OR IGNORE INTO Post (id, authorId, slug, title, image, updatedAt) VALUES (?, 1, ?, ?, ?, ?)',
        );
        for (let id = 1; id <= count; id++)
          insert.run(id, `cover-${id}`, `Cover ${id}`, `images/title/cover-${id}.jpg`, Date.now() + id);
        fixture.db.exec('COMMIT');
      } catch (error) {
        fixture.db.exec('ROLLBACK');
        throw error;
      }
      queries = [];
      const result = await listAuthorCovers(prisma, 1, new URLSearchParams({ page: '2' }));
      assert.ok(result.items.length > 0 && result.items.length <= 24);
      assert.ok(queries.every((query) => !query.includes('PostContent')));
      counts.push(queries.filter((query) => query.startsWith('SELECT')).length);
    }
    assert.equal(counts[0], counts[1]);
    assert.ok(counts[1] <= 3);
  } finally {
    await prisma.$disconnect();
    await fixture.cleanup();
  }
});
