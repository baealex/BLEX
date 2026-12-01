import type { Prisma, PrismaClient } from '@prisma/client';

export const mediaCategories = ['content', 'title', 'avatar'] as const;

export type MediaCategory = (typeof mediaCategories)[number];

export type MediaUseType =
  | 'post'
  | 'postHistory'
  | 'comment'
  | 'profile'
  | 'series'
  | 'staticPage'
  | 'formTemplate'
  | 'notice'
  | 'banner'
  | 'workLog'
  | 'siteScript';

export interface MediaUse {
  type: MediaUseType;
  id: number;
}

type Database = PrismaClient | Prisma.TransactionClient;

interface SourceRow {
  cursor: number;
  use: MediaUse;
  keys: Set<string>;
}

type SourceReader = (db: Database, cursor: number | null, terms: readonly string[] | null) => Promise<SourceRow[]>;

const referencePattern = /images\/(content|title|avatar)\/([^?#\s"'<>)]*)/gi;
const batchSize = 200;

export function cleanMediaName(name: string): string {
  let cleaned = name;
  if (cleaned.includes('.preview')) cleaned = cleaned.split('.preview')[0] ?? cleaned;
  if (cleaned.includes('.minify')) cleaned = cleaned.split('.minify')[0] ?? cleaned;
  return cleaned;
}

function referenceName(value: string): string {
  const last = value.replaceAll('\\', '/').split('/').at(-1) ?? '';
  try {
    return cleanMediaName(decodeURIComponent(last));
  } catch {
    return cleanMediaName(last);
  }
}

export function mediaKey(category: string, name: string): string {
  return `${category.toLowerCase()}/${name}`;
}

function nameOfKey(key: string): string {
  return key.slice(key.indexOf('/') + 1);
}

function keysOf(texts: Array<string | null>, stored: Array<[MediaCategory, string | null]> = []): Set<string> {
  const keys = new Set<string>();
  for (const value of [...texts, ...stored.map(([, path]) => path)]) {
    if (!value) continue;
    for (const match of value.matchAll(referencePattern)) {
      const name = referenceName(match[2] ?? '');
      if (name) keys.add(mediaKey(match[1] ?? '', name));
    }
  }
  for (const [category, path] of stored) {
    const name = path ? referenceName(path.split(/[?#]/, 1)[0] ?? '') : '';
    if (name) keys.add(mediaKey(category, name));
  }
  return keys;
}

const after = (cursor: number | null) => (cursor === null ? undefined : { gt: cursor });

const containing = (terms: readonly string[]) => terms.map((term) => ({ contains: term }));

const sources: SourceReader[] = [
  async (db, cursor, terms) =>
    (
      await db.post.findMany({
        where: { id: after(cursor), ...(terms && { OR: containing(terms).map((image) => ({ image })) }) },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, image: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'post', id: row.id }, keys: keysOf([], [['title', row.image]]) })),
  async (db, cursor, terms) =>
    (
      await db.postContent.findMany({
        where: { postId: after(cursor), ...(terms && { OR: containing(terms).map((html) => ({ html })) }) },
        orderBy: { postId: 'asc' },
        take: batchSize,
        select: { postId: true, html: true },
      })
    ).map((row) => ({ cursor: row.postId, use: { type: 'post', id: row.postId }, keys: keysOf([row.html]) })),
  async (db, cursor, terms) =>
    (
      await db.postRevision.findMany({
        where: { id: after(cursor), ...(terms && { OR: containing(terms).map((content) => ({ content })) }) },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, postId: true, content: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'postHistory', id: row.postId }, keys: keysOf([row.content]) })),
  async (db, cursor, terms) =>
    (
      await db.comment.findMany({
        where: {
          id: after(cursor),
          ...(terms && { OR: containing(terms).flatMap((filter) => [{ markdown: filter }, { html: filter }]) }),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, markdown: true, html: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'comment', id: row.id }, keys: keysOf([row.markdown, row.html]) })),
  async (db, cursor, terms) =>
    (
      await db.profile.findMany({
        where: {
          userId: after(cursor),
          ...(terms && {
            OR: containing(terms).flatMap((filter) => [
              { aboutMarkdown: filter },
              { aboutHtml: filter },
              { avatar: filter },
              { cover: filter },
            ]),
          }),
        },
        orderBy: { userId: 'asc' },
        take: batchSize,
        select: { userId: true, aboutMarkdown: true, aboutHtml: true, avatar: true, cover: true },
      })
    ).map((row) => ({
      cursor: row.userId,
      use: { type: 'profile', id: row.userId },
      keys: keysOf(
        [row.aboutMarkdown, row.aboutHtml],
        [
          ['avatar', row.avatar],
          ['avatar', row.cover],
        ],
      ),
    })),
  async (db, cursor, terms) =>
    (
      await db.series.findMany({
        where: {
          id: after(cursor),
          ...(terms && {
            OR: containing(terms).flatMap((filter) => [{ descriptionMarkdown: filter }, { descriptionHtml: filter }]),
          }),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, descriptionMarkdown: true, descriptionHtml: true },
      })
    ).map((row) => ({
      cursor: row.id,
      use: { type: 'series', id: row.id },
      keys: keysOf([row.descriptionMarkdown, row.descriptionHtml]),
    })),
  async (db, cursor, terms) =>
    (
      await db.staticPage.findMany({
        where: { id: after(cursor), ...(terms && { OR: containing(terms).map((content) => ({ content })) }) },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, content: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'staticPage', id: row.id }, keys: keysOf([row.content]) })),
  async (db, cursor, terms) =>
    (
      await db.formTemplate.findMany({
        where: { id: after(cursor), ...(terms && { OR: containing(terms).map((content) => ({ content })) }) },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, content: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'formTemplate', id: row.id }, keys: keysOf([row.content]) })),
  async (db, cursor, terms) =>
    (
      await db.siteNotice.findMany({
        where: { id: after(cursor), ...(terms && { OR: containing(terms).map((url) => ({ url })) }) },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, url: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'notice', id: row.id }, keys: keysOf([row.url]) })),
  async (db, cursor, terms) =>
    (
      await db.siteBanner.findMany({
        where: { id: after(cursor), ...(terms && { OR: containing(terms).map((contentHtml) => ({ contentHtml })) }) },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, contentHtml: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'banner', id: row.id }, keys: keysOf([row.contentHtml]) })),
  async (db, cursor, terms) =>
    (
      await db.workLogEntry.findMany({
        where: {
          id: after(cursor),
          ...(terms && { OR: containing(terms).flatMap((filter) => [{ title: filter }, { text: filter }]) }),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, title: true, text: true },
      })
    ).map((row) => ({ cursor: row.id, use: { type: 'workLog', id: row.id }, keys: keysOf([row.title, row.text]) })),
  async (db, cursor, terms) =>
    (
      await db.siteSetting.findMany({
        where: {
          id: after(cursor),
          ...(terms && {
            OR: containing(terms).flatMap((filter) => [{ headerScript: filter }, { footerScript: filter }]),
          }),
        },
        orderBy: { id: 'asc' },
        take: batchSize,
        select: { id: true, headerScript: true, footerScript: true },
      })
    ).map((row) => ({
      cursor: row.id,
      use: { type: 'siteScript', id: row.id },
      keys: keysOf([row.headerScript, row.footerScript]),
    })),
];

