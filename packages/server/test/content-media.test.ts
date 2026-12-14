import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import Fastify from 'fastify';
import sharp from 'sharp';
import { registerContentMedia } from '../src/features/media/content-media.js';
import { accountTables, createMigratedTables, insertRow } from './fixtures/migrated-database.js';
import { captureErrors } from './support/captured-errors.js';
import { openPrisma, temporaryDirectory } from './support/database.js';

test('validates and deduplicates photo uploads while logging unexpected upload failures', async () => {
  const { path: directory, cleanup: removeDirectory } = await temporaryDirectory('content-media');
  const dbPath = join(directory, 'test.sqlite3');
  const fixture = new DatabaseSync(dbPath);
  createMigratedTables(fixture, 'UploadedImage');
  createMigratedTables(fixture, ...accountTables);
  insertRow(fixture, 'User', { id: 7, username: 'writer' });
  fixture.close();
  const db = openPrisma(dbPath, { pooled: true });
  const app = Fastify();
  registerContentMedia(app, db, {
    mediaRoot: directory,
    currentUser: async () => ({ id: 7, hasEditorRole: true }),
    validateCsrf: (request) => request.headers['x-test-origin'] === 'valid',
  });
  const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#0077ff' } })
    .png()
    .toBuffer();
  const upload = (buffer: Buffer, filename: string, validated = true) => {
    const boundary = 'blex-test-media-boundary';
    return app.inject({
      method: 'POST',
      url: '/v1/image',
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'x-test-origin': validated ? 'valid' : 'invalid',
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        buffer,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
  };
  try {
    assert.equal((await upload(png, 'example.png', false)).statusCode, 403);
    const rejected = await captureErrors(async () => {
      assert.equal((await upload(Buffer.from('invalid image'), 'invalid.png')).json().status, 'ERROR');
    });
    assert.deepEqual(rejected, []);
    const original = await upload(png, 'example.png');
    assert.equal(original.json().status, 'DONE', original.body);
    const { url } = original.json().body;
    const output = join(directory, url.slice('/resources/media/'.length));
    assert.equal((await stat(output)).isFile(), true);
    assert.equal((await sharp(`${output}.preview.jpg`).metadata()).format, 'jpeg');
    assert.equal((await upload(png, 'same-file.png')).json().body.url, url);
    assert.equal(await db.uploadedImage.count(), 1);

    await db.$executeRaw`ALTER TABLE "UploadedImage" RENAME TO "UploadedImageAway"`;
    const [failure] = await captureErrors(async () => {
      assert.equal((await upload(png, 'example.png')).json().errorCode, 'error:RJ');
    });
    assert.match(failure ?? '', /^BLEX could not store an upload\.\n.*P2021/);
  } finally {
    await app.close();
    await db.$disconnect();
    await removeDirectory();
  }
});
