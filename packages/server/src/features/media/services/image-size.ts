import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { findPublicFile } from './public-files.js';

export interface ImageSize {
  width: number;
  height: number;
}

const localImage = /^\/resources\/media\/(images\/(?:content|title)\/.+\.(?:jpe?g|png|gif|webp))$/i;
const rememberedSizes = 5000;
const sizes = new Map<string, ImageSize>();

export async function readImageSize(mediaRoot: string, url: string): Promise<ImageSize | null> {
  const path = localImage.exec(url)?.[1];
  if (!path) return null;
  const known = sizes.get(path);
  if (known) return known;
  try {
    const root = await realpath(mediaRoot);
    const stored = await findPublicFile(root, decodeURIComponent(path));
    if (!stored) return null;
    const { width, height } = (await sharp(resolve(root, stored)).metadata()).autoOrient;
    if (!width || !height) return null;
    const oldest = sizes.size >= rememberedSizes ? sizes.keys().next().value : undefined;
    if (oldest) sizes.delete(oldest);
    sizes.set(path, { width, height });
    return { width, height };
  } catch {
    return null;
  }
}
