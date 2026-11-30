import type { FastifyRequest } from 'fastify';
import type { VisitStats } from '@blex/contracts/visits';
import { siteDayLabel, storedDay } from './site-day.js';

const previewClients =
  /facebookexternalhit|facebot|discordbot|slackbot|telegrambot|twitterbot|linkedinbot|kakaotalk-scrap|skypeuripreview|googlebot|bingbot|applebot|yeti/i;
const sourceProtocols = new Set(['http:', 'https:', 'android-app:']);
const sourceLimit = 100;
const visitDays = 30;

/** Link previews, crawlers, and browser prefetches, which visit a page without a reader opening it. */
export function isPreviewRequest(request: FastifyRequest): boolean {
  return (
    /prefetch/i.test(`${request.headers['sec-purpose']} ${request.headers.purpose}`) ||
    previewClients.test(request.headers['user-agent'] ?? '')
  );
}

/**
 * The host a reader followed the link from, such as `news.ycombinator.com`, or empty without a usable referrer.
 * Only the host is kept: the page itself may be private to whoever posted the link.
 */
export function visitSource(request: FastifyRequest): string {
  const referrer = URL.parse(request.headers.referer ?? '');
  if (!referrer || !sourceProtocols.has(referrer.protocol)) return '';
  const host = referrer.hostname.toLowerCase().replace(/^www\./, '');
  return host.length <= sourceLimit && /^[a-z0-9.-]+$/.test(host) ? host : '';
}

function dayBefore(label: string, days: number): string {
  return new Date(storedDay(label).getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** The first stored day the daily chart covers. */
export function visitWindowStart(today = siteDayLabel()): Date {
  return storedDay(dayBefore(today, visitDays - 1));
}

/**
 * Each link's visits, in the order of `ids`, from its counts summed by source over all time and by day
 * within the chart's window. A link nobody has opened still gets an empty chart.
 */
export function visitStatsFor(
  ids: number[],
  bySource: Array<{ id: number; source: string; count: number }>,
  byDay: Array<{ id: number; day: Date; count: number }>,
  today = siteDayLabel(),
): VisitStats[] {
  const labels = Array.from({ length: visitDays }, (_, index) => dayBefore(today, visitDays - 1 - index));
  const stats: VisitStats[] = ids.map(() => ({
    total: 0,
    last7Days: 0,
    last30Days: 0,
    daily: labels.map((day) => ({ day, count: 0 })),
    sources: [],
  }));
  const position = new Map(ids.map((id, index) => [id, index]));
  const statsOf = (id: number) => {
    const index = position.get(id);
    return index === undefined ? undefined : stats[index];
  };
  for (const row of bySource) {
    const link = statsOf(row.id);
    if (!link || row.count <= 0) continue;
    link.total += row.count;
    link.sources.push({ source: row.source, count: row.count });
  }
  for (const row of byDay) {
    const link = statsOf(row.id);
    const index = labels.indexOf(row.day.toISOString().slice(0, 10));
    if (!link || index < 0) continue;
    link.daily[index].count += row.count;
    link.last30Days += row.count;
    if (index >= visitDays - 7) link.last7Days += row.count;
  }
  for (const link of stats) link.sources.sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
  return stats;
}
