import assert from 'node:assert/strict';
import { mkdir, readdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import sharp from 'sharp';
import { registerPublicMedia } from '../src/features/media/public-media.js';
import { captureErrors } from './support/captured-errors.js';
import { temporaryDirectory } from './support/database.js';

test('serves legacy media URLs and video ranges while keeping work-log files private', async () => {
  const { path: directory, cleanup: removeDirectory } = await temporaryDirectory('media-test');
  const media = join(directory, 'media');
  await mkdir(join(media, '_work_logs'), { recursive: true });
  await mkdir(join(media, 'public'));
  await writeFile(join(media, 'public', '테스트 video.mp4'), '0123456789');
  await writeFile(join(media, '_work_logs', 'private-file'), 'private');
  await writeFile(join(directory, 'outside'), 'outside');
  await symlink(join(media, '_work_logs', 'private-file'), join(media, 'public', 'private-alias'));
  await symlink(join(directory, 'outside'), join(media, 'public', 'outside-alias'));
  const app = Fastify();
  try {
    await registerPublicMedia(app, media, true);
    const path = `/resources/media/public/${encodeURIComponent('테스트 video.mp4')}`;
    const streamed = await app.inject({ url: path, headers: { range: 'bytes=2-4' } });
    assert.equal(streamed.statusCode, 206, streamed.body);
    assert.equal(streamed.body, '234');
    assert.equal(streamed.headers['content-range'], 'bytes 2-4/10');
    assert.equal(streamed.headers['content-security-policy'], 'sandbox');
    assert.equal(streamed.headers['x-content-type-options'], 'nosniff');
    assert.match(streamed.headers['cache-control'] ?? '', /max-age=3600/);

    for (const name of [
      '_work_logs',
      '_work_logs/private-file',
      'public/private-alias',
      'public/outside-alias',
      'public',
    ]) {
      assert.equal((await app.inject(`/resources/media/${name}`)).statusCode, 404, name);
    }
  } finally {
    await app.close();
    await removeDirectory();
  }
});

test('a cover without a usable thumbnail falls back to its original file', async () => {
  const { path: media, cleanup: removeDirectory } = await temporaryDirectory('thumbnail-test');
  const covers = join(media, 'images', 'title');
  await mkdir(covers, { recursive: true });
  const cover = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#0077ff' } })
    .png()
    .toBuffer();
  await writeFile(join(covers, 'cover.png'), cover);
  await writeFile(join(covers, 'broken.png'), 'not an image');
  await writeFile(join(covers, 'clip.mp4'), 'video');
  await mkdir(join(media, '_work_logs'));
  await writeFile(join(media, '_work_logs', 'private.png'), cover);
  const stored = await readdir(covers);
  const app = Fastify();
  const readOnlyApp = Fastify();
  const request = (server: typeof app, path: string) => server.inject(`/resources/media/${path}.minify.webp`);
  try {
    await registerPublicMedia(app, media, true);
    await registerPublicMedia(readOnlyApp, media, false);

    assert.deepEqual((await request(readOnlyApp, 'images/title/cover.png')).rawPayload, cover);
    const errors = await captureErrors(async () => {
      assert.equal((await request(app, 'images/title/broken.png')).body, 'not an image');
    });
    assert.match(errors[0] ?? '', /^BLEX could not create a cover thumbnail\./);
    for (const path of ['images/title/missing.png', 'images/title/clip.mp4', '_work_logs/private.png']) {
      assert.equal((await request(app, path)).statusCode, 404, path);
    }
    assert.deepEqual(await readdir(covers), stored, 'requests without a new thumbnail leave no files behind');

    const thumbnails = await Promise.all([1, 2, 3].map(() => request(app, 'images/title/cover.png')));
    for (const thumbnail of thumbnails) {
      assert.equal(thumbnail.headers['content-type'], 'image/webp');
      assert.equal((await sharp(thumbnail.rawPayload).metadata()).width, 750);
    }
    assert.equal((await request(app, 'images/title/cover.png.minify.webp')).statusCode, 200);
    assert.deepEqual((await readdir(covers)).sort(), [...stored, 'cover.png.minify.webp'].sort());
  } finally {
    await app.close();
    await readOnlyApp.close();
    await removeDirectory();
  }
});
