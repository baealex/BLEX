import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import Fastify from 'fastify';
import sharp from 'sharp';
import { after, beforeEach, test } from 'node:test';
import { registerPersonalSettings } from '../src/features/account/index.js';
import { accountTables, createMigratedTables, migratedTableSql } from './fixtures/migrated-database.js';
import { openPrisma, temporaryDirectory } from './support/database.js';

const { path: directory, cleanup: removeDirectory } = await temporaryDirectory('personal-settings');
const databasePath = join(directory, 'synthetic-settings.sqlite3');
const mediaRoot = join(directory, 'media');
const csrfToken = 's'.repeat(43);

function createSchema() {
  const fixture = new DatabaseSync(databasePath);
  createMigratedTables(fixture, 'LoginSetting');
  fixture.exec(`
  ${migratedTableSql(...accountTables)}
  `);
  fixture.close();
}

function seed() {
  const fixture = new DatabaseSync(databasePath);
  fixture.exec(`
    DROP TRIGGER IF EXISTS reject_profile_avatar_clear;
    DELETE FROM "SocialLink";
    DELETE FROM "TwoFactorAuth";
    DELETE FROM "UserPreference";
    DELETE FROM "Profile";
    DELETE FROM LoginSetting;
    DELETE FROM "User";
    INSERT INTO "User" ("id", "username", "name", "email", "joinedAt", "isActive", "passwordHash") VALUES
    (1, 'writer', 'Writer Name', 'writer@example.test', 1709409600000, 1, ''),
    (2, 'other', 'Other Name', 'other@example.test', 1672531200000, 1, '');
    INSERT INTO "Profile" ("userId", "bio", "cover", "avatar", "homepage", "aboutMarkdown", "aboutHtml", "role") VALUES
    (1, 'Writer bio', '', 'writer.png', 'https://writer.example', '', '', 'EDITOR'),
    (2, 'Other bio', '', 'other.png', '', '', '', 'READER');
    INSERT INTO "UserPreference" ("userId", "language", "timeZone") VALUES
    (1, NULL, '');
    INSERT INTO LoginSetting (id, updatedAt) VALUES (1, 946684800000);
    INSERT INTO "SocialLink" ("id", "platform", "url", "createdAt", "updatedAt", "userId", "order") VALUES
    (1, 'github', 'https://github.com/writer', 1704067200000, 1704067200000, 1, 1),
    (2, 'other', 'javascript:alert(1)', 1704067200000, 1704067200000, 1, 2),
    (3, 'github', 'https://github.com/other', 1704067200000, 1704067200000, 2, 1);
  `);
  fixture.close();
}

createSchema();
const db = openPrisma(databasePath);
const app = Fastify();
let delegatedPayload: Record<string, unknown> | null = null;
registerPersonalSettings(app, db, {
  siteUrl: new URL('https://blog.example'),
  mediaRoot,
  currentUser: async (request) => {
    const value = request.headers['x-test-user'];
    const id = typeof value === 'string' ? Number(value) : NaN;
    if (id === 1) return { id, username: 'writer', hasEditorRole: true };
    if (id === 2) return { id, username: 'other', isStaff: true };
    return null;
  },
  validateCsrf: (request) => {
    const body = request.body as Record<string, unknown> | undefined;
    return (
      request.headers.origin === 'https://blog.example' &&
      request.headers.cookie?.includes(`csrftoken=${csrfToken}`) === true &&
      (request.headers['x-csrftoken'] === csrfToken || body?.csrfmiddlewaretoken === csrfToken)
    );
  },
  updatePassword: async (_request, _reply, _user, payload) => {
    delegatedPayload = payload;
    return { status: 'DONE', body: { delegated: true } };
  },
});
await app.ready();

after(async () => {
  await app.close();
  await db.$disconnect();
  await removeDirectory();
});

