import { randomBytes } from 'node:crypto';
import { rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import sharp from 'sharp';
import { logError } from '../../../platform/error-log.js';
import { cleanMediaName } from './library-references.js';
import { findPublicFile } from './public-files.js';

const thumbnailSuffix = '.minify.webp';
const thumbnailWidth = 750;
const resizableImage = /^images\/(?:content|title)\/.+\.(?:jpe?g|png|webp)$/i;
const pending = new Map<string, Promise<string>>();
let lastJob: Promise<unknown> = Promise.resolve();

async function createThumbnail(root: string, original: string): Promise<string> {
  const thumbnail = `${original}${thumbnailSuffix}`;
  const target = resolve(root, thumbnail);
  const working = resolve(dirname(target), `.thumbnail-${randomBytes(12).toString('hex')}`);
  try {
    await sharp(resolve(root, original), { failOn: 'error', limitInputPixels: 30_000_000 })
      .rotate()
      .resize({ width: thumbnailWidth, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(working);
    await rename(working, target);
    if (await findPublicFile(root, original)) return thumbnail;
    await rm(target, { force: true });
  } catch (error) {
    await rm(working, { force: true }).catch(() => undefined);
    logError('BLEX could not create a cover thumbnail.', error);
  }
  return original;
}

export async function findCoverThumbnail(root: string, path: string, writable: boolean): Promise<string | null> {
  if (!path.endsWith(thumbnailSuffix)) return null;
  const original = path.slice(0, -thumbnailSuffix.length);
  if (!resizableImage.test(original)) return null;
  const stored = await findPublicFile(root, original);
  if (!stored || !writable || stored !== original || cleanMediaName(original) !== original) return stored;

  const running = pending.get(original);
  if (running) return running;
  const job = lastJob.then(() => createThumbnail(root, original)).finally(() => pending.delete(original));
  pending.set(original, job);
  lastJob = job.catch(() => undefined);
  return job;
}
