import type { FastifyRequest } from 'fastify';
import type { VisitSources, VisitStats } from '@blex/contracts/visits';
import { siteDayLabel, storedDay } from './site-day.js';

const previewClients =
  /facebookexternalhit|facebot|discordbot|slackbot|telegrambot|twitterbot|linkedinbot|kakaotalk-scrap|skypeuripreview|googlebot|bingbot|applebot|yeti/i;
const sourceProtocols = new Set(['http:', 'https:', 'android-app:']);
const sourceLimit = 100;
const sourcesPerDay = 50;
const shownSources = 5;
const visitDays = 30;

export function isPreviewRequest(request: FastifyRequest): boolean {
  return (
    /prefetch/i.test(`${request.headers['sec-purpose']} ${request.headers.purpose}`) ||
    previewClients.test(request.headers['user-agent'] ?? '')
  );
}

export const siteSource = '@site';

function bareHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

export function referrerSource(referer: string | undefined, siteUrl: URL): string {
  const referrer = URL.parse(referer ?? '');
  if (!referrer || !sourceProtocols.has(referrer.protocol)) return '';
  const host = bareHost(referrer.hostname);
  if (host === bareHost(siteUrl.hostname)) return siteSource;
  return host.length <= sourceLimit && /^[a-z0-9.-]+$/.test(host) ? host : '';
}

export function countedSource(source: string, sourcesToday: ReadonlySet<string>): string {
  if (!source || source === siteSource || sourcesToday.has(source)) return source;
  return sourcesToday.size < sourcesPerDay ? source : '';
}

export function visitSource(referer: string | undefined, sourcesToday: ReadonlySet<string>, siteUrl: URL): string {
  return countedSource(referrerSource(referer, siteUrl), sourcesToday);
}

function dayBefore(label: string, days: number): string {
  return new Date(storedDay(label).getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

export function visitDayLabels(days: number, today = siteDayLabel()): string[] {
  return Array.from({ length: days }, (_, index) => dayBefore(today, days - 1 - index));
}

export function visitWindowStart(today = siteDayLabel(), days = visitDays): Date {
  return storedDay(dayBefore(today, days - 1));
}

export function sourceStats(rows: Array<{ source: string; count: number }>): VisitSources & { total: number } {
  const stats = { total: 0, internal: 0, direct: 0 };
  const sites: Array<{ source: string; count: number }> = [];
  for (const { source, count } of rows) {
    if (count <= 0) continue;
    stats.total += count;
    if (source === siteSource) stats.internal += count;
    else if (source) sites.push({ source, count });
    else stats.direct += count;
  }
  const ranked = sites.sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
  const others = ranked.slice(shownSources);
  return {
    ...stats,
    sources: ranked.slice(0, shownSources),
    otherSources: { sites: others.length, count: others.reduce((sum, { count }) => sum + count, 0) },
  };
}

export function visitStatsFor(
  ids: number[],
  bySource: Array<{ id: number; source: string; count: number }>,
  byDay: Array<{ id: number; day: Date; count: number }>,
  today = siteDayLabel(),
): VisitStats[] {
  const labels = visitDayLabels(visitDays, today);
  const position = new Map(ids.map((id, index) => [id, index]));
  const sources = ids.map(() => [] as Array<{ source: string; count: number }>);
  for (const row of bySource) {
    const index = position.get(row.id);
    if (index !== undefined) sources[index].push(row);
  }
  const stats: VisitStats[] = sources.map((rows) => ({
    ...sourceStats(rows),
    last7Days: 0,
    last30Days: 0,
    daily: labels.map((day) => ({ day, count: 0 })),
  }));
  for (const row of byDay) {
    const index = position.get(row.id);
    const day = labels.indexOf(row.day.toISOString().slice(0, 10));
    if (index === undefined || day < 0) continue;
    stats[index].daily[day].count += row.count;
    stats[index].last30Days += row.count;
    if (day >= visitDays - 7) stats[index].last7Days += row.count;
  }
  return stats;
}
