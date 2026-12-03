import { Trans, useLingui } from '@lingui/react/macro';
import { useQuery } from '@tanstack/react-query';
import { formatDateTime } from '~/i18n/formatters';
import { normalizeLocale } from '~/i18n/locale';
import { getAdminActivity } from '~/lib/api/settings';
import { SettingsHeader, SettingsPagination } from '../layout';
import { useModerationPaging, useModerationSearch } from '../shared/useModerationList';

const AdminActivity = () => {
    const { t, i18n } = useLingui();
    const locale = normalizeLocale(i18n.locale);
    const { page, updateSearch } = useModerationSearch();
    const { data, isError, isPlaceholderData } = useQuery({
        queryKey: ['admin-activity', locale, page],
        queryFn: async () => {
            const { data: response } = await getAdminActivity(page);
            if (response.status === 'DONE') return response.body;
            throw new Error(response.errorMessage);
        },
        placeholderData: (previous) => previous
    });
    const { listRef, goToPage } = useModerationPaging(page, updateSearch, data?.pagination, !isPlaceholderData);
    const title = t({ id: 'settings.navigation.admin_activity', message: 'Admin activity' });

    return (
        <div>
            <SettingsHeader title={title} />
            <div ref={listRef} className="scroll-mt-24 overflow-hidden rounded-xl border border-line">
                {isError ? (
                    <p role="alert" className="px-4 py-8 text-center text-sm text-danger">
                        <Trans id="settings.moderation.load_failed">Could not load the list. Try again shortly.</Trans>
                    </p>
                ) : !data ? (
                    <p role="status" className="px-4 py-8 text-center text-sm text-content-secondary">
                        <Trans id="settings.admin_activity.loading">Loading admin activity…</Trans>
                    </p>
                ) : data.entries.length === 0 ? (
                    <p className="px-4 py-8 text-center text-sm text-content-secondary">
                        <Trans id="settings.admin_activity.empty">No admin activity has been recorded.</Trans>
                    </p>
                ) : (
                    <ul className="divide-y divide-line">
                        {data.entries.map((entry) => {
                            const object = entry.objectName || (entry.objectId ? `#${entry.objectId}` : '');
                            return (
                                <li key={entry.id} className="px-4 py-4 break-words">
                                    <p className="text-sm text-content">
                                        <span className="font-semibold">{entry.message}</span>
                                        {object && ` · ${object}`}
                                    </p>
                                    <p className="mt-1 text-xs text-content-secondary">
                                        {entry.actor}
                                        {' · '}
                                        <time dateTime={entry.createdDate}>
                                            {formatDateTime(entry.createdDate, locale)}
                                        </time>
                                    </p>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
            {data && (
                <SettingsPagination
                    page={String(data.pagination.page)}
                    lastPage={data.pagination.totalPages}
                    ariaLabel={title}
                    onPageChange={(nextPage) => goToPage(Number(nextPage))}
                />
            )}
        </div>
    );
};

export default AdminActivity;
