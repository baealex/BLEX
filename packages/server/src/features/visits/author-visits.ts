import type { Prisma, PrismaClient } from '@prisma/client';
import type { AuthorVisitStats, VisitPeriod } from '@blex/contracts/visits';
import { siteDayLabel } from '../../platform/site-day.js';
import { sourceStats, visitDayLabels, visitWindowStart } from '../../platform/visits.js';

const periodDays = { '7d': 7, '30d': 30, '90d': 90 } as const;
const visitPeriods: VisitPeriod[] = ['7d', '30d', '90d', 'all'];
const rankedPosts = 10;

const defaultVisitPeriod: VisitPeriod = '30d';

export function visitPeriod(value: unknown): VisitPeriod | null {
  if (value === undefined || value === '') return defaultVisitPeriod;
  return visitPeriods.find((period) => period === value) ?? null;
}

const dayKey = (day: Date) => day.toISOString().slice(0, 10);
const monthStart = (day: Date, offset = 0) => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + offset, 1));

function monthlyCounts(byDay: Array<{ day: Date; count: number }>, today: string) {
  if (byDay.length === 0) return [];
  const first = new Date(Math.min(...byDay.map(({ day }) => day.getTime())));
  const months: Array<{ day: string; count: number }> = [];
  for (let month = monthStart(first); dayKey(month) <= today; month = monthStart(month, 1)) {
    months.push({ day: dayKey(month), count: 0 });
  }
  const position = new Map(months.map(({ day }, index) => [day.slice(0, 7), index]));
  for (const { day, count } of byDay) {
    const index = position.get(dayKey(day).slice(0, 7));
    if (index !== undefined) months[index].count += count;
  }
  return months;
}

async function rankedPostRows(db: PrismaClient, rows: Array<{ postId: number; count: number }>) {
  const posts = await db.post.findMany({
    where: { id: { in: rows.map(({ postId }) => postId) } },
    select: { id: true, slug: true, title: true },
  });
  const byId = new Map(posts.map((post) => [post.id, post]));
  return rows.flatMap(({ postId, count }) => {
    const post = byId.get(postId);
    return post ? [{ url: post.slug, title: post.title, count }] : [];
  });
}

export async function authorVisitStats(
  db: PrismaClient,
  authorId: number,
  period: VisitPeriod,
  today = siteDayLabel(),
): Promise<AuthorVisitStats> {
  const authored = { post: { authorId, deletedAt: null } } satisfies Prisma.PostDailyVisitWhereInput;
  const sum = (row: { _sum: { count: number | null } }) => row._sum.count ?? 0;
  if (period === 'all') {
    const [bySource, byDay, totals] = await Promise.all([
      db.postDailyVisit.groupBy({ by: ['source'], where: authored, _sum: { count: true } }),
      db.postDailyVisit.groupBy({ by: ['day'], where: authored, _sum: { count: true } }),
      db.postVisitTotal.findMany({
        where: authored,
        orderBy: [{ count: 'desc' }, { postId: 'desc' }],
        take: rankedPosts,
        select: { postId: true, count: true },
      }),
    ]);
    return {
      period,
      ...sourceStats(bySource.map((row) => ({ source: row.source, count: sum(row) }))),
      previousTotal: null,
      timeline: {
        unit: 'month',
        counts: monthlyCounts(
          byDay.map((row) => ({ day: row.day, count: sum(row) })),
          today,
        ),
      },
      posts: await rankedPostRows(db, totals),
    };
  }
  const days = periodDays[period];
  const start = visitWindowStart(today, days);
  const inPeriod = { ...authored, day: { gte: start } };
  const [bySource, byDay, byPost] = await Promise.all([
    db.postDailyVisit.groupBy({ by: ['source'], where: inPeriod, _sum: { count: true } }),
    db.postDailyVisit.groupBy({
      by: ['day'],
      where: { ...authored, day: { gte: visitWindowStart(today, days * 2) } },
      _sum: { count: true },
    }),
    db.postDailyVisit.groupBy({
      by: ['postId'],
      where: inPeriod,
      _sum: { count: true },
      orderBy: [{ _sum: { count: 'desc' } }, { postId: 'desc' }],
      take: rankedPosts,
    }),
  ]);
  const counts = visitDayLabels(days, today).map((day) => ({ day, count: 0 }));
  const position = new Map(counts.map(({ day }, index) => [day, index]));
  let previousTotal = 0;
  for (const row of byDay) {
    const index = position.get(dayKey(row.day));
    if (index !== undefined) counts[index].count += sum(row);
    else if (row.day < start) previousTotal += sum(row);
  }
  return {
    period,
    ...sourceStats(bySource.map((row) => ({ source: row.source, count: sum(row) }))),
    previousTotal,
    timeline: { unit: 'day', counts },
    posts: await rankedPostRows(
      db,
      byPost.map((row) => ({ postId: row.postId, count: sum(row) })),
    ),
  };
}