beforeEach(async () => {
  delegatedPayload = null;
  seed();
  await rm(mediaRoot, { recursive: true, force: true });
  await mkdir(mediaRoot, { recursive: true, mode: 0o700 });
});

function headers(userId?: number, csrf = true) {
  return {
    ...(userId === undefined ? {} : { 'x-test-user': String(userId) }),
    ...(csrf
      ? {
          cookie: `csrftoken=${csrfToken}`,
          origin: 'https://blog.example',
          'x-csrftoken': csrfToken,
        }
      : {}),
  };
}

function form(fields: Array<[string, string]>) {
  return new URLSearchParams(fields).toString();
}

function multipart(fields: Array<{ name: string; value: string | Buffer; filename?: string; contentType?: string }>) {
  const boundary = 'blex-synthetic-profile-boundary';
  const pieces: Buffer[] = [];
  for (const field of fields) {
    pieces.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"${field.filename ? `; filename="${field.filename}"` : ''}\r\n${field.contentType ? `Content-Type: ${field.contentType}\r\n` : ''}\r\n`,
      ),
    );
    pieces.push(Buffer.isBuffer(field.value) ? field.value : Buffer.from(field.value));
    pieces.push(Buffer.from('\r\n'));
  }
  pieces.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(pieces), contentType: `multipart/form-data; boundary=${boundary}` };
}

function legacyImagePath(username: string, kind: 'avatar' | 'cover', filename: string) {
  const prefix = createHash('md5').update(username).digest('hex').slice(0, 2);
  return `images/avatar/${prefix}/${username}/${kind === 'avatar' ? 'a' : 'c'}${filename}`;
}

test('protects personal settings APIs by login', async () => {
  for (const url of ['/v1/setting/account', '/v1/setting/profile']) {
    assert.equal((await app.inject(url)).json().errorCode, 'error:NL');
  }
  for (const [method, url] of [
    ['PUT', '/v1/setting/account'],
    ['PUT', '/v1/setting/regional-preferences'],
    ['PUT', '/v1/setting/profile'],
    ['PUT', '/v1/setting/social'],
    ['DELETE', '/v1/setting/avatar'],
    ['DELETE', '/v1/setting/cover'],
  ] as const) {
    const denied = await app.inject({ method, url, headers: headers() });
    assert.equal(denied.json().errorCode, 'error:NL', `${method} ${url}`);
  }
  const profileApi = await app.inject({ url: '/v1/setting/profile', headers: headers(1) });
  assert.equal(profileApi.json().body.avatar, 'https://blog.example/resources/media/writer.png');
  assert.equal(profileApi.json().body.cover, null);
});

