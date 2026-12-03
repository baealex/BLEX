import type { Prisma, PrismaClient } from '@prisma/client';
import type { AdminNotice } from '../types.js';
import { safeNavigationUrl } from './static-pages.js';
import { type ApiResult, type Body, isoDate, recordModeration, stringValue } from '../shared.js';

const noticeSelect = {
  id: true,
  title: true,
  url: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SiteNoticeSelect;

type NoticeRow = Prisma.SiteNoticeGetPayload<{ select: typeof noticeSelect }>;

function serializeNotice(row: NoticeRow): AdminNotice {
  return {
    id: row.id,
    title: row.title,
    url: safeNavigationUrl(row.url),
    isActive: row.isActive,
    createdDate: isoDate(row.createdAt),
    updatedDate: isoDate(row.updatedAt),
  };
}

function noticesIn(scope: 'global' | 'user', ownerId: number | null): Prisma.SiteNoticeWhereInput {
  return scope === 'global' ? { scope } : { scope, userId: ownerId ?? 0 };
}

export async function readNotices(
  db: PrismaClient,
  scope: 'global' | 'user' = 'global',
  ownerId: number | null = null,
): Promise<AdminNotice[]> {
  const rows = await db.siteNotice.findMany({
    where: noticesIn(scope, ownerId),
    orderBy: { createdAt: 'desc' },
    select: noticeSelect,
  });
  return rows.map(serializeNotice);
}

export async function readNotice(
  db: PrismaClient,
  id: number,
  scope: 'global' | 'user' = 'global',
  ownerId: number | null = null,
): Promise<AdminNotice | null> {
  const row = await db.siteNotice.findFirst({ where: { ...noticesIn(scope, ownerId), id }, select: noticeSelect });
  return row ? serializeNotice(row) : null;
}

export function noticePayload(body: Body): Body {
  const result: Body = {};
  for (const field of ['title', 'url'] as const) if (field in body) result[field] = stringValue(body[field]);
  if ('isActive' in body) result.isActive = body.isActive === true;
  return result;
}

export async function saveNotice(
  db: PrismaClient,
  userId: number,
  input: Body,
  id?: number,
  scope: 'global' | 'user' = 'global',
): Promise<ApiResult<AdminNotice>> {
  if (id === undefined && !stringValue(input.title)) return { ok: false, code: 'VA', message: 'Enter a notice title.' };
  if (id === undefined && !stringValue(input.url)) return { ok: false, code: 'VA', message: 'Enter a URL.' };
  const data: Prisma.SiteNoticeUpdateManyMutationInput = { updatedAt: new Date() };
  if ('title' in input) data.title = stringValue(input.title);
  if ('url' in input) data.url = stringValue(input.url);
  if ('isActive' in input) data.isActive = input.isActive === true;
  return db.$transaction(async (tx) => {
    const notice =
      id === undefined
        ? await tx.siteNotice.create({
            data: {
              scope,
              userId: scope === 'user' ? userId : null,
              title: stringValue(input.title),
              url: stringValue(input.url),
              isActive: input.isActive !== false,
            },
            select: noticeSelect,
          })
        : (
            await tx.siteNotice.updateManyAndReturn({
              where: { ...noticesIn(scope, userId), id },
              data,
              select: noticeSelect,
            })
          )[0];
    if (!notice) return { ok: false, code: 'NF', message: 'Notice not found.' };
    if (scope === 'global')
      await recordModeration(
        tx,
        userId,
        'sitenotice',
        notice.id,
        notice.title,
        id === undefined ? 1 : 2,
        id === undefined ? 'Created a global notice' : 'Updated a global notice',
      );
    return { ok: true, body: serializeNotice(notice) };
  });
}

export async function deleteGlobalNotice(db: PrismaClient, userId: number, id: number): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const where = { id, scope: 'global' } as const;
    const notice = await tx.siteNotice.findUnique({ where, select: { title: true } });
    if (!notice) return false;
    await tx.siteNotice.delete({ where });
    await recordModeration(tx, userId, 'sitenotice', id, notice.title, 3, 'Deleted a global notice');
    return true;
  });
}
