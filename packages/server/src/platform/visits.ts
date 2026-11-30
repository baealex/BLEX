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

/** The source of readers who came from another page of this site. It cannot be a host. */
export const siteSource = '@site';

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

/**
 * Where a reader came from: the referring host, such as `news.ycombinator.com`, `siteSource` for this site,
 * or empty without a usable referrer. Only the host is kept: the page itself may be private to whoever linked it.
 */
export function referrerSource(referer: string | undefined, siteUrl: URL): string {
  const referrer = URL.parse(referer ?? '');
  if (!referrer || !sourceProtocols.has(referrer.protocol)) return '';
  const host = bareHost(referrer.hostname);
  if (host === bareHost(siteUrl.hostname)) return siteSource;
  return host.length <= sourceLimit && /^[a-z0-9.-]+$/.test(host) ? host : '';
}

/**
 * The source a visit is counted under. Anyone can send any referrer, so once a target has counted `sourcesPerDay`
 * sources in a day, a new host counts as unknown that day, while the sources already counted keep their visits.
 */
export function countedSource(source: string, sourcesToday: ReadonlySet<string>): string {
  if (!source || source === siteSource || sourcesToday.has(source)) return source;
  return sourcesToday.size < sourcesPerDay ? source : '';
}

/** A visit counted at once, under where it came from and the day's limit on sources. */
export function visitSource(referer: string | undefined, sourcesToday: ReadonlySet<string>, siteUrl: URL): string {
  return countedSource(referrerSource(referer, siteUrl), sourcesToday);
}

function dayBefore(label: string, days: number): string {
  return new Date(storedDay(label).getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** The first stored day the daily chart covers. */
export function visitWindowStart(today = siteDayLabel()): Date {
  return storedDay(dayBefore(today, visitDays - 1));
}

/**
 * Each target's visits, in the order of `ids`, from its counts summed by source over all time and by day
 * within the chart's window. A target nobody has visited still gets an empty chart.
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
    internal: 0,
    direct: 0,
  }));
  for (const row of bySource) {
    const index = position.get(row.id);
    if (index === undefined || row.count <= 0) continue;
    stats[index].total += row.count;
    if (row.source === siteSource) stats[index].internal += row.count;
    else if (row.source) sites[index].push({ source: row.source, count: row.count });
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
