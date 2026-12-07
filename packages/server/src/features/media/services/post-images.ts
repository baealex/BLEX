import type { Prisma } from '@prisma/client';
import { Parser } from 'htmlparser2';
import { cleanMediaName } from './library-references.js';

export interface PostImage {
  path: string;
  kind: 'body' | 'cover';
}

export function localImagePath(value: string, origin?: string): string | null {
  let path = value.trim();
  if (/^(?:https?:)?\/\//i.test(path)) {
    if (!origin) return null;
    try {
      const url = new URL(path, origin);
      if (url.host !== new URL(origin).host) return null;
      path = url.pathname;
    } catch {
      return null;
    }
  }
  path = path.split(/[?#]/, 1)[0] ?? '';
  try {
    path = decodeURIComponent(path);
  } catch {
    return null;
  }
  path = path.replace(/^\/?(?:resources\/media\/|media\/)?/, '');
  const parts = path.split('/');
  if (
    parts.length < 3 ||
    parts[0] !== 'images' ||
    !['content', 'title'].includes(parts[1] ?? '') ||
    parts.some((part) => !part || part === '.' || part === '..' || !/^[A-Za-z0-9._-]+$/.test(part))
  )
    return null;
  parts[parts.length - 1] = cleanMediaName(parts.at(-1) ?? '');
  return /\.(?:jpe?g|png|gif|webp|avif)$/i.test(parts.at(-1) ?? '') ? parts.join('/') : null;
}

export function extractPostImages(html: string, cover: string, origin?: string) {
  const images = new Map<string, PostImage>();
  let invalidUrls = 0;
  const add = (value: string, kind: PostImage['kind']) => {
    if (!value) return;
    const path = localImagePath(value, origin);
    if (path) images.set(`${kind}:${path}`, { path, kind });
    else {
      let candidate = value;
      if (/^(?:https?:)?\/\//i.test(value)) {
        try {
          const url = new URL(value, origin);
          candidate = origin && url.host === new URL(origin).host ? url.pathname : '';
        } catch {
          candidate = '';
        }
      }
      if (/^(?:\/?(?:resources\/media\/|media\/)?images\/)/i.test(candidate)) invalidUrls++;
    }
  };
  add(cover, 'cover');
  const parser = new Parser({
    onopentag(name, attributes) {
      if (name !== 'img' && name !== 'source') return;
      if (name === 'img') add(attributes.src ?? '', 'body');
      for (const candidate of (attributes.srcset ?? '').split(',')) add(candidate.trim().split(/\s+/)[0] ?? '', 'body');
    },
  });
  parser.end(html);
  return { images: [...images.values()], invalidUrls };
}

export async function syncPostImages(
  tx: Prisma.TransactionClient,
  post: { id: number; image: string; updatedAt: Date },
  html: string,
  origin?: string,
) {
  const extracted = extractPostImages(html, post.image, origin);
  await tx.postImageReference.deleteMany({ where: { postId: post.id } });
  for (let offset = 0; offset < extracted.images.length; offset += 1000) {
    await tx.postImageReference.createMany({
      data: extracted.images
        .slice(offset, offset + 1000)
        .map((image) => ({ ...image, postId: post.id, updatedAt: post.updatedAt })),
    });
  }
  return extracted.invalidUrls;
}

export async function touchPostImages(tx: Prisma.TransactionClient, postId: number, updatedAt: Date) {
  await tx.postImageReference.updateMany({ where: { postId }, data: { updatedAt } });
}