test('reads and updates account name and regional preferences using the legacy envelopes', async () => {
  const read = await app.inject({ url: '/v1/setting/account', headers: headers(1) });
  assert.equal(read.statusCode, 200);
  const account = read.json();
  assert.equal(account.status, 'DONE');
  assert.equal(account.body.username, 'writer');
  assert.equal(account.body.name, 'Writer Name');
  assert.equal(account.body.createdDate, '2024-03-03');
  assert.equal(account.body.regionalPreferences.language, null);
  assert.equal(account.body.has2fa, false);
  assert.ok(account.body.regionalPreferences.timeZones.includes('UTC'));

  const name = await app.inject({
    method: 'PUT',
    url: '/v1/setting/account',
    headers: { ...headers(1), 'content-type': 'application/x-www-form-urlencoded' },
    payload: form([['name', 'Updated Name']]),
  });
  assert.deepEqual(name.json(), { status: 'DONE', body: {} });
  const [updatedUser] = await db.$queryRaw<Array<{ name: string }>>`SELECT name FROM "User" WHERE id = 1`;
  assert.equal(updatedUser.name, 'Updated Name');

  const tooLongName = await app.inject({
    method: 'PUT',
    url: '/v1/setting/account',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { name: 'x'.repeat(31) },
  });
  assert.equal(tooLongName.json().errorCode, 'error:VA');

  const regional = await app.inject({
    method: 'PUT',
    url: '/v1/setting/regional-preferences',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { language: 'ko', timeZone: 'UTC' },
  });
  assert.deepEqual(regional.json(), { status: 'DONE', body: {} });
  const regionalRead = await app.inject({ url: '/v1/setting/account', headers: headers(1) });
  assert.equal(regionalRead.json().body.regionalPreferences.language, 'ko');
  assert.equal(regionalRead.json().body.regionalPreferences.timeZone, 'UTC');

  const invalidRegional = await app.inject({
    method: 'PUT',
    url: '/v1/setting/regional-preferences',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { language: 'not-supported', timeZone: 'Nowhere/Nozone' },
  });
  assert.equal(invalidRegional.json().errorCode, 'error:VA');
  assert.equal(invalidRegional.json().messageKey, 'settings.regional_preferences.invalid_language');

  const denied = await app.inject({
    method: 'PUT',
    url: '/v1/setting/account',
    headers: headers(1, false),
    payload: { name: 'No CSRF' },
  });
  assert.equal(denied.statusCode, 403);

  const inheritedLanguage = await app.inject({
    method: 'PUT',
    url: '/v1/setting/regional-preferences',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { language: null, timeZone: 'Asia/Seoul' },
  });
  assert.deepEqual(inheritedLanguage.json(), { status: 'DONE', body: {} });
  const pageRegionalRead = await app.inject({ url: '/v1/setting/account', headers: headers(1) });
  assert.equal(pageRegionalRead.json().body.name, 'Updated Name');
  assert.equal(pageRegionalRead.json().body.regionalPreferences.language, null);
  assert.equal(pageRegionalRead.json().body.regionalPreferences.timeZone, 'Asia/Seoul');
});

test('delegates password-bearing account changes to the injected reauthentication handler', async () => {
  const response = await app.inject({
    method: 'PUT',
    url: '/v1/setting/account',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { username: 'newname', name: 'New Name', password: 'NewPassword123!' },
  });
  assert.deepEqual(response.json(), { status: 'DONE', body: { delegated: true } });
  assert.deepEqual(delegatedPayload, { username: 'newname', name: 'New Name', password: 'NewPassword123!' });
  const [user] = await db.$queryRaw<
    Array<{ username: string; name: string }>
  >`SELECT username, name FROM "User" WHERE id = 1`;
  assert.deepEqual(user, { username: 'writer', name: 'Writer Name' });
});

test('updates profile safely through the API', async () => {
  const unsafe = await app.inject({
    method: 'PUT',
    url: '/v1/setting/profile',
    headers: { ...headers(1), 'content-type': 'application/x-www-form-urlencoded' },
    payload: form([
      ['bio', 'Should not persist'],
      ['homepage', 'javascript:alert(1)'],
    ]),
  });
  assert.equal(unsafe.json().errorCode, 'error:VA');
  const [unchanged] = await db.$queryRaw<
    Array<{ bio: string; homepage: string }>
  >`SELECT bio, homepage FROM "Profile" WHERE userId = 1`;
  assert.deepEqual(unchanged, { bio: 'Writer bio', homepage: 'https://writer.example' });

  const updated = await app.inject({
    method: 'PUT',
    url: '/v1/setting/profile',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { bio: 'Updated bio', homepage: 'https://example.test/profile' },
  });
  assert.deepEqual(updated.json(), { status: 'DONE', body: {} });

  const read = await app.inject({ url: '/v1/setting/profile', headers: headers(1) });
  assert.equal(read.json().body.bio, 'Updated bio');
  assert.equal(read.json().body.homepage, 'https://example.test/profile');
});

