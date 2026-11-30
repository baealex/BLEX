import type { ReactNode } from 'react';
import { i18n } from '@lingui/core';
import type { VisitStats } from '@blex/contracts/visits';
import { ui } from '../../i18n/public-ui.js';

/** Days arrive as site calendar labels, so they are read and written in UTC to keep the label's date. */
function dayText(day: string): string {
    return i18n.date(new Date(`${day}T00:00:00.000Z`), { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** One source with its count, over a bar as wide as its share of every visit. */
function SourceRow({
    count,
    total,
    quiet = false,
    children
}: {
    count: number;
    total: number;
    quiet?: boolean;
    children: ReactNode;
}) {
    return (
        <li className="relative flex items-center gap-3 overflow-hidden rounded-md px-2 py-1">
            <span
                aria-hidden="true"
                className="absolute inset-y-0 start-0 bg-surface-subtle"
                style={{ width: `${(count / total) * 100}%` }}
            />
            <span className={`relative min-w-0 flex-1 truncate${quiet ? ' text-content-secondary' : ''}`}>
                {children}
            </span>
            <span className="relative tabular-nums text-content-secondary">{i18n.number(count)}</span>
        </li>
    );
}

/**
 * Visits to a post or a share link: totals by period, a bar for each of the last 30 days, and where readers came
 * from. Posts, their share links, and shared work logs all count by day and source, so they show it the same way.
 */
export function VisitStatsPanel({ visits, emptyText }: { visits: VisitStats; emptyText: string }) {
    if (visits.total === 0) {
        return <p className="text-sm text-content-hint">{emptyText}</p>;
    }
    const busiest = visits.daily.reduce((top, day) => (day.count > top.count ? day : top), visits.daily[0]);
    const periods = [
        [ui('Last 7 days'), visits.last7Days],
        [ui('Last 30 days'), visits.last30Days],
        [ui('All time'), visits.total]
    ] as const;
    return (
        <div className="space-y-5 text-sm">
            <dl className="grid grid-cols-3 gap-3 tabular-nums">
                {periods.map(([label, value]) => (
                    <div key={label}>
                        <dt className="text-xs text-content-secondary">{label}</dt>
                        <dd className="mt-0.5 text-lg font-semibold text-content">{i18n.number(value)}</dd>
                    </div>
                ))}
            </dl>
            <figure>
                <div
                    role="img"
                    aria-label={
                        busiest.count > 0
                            ? ui('Visits over the last 30 days, most on {day} with {count, number}', {
                                  day: dayText(busiest.day),
                                  count: busiest.count
                              })
                            : ui('No visits in the last 30 days')
                    }
                    className="flex h-16 items-end gap-px"
                >
                    {visits.daily.map(({ day, count }) => (
                        <span
                            key={day}
                            title={`${dayText(day)} · ${i18n.number(count)}`}
                            className={`flex-1 rounded-t-sm ${count ? 'bg-content-hint' : 'bg-line'}`}
                            style={{ height: count ? `${Math.max(8, (count / busiest.count) * 100)}%` : '2px' }}
                        />
                    ))}
                </div>
                <figcaption className="mt-1.5 flex justify-between text-xs text-content-hint">
                    <span>{dayText(visits.daily[0].day)}</span>
                    <span>{ui('Today')}</span>
                </figcaption>
            </figure>
            <section>
                <h3 className="text-xs font-medium text-content-secondary">
                    {ui('Where readers came from, all time')}
                </h3>
                {/* Readers from this site and without a referrer come last, apart from other sites, however many. */}
                <ul className="mt-2 space-y-1">
                    {visits.sources.map(({ source, count }) => (
                        <SourceRow key={source} count={count} total={visits.total}>
                            <span dir="ltr">{source}</span>
                        </SourceRow>
                    ))}
                    {visits.otherSources.sites > 0 && (
                        <SourceRow count={visits.otherSources.count} total={visits.total} quiet>
                            {ui('{value0, plural, one{# other site} other{# other sites}}', {
                                value0: visits.otherSources.sites
                            })}
                        </SourceRow>
                    )}
                    {visits.internal > 0 && (
                        <SourceRow count={visits.internal} total={visits.total} quiet>
                            {ui('From this site')}
                        </SourceRow>
                    )}
                    {visits.direct > 0 && (
                        <SourceRow count={visits.direct} total={visits.total} quiet>
                            {ui('Direct or unknown')}
                        </SourceRow>
                    )}
                </ul>
            </section>
        </div>
    );
}
