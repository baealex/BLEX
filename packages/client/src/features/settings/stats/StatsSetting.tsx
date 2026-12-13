import { useRef, useState } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AuthorVisitStats, VisitPeriod } from '@blex/contracts/visits';
import { Button, LoadingState, Tabs } from '~/components/shared';
import { VisitBars, VisitSourceList, visitDayText } from '~/features/posts/visit-stats';
import { getAuthorViews } from '~/lib/api/posts';
import { SettingsHeader } from '../layout';
import { PostViewsDialog } from '../posts/components/PostViewsDialog';

const PERIODS: Array<{ value: VisitPeriod; label: MessageDescriptor }> = [
    { value: '7d', label: msg({ id: 'settings.stats.period.7d', message: '7 days' }) },
    { value: '30d', label: msg({ id: 'settings.stats.period.30d', message: '30 days' }) },
    { value: '90d', label: msg({ id: 'settings.stats.period.90d', message: '90 days' }) },
    { value: 'all', label: msg({ id: 'settings.stats.period.all', message: 'All time' }) }
];
const DEFAULT_PERIOD: VisitPeriod = '30d';
const CARD = 'rounded-2xl bg-surface p-5 ring-1 ring-line/60 sm:p-6';

const periodOf = (value: string | null) => PERIODS.find((period) => period.value === value)?.value;

const getInitialPeriod = (): VisitPeriod => {
    if (typeof window === 'undefined') return DEFAULT_PERIOD;
    return periodOf(new URLSearchParams(window.location.search).get('period')) ?? DEFAULT_PERIOD;
};

const syncPeriodToURL = (period: VisitPeriod) => {
    const params = new URLSearchParams(window.location.search);
    if (period === DEFAULT_PERIOD) params.delete('period');
    else params.set('period', period);
    const query = params.toString();
    window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
    );
};

function PeriodChange({ visits, days }: { visits: AuthorVisitStats; days: number }) {
    const { i18n } = useLingui();
    const previous = visits.previousTotal ?? 0;
    if (previous === 0) {
        return visits.total > 0 ? (
            <Trans id="settings.stats.change.new">No views in the previous {days} days</Trans>
        ) : null;
    }
    if (visits.total === previous) {
        return <Trans id="settings.stats.change.same">Same as the previous {days} days</Trans>;
    }
    const percent = i18n.number(Math.abs(visits.total - previous) / previous, {
        style: 'percent',
        maximumFractionDigits: 0
    });
    return visits.total > previous ? (
        <Trans id="settings.stats.change.up">
            Up {percent} from the previous {days} days
        </Trans>
    ) : (
        <Trans id="settings.stats.change.down">
            Down {percent} from the previous {days} days
        </Trans>
    );
}