test('applies legacy social-link create, update, order and delete without crossing users', async () => {
  const read = await app.inject({ url: '/v1/setting/profile', headers: headers(1) });
  assert.deepEqual(read.json().body.social, [{ id: 1, name: 'github', value: 'https://github.com/writer', order: 1 }]);

  const [linkBefore] = await db.$queryRaw<
    Array<{ updatedDate: string }>
  >`SELECT CAST(updatedAt AS TEXT) AS updatedDate FROM "SocialLink" WHERE id = 1`;
  const updated = await app.inject({
    method: 'PUT',
    url: '/v1/setting/social',
    headers: { ...headers(1), 'content-type': 'application/x-www-form-urlencoded' },
    payload: form([
      ['update', '1,github,https://github.com/updated,3'],
      ['create', 'threads,https://threads.example/writer,1'],
      ['delete', '2'],
    ]),
  });
  assert.equal(updated.json().status, 'DONE');
  assert.deepEqual(
    updated.json().body.map((link: { name: string }) => link.name),
    ['threads', 'github'],
  );
  const [ownLink] = await db.$queryRaw<
    Array<{ value: string; order: number }>
  >`SELECT url AS value, "order" AS "order" FROM "SocialLink" WHERE id = 1`;
  assert.deepEqual(ownLink, { value: 'https://github.com/updated', order: 3 });
  const [linkAfter] = await db.$queryRaw<
    Array<{ updatedDate: string }>
  >`SELECT CAST(updatedAt AS TEXT) AS updatedDate FROM "SocialLink" WHERE id = 1`;
  assert.equal(linkAfter.updatedDate, linkBefore.updatedDate);
  const [privateLink] = await db.$queryRaw<
    Array<{ value: string }>
  >`SELECT url AS value FROM "SocialLink" WHERE id = 3`;
  assert.equal(privateLink.value, 'https://github.com/other');

  const crossUserUpdate = await app.inject({
    method: 'PUT',
    url: '/v1/setting/social',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { update: '3,github,https://attacker.example,1', create: '', delete: '' },
  });
  assert.equal(crossUserUpdate.json().errorCode, 'error:VA');
  const [stillPrivate] = await db.$queryRaw<
    Array<{ value: string }>
  >`SELECT url AS value FROM "SocialLink" WHERE id = 3`;
  assert.equal(stillPrivate.value, 'https://github.com/other');

  const badSeparator = await app.inject({
    method: 'PUT',
    url: '/v1/setting/social',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { update: '', create: 'github,https://example.test/a&b,2', delete: '' },
  });
  assert.equal(badSeparator.json().errorCode, 'error:VA');

  const removed = await app.inject({
    method: 'PUT',
    url: '/v1/setting/social',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { update: '', create: '', delete: '1' },
  });
  assert.equal(removed.json().status, 'DONE', removed.body);
  const afterDelete = await app.inject({ url: '/v1/setting/profile', headers: headers(1) });
  assert.deepEqual(afterDelete.json().body.social, [
    { id: 4, name: 'threads', value: 'https://threads.example/writer', order: 1 },
  ]);
});

test('reports a failed social link save as a server error', async () => {
  const database = new DatabaseSync(databasePath);
  database.exec('ALTER TABLE "SocialLink" RENAME TO "SocialLinkAway"');
  try {
    const response = await app.inject({
      method: 'PUT',
      url: '/v1/setting/social',
      headers: { ...headers(1), 'content-type': 'application/x-www-form-urlencoded' },
      payload: form([['create', 'threads,https://threads.example/writer,1']]),
    });
    assert.equal(response.statusCode, 500);
  } finally {
    database.exec('ALTER TABLE "SocialLinkAway" RENAME TO "SocialLink"');
    database.close();
  }
});

