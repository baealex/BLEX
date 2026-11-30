import { systemMessage } from '../../../platform/messages.js';
import type { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { WorkLogShareStats, WorkLogShareView } from '@blex/contracts/work-logs';
import { visitSource, visitStatsFor, visitWindowStart } from '../../../platform/share-visits.js';
import { siteDayLabel, storedDay } from '../../../platform/site-day.js';
import { type EntryRow, entrySelect, newestFirst, oldestFirst, toEntryRow } from './logs.js';
import { PAGE_SIZE, arrayValue, pageFields } from '../shared.js';

interface ShareRow extends WorkLogShareView {
  logId: number;
  ownerId: number;
  ownerUsername: string;
  logTitle: string;
  logCreatedAt: string;
}

const inShare = (shareId: number) => ({ shares: { some: { id: shareId } } }) satisfies Prisma.WorkLogEntryWhereInput;

export async function readShare(db: PrismaClient, token: string): Promise<ShareRow | null> {
  const share = await db.workLogShare.findFirst({
    where: { token, log: { owner: { isActive: true } } },
    select: {
      id: true,
      token: true,
      headline: true,
      createdAt: true,
      logId: true,
      log: { select: { ownerId: true, title: true, createdAt: true, owner: { select: { username: true } } } },
    },
  });
  if (!share) return null;
  return {
    id: share.id,
    token: publicShareToken(share.token),
    headline: share.headline,
    createdAt: share.createdAt.toISOString(),
    logId: share.logId,
    ownerId: share.log.ownerId,
    ownerUsername: share.log.owner.username,
    logTitle: share.log.title,
    logCreatedAt: share.log.createdAt.toISOString(),
  };
}

export function countShares(db: PrismaClient, logId: number): Promise<number> {
  return db.workLogShare.count({ where: { logId } });
}

export async function readShares(db: PrismaClient, logId: number, page: number): Promise<WorkLogShareStats[]> {
  const rows = await db.workLogShare.findMany({
    where: { logId },
    select: { id: true, token: true, headline: true, createdAt: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
  });
  const shareIds = rows.map(({ id }) => id);
  const [bySource, byDay] = await Promise.all([
    db.workLogShareDailyView.groupBy({
      by: ['shareId', 'source'],
      where: { shareId: { in: shareIds } },
      _sum: { views: true },
    }),
    db.workLogShareDailyView.groupBy({
      by: ['shareId', 'day'],
      where: { shareId: { in: shareIds }, day: { gte: visitWindowStart() } },
      _sum: { views: true },
    }),
  ]);
  const visits = visitStatsFor(
    shareIds,
    bySource.map((row) => ({ id: row.shareId, source: row.source, count: row._sum.views ?? 0 })),
    byDay.map((row) => ({ id: row.shareId, day: row.day, count: row._sum.views ?? 0 })),
  );
  return rows.map((row, index) => ({
    ...row,
    token: publicShareToken(row.token),
    createdAt: row.createdAt.toISOString(),
    visits: visits[index],
  }));
}

/** Counts one reader's visit to the shared page on the site's calendar day, under the host they came from. */
export async function countShareView(db: PrismaClient, shareId: number, referer: string | undefined): Promise<void> {
  const day = storedDay(siteDayLabel());
  const today = await db.workLogShareDailyView.findMany({ where: { shareId, day }, select: { source: true } });
  const source = visitSource(referer, new Set(today.map((row) => row.source)));
  await db.workLogShareDailyView.upsert({
    where: { shareId_day_source: { shareId, day, source } },
    create: { shareId, day, source, views: 1 },
    update: { views: { increment: 1 } },
  });
}

export async function readSnapshotEntries(db: PrismaClient, shareId: number, page: number): Promise<EntryRow[]> {
  const entries = await db.workLogEntry.findMany({
    where: inShare(shareId),
    select: entrySelect,
    orderBy: oldestFirst,
    take: PAGE_SIZE,
    skip: (page - 1) * PAGE_SIZE,
  });
  return entries.map(toEntryRow);
}

export function entryCountForShare(db: PrismaClient, shareId: number): Promise<number> {
  return db.workLogEntry.count({ where: inShare(shareId) });
}

export async function latestSharedEntry(
  db: PrismaClient,
  shareId: number,
  imagesOnly = false,
): Promise<EntryRow | null> {
  const entry = await db.workLogEntry.findFirst({
    where: {
      ...inShare(shareId),
      attachment: { not: '' },
      ...(imagesOnly ? { mediaType: { startsWith: 'image/' } } : {}),
    },
    select: entrySelect,
    orderBy: newestFirst,
  });
  return entry ? toEntryRow(entry) : null;
}

export async function pageEntryForShareMedia(
  db: PrismaClient,
  shareId: number,
  logId: number,
  entryId: number,
): Promise<EntryRow | null> {
  const entry = await db.workLogEntry.findFirst({
    where: { ...inShare(shareId), id: entryId, logId, attachment: { not: '' } },
    select: entrySelect,
  });
  return entry ? toEntryRow(entry) : null;
}

export function selectedEntryIds(
  fields: Record<string, unknown>,
  allowEmpty = false,
): { ids: number[]; error?: string } {
  const values = [
    ...arrayValue(fields[pageFields.selectedEntries]).flatMap((value) => value.split(',')),
    ...arrayValue(fields.entries),
  ];
  if (values.length > 997) return { ids: [], error: systemMessage('A share link can contain up to 997 entries.') };
  if (values.some((value) => !/^\d{1,18}$/.test(value))) {
    return { ids: [], error: systemMessage('Choose entries from this work log.') };
  }
  const ids = [...new Set(values.map(Number))];
  if (ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    return { ids: [], error: systemMessage('Choose entries from this work log.') };
  }
  if (ids.length === 0 && !allowEmpty) return { ids, error: systemMessage('Choose at least one entry to share.') };
  return { ids };
}

/** Share tokens are stored as 32 hex characters and published as hyphenated UUIDs. */
export function storedShareToken(value: string): string | null {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) return null;
  return value.replaceAll('-', '').toLowerCase();
}

function publicShareToken(stored: string): string {
  return stored.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export async function selectedEntries(db: PrismaClient, logId: number, ids: number[]): Promise<EntryRow[]> {
  if (ids.length === 0) return [];
  const entries = await db.workLogEntry.findMany({
    where: { logId, id: { in: ids } },
    select: entrySelect,
    orderBy: oldestFirst,
  });
  return entries.map(toEntryRow);
}

export function sharePath(token: string): string {
  return `/work-logs/share/${publicShareToken(token)}/`;
}

export async function createShare(
  db: PrismaClient,
  logId: number,
  headline: string,
  entries: EntryRow[],
): Promise<string> {
  const token = randomUUID().replaceAll('-', '');
  await db.workLogShare.create({
    data: { token, headline, logId, entries: { connect: entries.map(({ id }) => ({ id })) } },
  });
  return token;
}
