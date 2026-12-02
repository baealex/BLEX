import type { ReactNode } from 'react';
import { i18n } from '@lingui/core';
import type { VisitSources, VisitStats } from '@blex/contracts/visits';
import { ui } from '../../i18n/public-ui.js';

export function visitDayText(day: string): string {
    return i18n.date(new Date(`${day}T00:00:00.000Z`), { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function VisitBars({
    counts,
    label,
    barText,
    className
}: {
    counts: Array<{ day: string; count: number }>;
    label: string;
    barText: (day: string) => string;
    className: string;
}) {
    const most = Math.max(0, ...counts.map(({ count }) => count));
    return (
        <div role="img" aria-label={label} className={`flex items-end ${className}`}>
            {counts.map(({ day, count }) => (
                <span
                    key={day}
                    title={`${barText(day)} · ${i18n.number(count)}`}
                    className={`flex-1 rounded-t-sm ${count ? 'bg-content-hint' : 'bg-line'}`}
                    style={{ height: count ? `${Math.max(8, (count / most) * 100)}%` : '2px' }}
                />
            ))}
        </div>
    );
}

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

export function VisitSourceList({ visits }: { visits: VisitSources & { total: number } }) {
    return (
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
    );
}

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
                <VisitBars
                    counts={visits.daily}
                    label={
                        busiest.count > 0
                            ? ui('Visits over the last 30 days, most on {day} with {count, number}', {
                                  day: visitDayText(busiest.day),
                                  count: busiest.count
                              })
                            : ui('No visits in the last 30 days')
                    }
                    barText={visitDayText}
                    className="h-16 gap-px"
                />
                <figcaption className="mt-1.5 flex justify-between text-xs text-content-hint">
                    <span>{visitDayText(visits.daily[0].day)}</span>
                    <span>{ui('Today')}</span>
                </figcaption>
            </figure>
            <section>
                <h3 className="text-xs font-medium text-content-secondary">
                    {ui('Where readers came from, all time')}
                </h3>
                <VisitSourceList visits={visits} />
            </section>
        </div>
    );
}