test('stores bounded profile images atomically under the owner media directory', async () => {
  const image = await sharp({ create: { width: 80, height: 40, channels: 3, background: { r: 18, g: 90, b: 170 } } })
    .png()
    .toBuffer();
  for (const kind of ['avatar', 'cover'] as const) {
    const request = multipart([
      { name: 'csrfmiddlewaretoken', value: csrfToken },
      { name: kind, filename: 'client-controlled-name.png', contentType: 'image/png', value: image },
    ]);
    const response = await app.inject({
      method: 'POST',
      url: `/v1/setting/${kind}`,
      headers: { ...headers(1), 'content-type': request.contentType },
      payload: request.payload,
    });
    assert.deepEqual(response.json().status, 'DONE');
    assert.match(
      response.json().body.url,
      new RegExp(
        `^/resources/media/images/avatar/[a-f0-9]{2}/writer/${kind === 'avatar' ? 'a' : 'c'}[a-f0-9]{32}\\.png$`,
      ),
    );

    const [profile] = await db.$queryRaw<
      Array<{ avatar: string; cover: string }>
    >`SELECT avatar, cover FROM "Profile" WHERE userId = 1`;
    const savedPath = kind === 'avatar' ? profile.avatar : profile.cover;
    assert.match(
      savedPath,
      new RegExp(`^images/avatar/[a-f0-9]{2}/writer/${kind === 'avatar' ? 'a' : 'c'}[a-f0-9]{32}\\.png$`),
    );
    const bytes = await readFile(join(mediaRoot, ...savedPath.split('/')));
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.format, 'png');
    assert.equal(metadata.width, 80);
    assert.equal(metadata.height, 40);
  }

  const filesBeforeFailedSave = await readdir(
    join(mediaRoot, ...legacyImagePath('writer', 'avatar', 'probe.png').split('/').slice(0, -1)),
  );
  await db.$executeRaw`DELETE FROM "Profile" WHERE userId = 1`;
  const failedUpload = multipart([{ name: 'avatar', filename: 'avatar.png', contentType: 'image/png', value: image }]);
  const failed = await app.inject({
    method: 'POST',
    url: '/v1/setting/avatar',
    headers: { ...headers(1), 'content-type': failedUpload.contentType },
    payload: failedUpload.payload,
  });
  assert.equal(failed.statusCode, 500);
  const ownedDirectory = join(mediaRoot, ...legacyImagePath('writer', 'avatar', 'probe.png').split('/').slice(0, -1));
  assert.deepEqual(await readdir(ownedDirectory), filesBeforeFailedSave);
});