function StatsPanel({
    visits,
    onOpenPost
}: {
    visits: AuthorVisitStats;
    onOpenPost: (post: AuthorVisitStats['posts'][number], opener: HTMLButtonElement) => void;
}) {
    const { i18n, t } = useLingui();
    const { unit, counts } = visits.timeline;
    const days = unit === 'day' ? counts.length : null;
    const barText = (day: string) =>
        unit === 'month'
            ? i18n.date(new Date(`${day}T00:00:00.000Z`), { year: 'numeric', month: 'short', timeZone: 'UTC' })
            : visitDayText(day);
    const busiest = counts.reduce((top, bar) => (bar.count > top.count ? bar : top), counts[0]);
    const noViews = t({ id: 'settings.stats.empty_period', message: 'No views in this period.' });
    const chartLabel =
        busiest.count === 0
            ? noViews
            : unit === 'month'
              ? i18n._({
                    id: 'settings.stats.chart.months',
                    message: 'Views by month, most in {month} with {count, number}',
                    values: { month: barText(busiest.day), count: busiest.count }
                })
              : i18n._({
                    id: 'settings.stats.chart.days',
                    message: 'Views by day, most on {day} with {count, number}',
                    values: { day: barText(busiest.day), count: busiest.count }
                });
    const mostRead = visits.posts[0]?.count ?? 0;

    return (
        <div className="space-y-6">
            <section className={CARD}>
                <dl className="grid max-w-md grid-cols-2 gap-4 tabular-nums">
                    <div>
                        <dt className="text-xs text-content-secondary">
                            <Trans id="settings.stats.views">Views</Trans>
                        </dt>
                        <dd className="mt-1 text-3xl font-semibold text-content">{i18n.number(visits.total)}</dd>
                    </div>
                    {days !== null && visits.previousTotal !== null && (
                        <div>
                            <dt className="text-xs text-content-secondary">
                                <Trans id="settings.stats.previous">Previous {days} days</Trans>
                            </dt>
                            <dd className="mt-1 text-3xl font-semibold text-content-secondary">
                                {i18n.number(visits.previousTotal)}
                            </dd>
                        </div>
                    )}
                </dl>
                {days !== null && (
                    <p className="mt-2 text-sm text-content-secondary">
                        <PeriodChange visits={visits} days={days} />
                    </p>
                )}
                <figure className="mt-6">
                    <VisitBars
                        counts={counts}
                        label={chartLabel}
                        barText={barText}
                        className="h-32 gap-px sm:gap-0.5"
                    />
                    <figcaption className="mt-1.5 flex justify-between gap-3 text-xs text-content-hint">
                        <span>{barText(counts[0].day)}</span>
                        <span>
                            {unit === 'month' ? (
                                <Trans id="settings.stats.chart.this_month">This month</Trans>
                            ) : (
                                <Trans id="settings.stats.chart.today">Today</Trans>
                            )}
                        </span>
                    </figcaption>
                </figure>
            </section>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section className={CARD}>
                    <h2 className="text-sm font-semibold text-content">
                        <Trans id="settings.stats.posts.title">Most read posts</Trans>
                    </h2>
                    {visits.posts.length > 0 ? (
                        <ol className="mt-3 space-y-1 text-sm">
                            {visits.posts.map((post, index) => (
                                <li key={post.url}>
                                    <button
                                        type="button"
                                        onClick={(event) => onOpenPost(post, event.currentTarget)}
                                        aria-label={i18n._({
                                            id: 'settings.stats.posts.open',
                                            message:
                                                'View stats for {title}, {count, plural, one {# view} other {# views}}',
                                            values: { title: post.title, count: post.count }
                                        })}
                                        className="group relative flex min-h-11 w-full items-center gap-3 overflow-hidden rounded-lg px-2 text-left [@media(pointer:fine)]:min-h-9"
                                    >
                                        <span
                                            aria-hidden="true"
                                            className="absolute inset-y-0 start-0 bg-surface-subtle"
                                            style={{ width: `${(post.count / mostRead) * 100}%` }}
                                        />
                                        <span className="relative w-5 shrink-0 tabular-nums text-content-hint">
                                            {index + 1}
                                        </span>
                                        <span className="relative min-w-0 flex-1 truncate text-content group-hover:underline">
                                            {post.title}
                                        </span>
                                        <span className="relative tabular-nums text-content-secondary">
                                            {i18n.number(post.count)}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ol>
                    ) : (
                        <p className="mt-3 text-sm text-content-hint">{noViews}</p>
                    )}
                </section>

                <section className={`${CARD} text-sm`}>
                    <h2 className="text-sm font-semibold text-content">
                        <Trans id="settings.stats.sources.title">Where readers came from</Trans>
                    </h2>
                    {visits.total > 0 ? (
                        <div className="mt-1">
                            <VisitSourceList visits={visits} />
                        </div>
                    ) : (
                        <p className="mt-3 text-sm text-content-hint">{noViews}</p>
                    )}
                </section>
            </div>
        </div>
    );
}

const StatsSetting = () => {
    const { i18n, t } = useLingui();
    const [period, setPeriod] = useState<VisitPeriod>(getInitialPeriod);
    const [openPost, setOpenPost] = useState<AuthorVisitStats['posts'][number] | null>(null);
    const postOpener = useRef<HTMLButtonElement | null>(null);
    const stats = useQuery({
        queryKey: ['author-views', period],
        queryFn: async ({ signal }) => {
            const { data } = await getAuthorViews(period, signal);
            if (data.status === 'ERROR') throw new Error(data.errorMessage);
            return data.body;
        },
        placeholderData: keepPreviousData
    });
    const neverViewed = stats.data?.visits.period === 'all' && stats.data.visits.total === 0;

    const handleOpenPost = (post: AuthorVisitStats['posts'][number], opener: HTMLButtonElement) => {
        postOpener.current = opener;
        setOpenPost(post);
    };

    const handleClosePost = () => {
        setOpenPost(null);
        window.requestAnimationFrame(() => postOpener.current?.focus());
    };

    const handlePeriodChange = (value: string) => {
        const next = periodOf(value);
        if (!next) return;
        setPeriod(next);
        syncPeriodToURL(next);
    };

    return (
        <div>
            <SettingsHeader
                title={t({ id: 'settings.stats.title', message: 'Stats' })}
                description={t({
                    id: 'settings.stats.description',
                    message:
                        'See how much your posts are read. A reader counts once a day after staying on a post for 10 seconds, and nothing about readers is stored.'
                })}
            />

            {stats.data && (
                <section className={`${CARD} mb-6`}>
                    <dl className="grid max-w-md grid-cols-2 gap-4 tabular-nums">
                        <div>
                            <dt className="text-xs text-content-secondary">
                                <Trans id="settings.stats.subscribers">Subscribers</Trans>
                            </dt>
                            <dd className="mt-1 text-3xl font-semibold text-content">
                                {i18n.number(stats.data.subscriberCount)}
                            </dd>
                        </div>
                    </dl>
                </section>
            )}

            <Tabs.Root value={period} onValueChange={handlePeriodChange}>
                <Tabs.List
                    ariaLabel={t({ id: 'settings.stats.period.aria', message: 'Period' })}
                    className="mb-6 grid grid-cols-4 gap-0 border-line-light sm:flex sm:gap-1"
                >
                    {PERIODS.map((item) => (
                        <Tabs.Trigger
                            key={item.value}
                            value={item.value}
                            className="inline-flex min-h-11 min-w-0 items-center justify-center px-1 py-2.5 text-xs [@media(pointer:fine)]:min-h-10 sm:flex-shrink-0 sm:px-3 sm:text-sm"
                        >
                            <span className="truncate">{i18n._(item.label)}</span>
                        </Tabs.Trigger>
                    ))}
                </Tabs.List>

                <Tabs.Content value={period}>
                    <div aria-busy={stats.isFetching} className={stats.isPlaceholderData ? 'opacity-60' : undefined}>
                        {stats.isPending && (
                            <LoadingState type="list" ariaLabel={t({ id: 'common.loading', message: 'Loading' })} />
                        )}
                        {stats.isError && !stats.data && (
                            <div className="space-y-2">
                                <p role="alert" className="text-sm text-danger">
                                    <Trans id="settings.stats.load_failed">Could not load stats.</Trans>
                                </p>
                                <Button
                                    density="compact"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => void stats.refetch()}
                                >
                                    <Trans id="common.retry">Try again</Trans>
                                </Button>
                            </div>
                        )}
                        {neverViewed && (
                            <p className="text-sm text-content-hint">
                                <Trans id="settings.stats.empty">
                                    No views yet. Views appear here once readers stay on your posts.
                                </Trans>
                            </p>
                        )}
                        {stats.data && !neverViewed && (
                            <StatsPanel visits={stats.data.visits} onOpenPost={handleOpenPost} />
                        )}
                    </div>
                </Tabs.Content>
            </Tabs.Root>

            {openPost && stats.data && (
                <PostViewsDialog
                    username={stats.data.username}
                    postUrl={openPost.url}
                    postTitle={openPost.title}
                    onClose={handleClosePost}
                />
            )}
        </div>
    );
};

export default StatsSetting;
