import type { FastifyRequest } from 'fastify';
import type { VisitStats } from '@blex/contracts/visits';
import { siteDayLabel, storedDay } from './site-day.js';

const previewClients =
  /facebookexternalhit|facebot|discordbot|slackbot|telegrambot|twitterbot|linkedinbot|kakaotalk-scrap|skypeuripreview|googlebot|bingbot|applebot|yeti/i;
const sourceProtocols = new Set(['http:', 'https:', 'android-app:']);
const sourceLimit = 100;
const sourcesPerDay = 50;
const shownSources = 5;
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
 * Only the host is kept: the page itself may be private to whoever posted the link. Anyone can send any
 * referrer, so once a link has counted `sourcesPerDay` sources in a day, a new host counts as unknown that day,
 * while the hosts already counted keep their visits.
 */
export function visitSource(referer: string | undefined, sourcesToday: ReadonlySet<string>): string {
  const referrer = URL.parse(referer ?? '');
  if (!referrer || !sourceProtocols.has(referrer.protocol)) return '';
  const host = referrer.hostname.toLowerCase().replace(/^www\./, '');
  if (host.length > sourceLimit || !/^[a-z0-9.-]+$/.test(host)) return '';
  return sourcesToday.has(host) || sourcesToday.size < sourcesPerDay ? host : '';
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
  const position = new Map(ids.map((id, index) => [id, index]));
  const sites = ids.map(() => [] as Array<{ source: string; count: number }>);
  const stats: VisitStats[] = ids.map(() => ({
    total: 0,
    last7Days: 0,
    last30Days: 0,
    daily: labels.map((day) => ({ day, count: 0 })),
    sources: [],
    otherSources: { sites: 0, count: 0 },
    direct: 0,
  }));
  for (const row of bySource) {
    const index = position.get(row.id);
    if (index === undefined || row.count <= 0) continue;
    stats[index].total += row.count;
    if (row.source) sites[index].push({ source: row.source, count: row.count });
    else stats[index].direct += row.count;
  }
  for (const row of byDay) {
    const index = position.get(row.id);
    const day = labels.indexOf(row.day.toISOString().slice(0, 10));
    if (index === undefined || day < 0) continue;
    stats[index].daily[day].count += row.count;
    stats[index].last30Days += row.count;
    if (day >= visitDays - 7) stats[index].last7Days += row.count;
  }
  stats.forEach((link, index) => {
    const ranked = sites[index].sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
    const others = ranked.slice(shownSources);
    link.sources = ranked.slice(0, shownSources);
    link.otherSources = { sites: others.length, count: others.reduce((sum, { count }) => sum + count, 0) };
  });
  return stats;
}