test('rejects invalid, oversized-dimension, and CSRF-free profile image uploads', async () => {
  const smallImage = await sharp({ create: { width: 16, height: 16, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const oversizedDimensions = Buffer.from(smallImage);
  oversizedDimensions.writeUInt32BE(4001, 16);
  oversizedDimensions.writeUInt32BE(4001, 20);
  for (const bytes of [
    Buffer.from('not an image'),
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    oversizedDimensions,
  ]) {
    const request = multipart([{ name: 'avatar', filename: 'profile.png', contentType: 'image/png', value: bytes }]);
    const response = await app.inject({
      method: 'POST',
      url: '/v1/setting/avatar',
      headers: { ...headers(1), 'content-type': request.contentType },
      payload: request.payload,
    });
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().errorCode, 'error:VA');
  }

  const tooLargeRequest = multipart([
    { name: 'avatar', filename: 'profile.png', contentType: 'image/png', value: Buffer.alloc(10 * 1024 * 1024 + 1) },
  ]);
  const tooLarge = await app.inject({
    method: 'POST',
    url: '/v1/setting/avatar',
    headers: { ...headers(1), 'content-type': tooLargeRequest.contentType },
    payload: tooLargeRequest.payload,
  });
  assert.equal(tooLarge.statusCode, 413);

  const noCsrfRequest = multipart([
    { name: 'avatar', filename: 'profile.png', contentType: 'image/png', value: smallImage },
  ]);
  const noCsrf = await app.inject({
    method: 'POST',
    url: '/v1/setting/avatar',
    headers: { ...headers(1, false), 'content-type': noCsrfRequest.contentType },
    payload: noCsrfRequest.payload,
  });
  assert.equal(noCsrf.statusCode, 403);
  const [profile] = await db.$queryRaw<Array<{ avatar: string }>>`SELECT avatar FROM "Profile" WHERE userId = 1`;
  assert.equal(profile.avatar, 'writer.png');
  assert.deepEqual(await readdir(mediaRoot), []);
});

test('resets only the signed-in author avatar and requires CSRF', async () => {
  const avatarPath = legacyImagePath('writer', 'avatar', 'Test.png');
  const avatarFile = join(mediaRoot, ...avatarPath.split('/'));
  await mkdir(join(avatarFile, '..'), { recursive: true });
  await writeFile(avatarFile, 'synthetic avatar');
  await db.profile.update({ where: { userId: 1 }, data: { avatar: avatarPath, cover: 'retained-cover.png' } });
  const withoutCsrf = await app.inject({ method: 'DELETE', url: '/v1/setting/avatar', headers: headers(1, false) });
  assert.equal(withoutCsrf.statusCode, 403);
  assert.equal((await db.profile.findUniqueOrThrow({ where: { userId: 1 } })).avatar, avatarPath);
  assert.equal(await readFile(avatarFile, 'utf8'), 'synthetic avatar');

  const reader = await app.inject({ method: 'DELETE', url: '/v1/setting/avatar', headers: headers(2) });
  assert.equal(reader.json().errorCode, 'error:AT');
  assert.equal((await db.profile.findUniqueOrThrow({ where: { userId: 2 } })).avatar, 'other.png');

  const reset = await app.inject({ method: 'DELETE', url: '/v1/setting/avatar', headers: headers(1) });
  assert.deepEqual(reset.json(), { status: 'DONE', body: { url: '/resources/avatars/writer.svg' } });
  const profile = await db.profile.findUniqueOrThrow({ where: { userId: 1 } });
  assert.equal(profile.avatar, '');
  assert.equal(profile.cover, 'retained-cover.png');
  assert.equal((await db.profile.findUniqueOrThrow({ where: { userId: 2 } })).avatar, 'other.png');
  await assert.rejects(readFile(avatarFile), { code: 'ENOENT' });
  const reloaded = await app.inject({ url: '/v1/setting/profile', headers: headers(1) });
  assert.equal(reloaded.json().body.hasAvatar, false);
  assert.equal(reloaded.json().body.avatar, 'https://blog.example/resources/avatars/writer.svg');
  const again = await app.inject({ method: 'DELETE', url: '/v1/setting/avatar', headers: headers(1) });
  assert.deepEqual(again.json(), reset.json());

  for (const retainedPath of [
    legacyImagePath('other', 'avatar', 'Keep.png'),
    legacyImagePath('writer', 'cover', 'Keep.png'),
  ]) {
    const retainedFile = join(mediaRoot, ...retainedPath.split('/'));
    await mkdir(join(retainedFile, '..'), { recursive: true });
    await writeFile(retainedFile, 'must remain');
    await db.profile.update({ where: { userId: 1 }, data: { avatar: retainedPath } });
    const scoped = await app.inject({ method: 'DELETE', url: '/v1/setting/avatar', headers: headers(1) });
    assert.equal(scoped.json().status, 'DONE');
    assert.equal(await readFile(retainedFile, 'utf8'), 'must remain');
  }
});

test('keeps the profile image and column when clearing the database value fails', async () => {
  const avatarPath = legacyImagePath('writer', 'avatar', 'Trigger.png');
  const avatarFile = join(mediaRoot, ...avatarPath.split('/'));
  await mkdir(join(avatarFile, '..'), { recursive: true });
  await writeFile(avatarFile, 'synthetic avatar');
  await db.profile.update({ where: { userId: 1 }, data: { avatar: avatarPath } });
  const fixture = new DatabaseSync(databasePath);
  fixture.exec(`
    CREATE TRIGGER reject_profile_avatar_clear BEFORE UPDATE OF avatar ON "Profile"
    WHEN OLD.userId = 1 AND NEW.avatar = ''
    BEGIN SELECT RAISE(ABORT, 'blocked avatar reset'); END;
  `);
  fixture.close();

  const response = await app.inject({ method: 'DELETE', url: '/v1/setting/avatar', headers: headers(1) });
  assert.equal(response.statusCode, 500);
  assert.equal((await db.profile.findUniqueOrThrow({ where: { userId: 1 } })).avatar, avatarPath);
  assert.equal(await readFile(avatarFile, 'utf8'), 'synthetic avatar');
});

for (const kind of ['avatar', 'cover'] as const) {
  test(`removes only scoped ${kind} files and leaves symlink targets untouched`, async () => {
    const coverPath = legacyImagePath('writer', kind, 'Test.png');
    const coverFile = join(mediaRoot, ...coverPath.split('/'));
    await mkdir(join(coverFile, '..'), { recursive: true, mode: 0o700 });
    await writeFile(coverFile, 'synthetic cover', { mode: 0o600 });
    await db.profile.update({ where: { userId: 1 }, data: { [kind]: coverPath } });
    const removed = await app.inject({ method: 'DELETE', url: `/v1/setting/${kind}`, headers: headers(1) });
    assert.deepEqual(removed.json(), {
      status: 'DONE',
      body: { url: kind === 'cover' ? null : '/resources/avatars/writer.svg' },
    });
    await assert.rejects(readFile(coverFile), { code: 'ENOENT' });
    const cleared = await db.profile.findUniqueOrThrow({ where: { userId: 1 } });
    assert.equal(cleared[kind], '');

    const outsideDirectory = join(directory, 'outside-profile-media');
    await mkdir(outsideDirectory, { recursive: true, mode: 0o700 });
    const outsideFile = join(outsideDirectory, `${kind === 'avatar' ? 'a' : 'c'}Test.png`);
    await writeFile(outsideFile, 'must remain', { mode: 0o600 });
    const userDirectory = join(mediaRoot, ...coverPath.split('/').slice(0, -1));
    await rm(userDirectory, { recursive: true, force: true });
    await mkdir(join(userDirectory, '..'), { recursive: true, mode: 0o700 });
    await symlink(outsideDirectory, userDirectory, 'dir');
    await db.profile.update({ where: { userId: 1 }, data: { [kind]: coverPath } });
    const escaped = await app.inject({ method: 'DELETE', url: `/v1/setting/${kind}`, headers: headers(1) });
    assert.equal(escaped.json().status, 'DONE');
    assert.equal(await readFile(outsideFile, 'utf8'), 'must remain');

    await rm(userDirectory, { recursive: true, force: true });
    await mkdir(userDirectory, { recursive: true });
    const otherFile = join(mediaRoot, ...legacyImagePath('other', kind, 'Keep.png').split('/'));
    await mkdir(join(otherFile, '..'), { recursive: true });
    await writeFile(otherFile, 'other account image');
    await symlink(otherFile, coverFile);
    await db.profile.update({ where: { userId: 1 }, data: { [kind]: coverPath } });
    const alias = await app.inject({ method: 'DELETE', url: `/v1/setting/${kind}`, headers: headers(1) });
    assert.equal(alias.json().status, 'DONE');
    assert.equal(await readFile(otherFile, 'utf8'), 'other account image');
  });
}

test('restricts about editing to its owner and sanitizes saved HTML', async () => {
  const anonymous = await app.inject({ method: 'POST', url: '/@writer/about/edit' });
  assert.equal(anonymous.statusCode, 302);

  await db.profile.update({ where: { userId: 2 }, data: { role: 'EDITOR' } });
  const notOwner = await app.inject({
    method: 'POST',
    url: '/@other/about/edit',
    headers: { ...headers(1), 'content-type': 'application/x-www-form-urlencoded' },
    payload: form([
      ['csrfmiddlewaretoken', csrfToken],
      ['aboutMarkdown', 'Not mine'],
    ]),
  });
  assert.equal(notOwner.statusCode, 403);

  const saved = await app.inject({
    method: 'POST',
    url: '/@writer/about/edit',
    headers: { ...headers(1), 'content-type': 'application/x-www-form-urlencoded' },
    payload: form([
      ['csrfmiddlewaretoken', csrfToken],
      ['aboutMarkdown', '# Hello\n\n<script>alert(2)</script>\n\n[Safe link](https://example.com)'],
    ]),
  });
  assert.equal(saved.json().status, 'success');
  const [savedProfile] = await db.$queryRaw<
    Array<{ aboutMarkdown: string; aboutHtml: string }>
  >`SELECT aboutMarkdown, aboutHtml FROM "Profile" WHERE userId = 1`;
  assert.match(savedProfile.aboutHtml, /<h\d[^>]*>Hello/);
  assert.doesNotMatch(savedProfile.aboutHtml, /<script>/);

  const editorSave = await app.inject({
    method: 'POST',
    url: '/@writer/about/edit',
    headers: { ...headers(1), 'content-type': 'application/x-www-form-urlencoded' },
    payload: form([
      ['csrfmiddlewaretoken', csrfToken],
      [
        'aboutHtml',
        '<h2>Editor intro</h2><p>I write <strong>about</strong> code.</p><script>alert(3)</script><p><img src="/resources/media/images/content/2026/12/1/me.png"></p>',
      ],
    ]),
  });
  assert.equal(editorSave.json().status, 'success', editorSave.body);
  const [editorProfile] = await db.$queryRaw<
    Array<{ aboutMarkdown: string; aboutHtml: string }>
  >`SELECT aboutMarkdown, aboutHtml FROM "Profile" WHERE userId = 1`;
  assert.match(editorProfile.aboutHtml, /<h2[^>]*>Editor intro<\/h2>/);
  assert.match(editorProfile.aboutHtml, /<img src="\/resources\/media\/images\/content\/2026\/12\/1\/me\.png"/);
  assert.doesNotMatch(editorProfile.aboutHtml, /<script>/);
  assert.equal(editorSave.json().aboutHtml, editorProfile.aboutHtml);
  assert.match(editorProfile.aboutMarkdown, /^## Editor intro/);
  assert.match(editorProfile.aboutMarkdown, /I write \*\*about\*\* code\./);
  assert.doesNotMatch(editorProfile.aboutMarkdown, /alert/);

  const apiSave = await app.inject({
    method: 'PUT',
    url: '/v1/users/@writer',
    headers: { ...headers(1), 'content-type': 'application/json' },
    payload: { about: true, aboutMarkdown: 'API **save**' },
  });
  assert.deepEqual(apiSave.json(), { status: 'DONE', body: {} });
  const unauthorizedSave = await app.inject({
    method: 'PUT',
    url: '/v1/users/@writer',
    headers: { ...headers(2), 'content-type': 'application/json' },
    payload: { about: true, aboutMarkdown: 'Not mine' },
  });
  assert.equal(unauthorizedSave.json().errorCode, 'error:AT');
  const missingCsrf = await app.inject({
    method: 'PUT',
    url: '/v1/users/@writer',
    headers: { ...headers(1, false), 'content-type': 'application/json' },
    payload: { about: true, aboutMarkdown: 'No CSRF' },
  });
  assert.equal(missingCsrf.statusCode, 403);
  const anonymousSave = await app.inject({
    method: 'PUT',
    url: '/v1/users/@writer',
    headers: { 'content-type': 'application/json' },
    payload: { about: true, aboutMarkdown: 'No login' },
  });
  assert.equal(anonymousSave.json().errorCode, 'error:NL');
  const [kept] = await db.$queryRaw<
    Array<{ aboutMarkdown: string }>
  >`SELECT aboutMarkdown FROM "Profile" WHERE userId = 1`;
  assert.equal(kept.aboutMarkdown, 'API **save**');
});