async function eachReference(
  db: Database,
  terms: readonly string[] | null,
  visit: (key: string, use: MediaUse) => void,
): Promise<void> {
  for (const read of sources) {
    let cursor: number | null = null;
    for (;;) {
      const rows = await read(db, cursor, terms);
      for (const row of rows) for (const key of row.keys) visit(key, row.use);
      const last = rows.at(-1);
      if (!last || rows.length < batchSize) break;
      cursor = last.cursor;
    }
  }
}

export async function collectMediaUses(db: Database): Promise<Map<string, MediaUse[]>> {
  const uses = new Map<string, MediaUse[]>();
  await eachReference(db, null, (key, use) => {
    const list = uses.get(key);
    if (!list) uses.set(key, [use]);
    else if (!list.some((known) => known.type === use.type && known.id === use.id)) list.push(use);
  });
  return uses;
}

export async function findUsedMediaKeys(db: Database, keys: ReadonlySet<string>): Promise<Set<string>> {
  const used = new Set<string>();
  if (!keys.size) return used;
  const names = new Set([...keys].map(nameOfKey));
  const terms = [...new Set([...names].flatMap((name) => [name, encodeURIComponent(name)]))];
  await eachReference(db, terms, (key) => {
    if (keys.has(key)) used.add(key);
  });
  return used;
}
