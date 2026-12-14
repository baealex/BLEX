import { useState } from 'react';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Trans, useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { ExternalLink, Image, RotateCw, Trash2, Video } from '~/ui/icons';
import { toast } from '~/utils/toast';
import { useConfirm } from '~/hooks/useConfirm';
import { Button, Card, LoadingState, Select } from '~/components/shared';
import { getDocumentTimeZone, normalizeLocale } from '~/i18n/locale';
import type { MediaLibraryItem, MediaUsage, MediaUsageType } from '@blex/contracts/media-library';
import { deleteMediaFiles, getMediaLibrary, type MediaLibraryFilter } from '~/lib/api/media';
import { SettingsHeader, SettingsPagination } from '../layout';
import { useModerationPaging, useModerationSearch } from '../shared/useModerationList';
import { formatFileSize, isDeletableMedia, selectedDeletion } from './media-selection';

const queryKey = 'admin-media-library';

const filterItems: Array<{ value: MediaLibraryFilter; label: MessageDescriptor }> = [
    {
        value: 'all',
        label: msg({
            id: 'settings.media.filter.all',
            message: 'All files'
        })
    },
    {
        value: 'used',
        label: msg({
            id: 'settings.media.filter.used',
            message: 'In use'
        })
    },
    {
        value: 'unused',
        label: msg({
            id: 'settings.media.filter.unused',
            message: 'Not in use'
        })
    }
];

const usageLabels: Record<MediaUsageType, MessageDescriptor> = {
    post: msg({
        id: 'settings.media.usage.post',
        message: 'Post'
    }),
    postHistory: msg({
        id: 'settings.media.usage.post_history',
        message: 'Post history'
    }),
    comment: msg({
        id: 'settings.media.usage.comment',
        message: 'Comment'
    }),
    profile: msg({
        id: 'settings.media.usage.profile',
        message: 'Profile'
    }),
    series: msg({
        id: 'settings.media.usage.series',
        message: 'Series'
    }),
    staticPage: msg({
        id: 'settings.media.usage.static_page',
        message: 'Static page'
    }),
    formTemplate: msg({
        id: 'settings.media.usage.form_template',
        message: 'Template'
    }),
    notice: msg({
        id: 'settings.media.usage.notice',
        message: 'Notice'
    }),
    banner: msg({
        id: 'settings.media.usage.banner',
        message: 'Banner'
    }),
    workLog: msg({
        id: 'settings.media.usage.work_log',
        message: 'Work log'
    }),
    siteScript: msg({
        id: 'settings.media.usage.site_script',
        message: 'Site header or footer script'
    })
};

const stateLabels: Record<NonNullable<MediaUsage['state']>, MessageDescriptor> = {
    draft: msg({
        id: 'settings.media.usage.state.draft',
        message: 'Draft'
    }),
    scheduled: msg({
        id: 'settings.media.usage.state.scheduled',
        message: 'Scheduled'
    }),
    hidden: msg({
        id: 'settings.media.usage.state.hidden',
        message: 'Hidden'
    }),
    trash: msg({
        id: 'settings.media.usage.state.trash',
        message: 'Trash'
    })
};

const emptySelection = new Set<string>();

const MediaPreview = ({ item, label }: { item: MediaLibraryItem; label: string }) => (
    <a
        href={item.url}
        target="_blank"
        rel="noreferrer"
        aria-label={label}
        className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-surface-subtle text-content-hint ring-1 ring-line/60"
    >
        {item.kind === 'image' && (
            <img src={item.url} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
        )}
        {item.kind === 'video' && (
            <>
                <video
                    src={`${item.url}#t=0.1`}
                    preload="metadata"
                    muted
                    playsInline
                    aria-hidden="true"
                    tabIndex={-1}
                    className="size-full object-cover"
                />
                <span className="absolute right-1 bottom-1 rounded-md bg-surface/90 p-0.5 text-content">
                    <Video aria-hidden="true" className="h-3.5 w-3.5" />
                </span>
            </>
        )}
        {item.kind === 'file' && <Image aria-hidden="true" className="h-5 w-5" />}
    </a>
);

const MediaLibrarySetting = () => {
    const { i18n, t } = useLingui();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const { page, status, updateSearch } = useModerationSearch();
    const filter = filterItems.find((item) => item.value === status)?.value ?? 'all';
    const locale = normalizeLocale(i18n.locale);
    const scope = `${filter}:${page}`;
    const [selection, setSelection] = useState({ scope, paths: emptySelection });
    const selected = selection.scope === scope ? selection.paths : emptySelection;
    const failed = t({
        id: 'settings.media.action_failed',
        message: 'Could not complete this action.'
    });

    const { data, isError, isFetching, isPlaceholderData } = useQuery({
        queryKey: [queryKey, filter, page],
        queryFn: async () => {
            const { data: response } = await getMediaLibrary(filter, page);
            if (response.status === 'DONE') return response.body;
            throw new Error(response.errorMessage || failed);
        },
        placeholderData: (previous) => previous
    });
    const { listRef, goToPage } = useModerationPaging(page, updateSearch, data?.pagination, !isPlaceholderData);

    const refreshMutation = useMutation({
        mutationFn: async () => {
            const { data: response } = await getMediaLibrary(filter, page, true);
            if (response.status === 'DONE') return response.body;
            throw new Error(response.errorMessage || failed);
        },
        onSuccess: (body) => {
            queryClient.setQueryData([queryKey, filter, page], body);
            void queryClient.invalidateQueries({ queryKey: [queryKey], refetchType: 'none' });
        },
        onError: (error) => toast.error(isAxiosError(error) ? failed : error.message)
    });

    const deleteMutation = useMutation({
        mutationFn: async (paths: string[]) => {
            const { data: response } = await deleteMediaFiles(paths);
            if (response.status === 'DONE') return response.body;
            throw new Error(response.errorMessage || failed);
        },
        onSuccess: (result) => {
            if (result.deleted.length) {
                toast.success(
                    i18n._({
                        id: 'settings.media.deleted',
                        message: 'Deleted {count, plural, one {# file} other {# files}} ({size}).',
                        values: {
                            count: result.deleted.length,
                            size: formatFileSize(result.deletedSize, locale)
                        }
                    })
                );
            }
            if (result.kept.length) {
                toast.warning(
                    i18n._({
                        id: 'settings.media.kept',
                        message:
                            'Did not delete {count, plural, one {# file} other {# files}}: in use, uploaded recently, or already removed.',
                        values: { count: result.kept.length }
                    })
                );
            }
            setSelection({ scope, paths: emptySelection });
        },
        onError: (error) => toast.error(isAxiosError(error) ? failed : error.message),
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: [queryKey] });
        }
    });

    const items = data?.items ?? [];
    const deletableItems = items.filter(isDeletableMedia);
    const pending = selectedDeletion(items, selected);
    const allSelected = deletableItems.length > 0 && deletableItems.every((item) => selected.has(item.path));

    const toggle = (path: string) => {
        const next = new Set(selected);
        if (next.has(path)) next.delete(path);
        else next.add(path);
        setSelection({ scope, paths: next });
    };

    const toggleAll = () => {
        setSelection({
            scope,
            paths: allSelected ? emptySelection : new Set(deletableItems.map((item) => item.path))
        });
    };

    const requestDelete = async (deletion: { paths: string[]; size: number }) => {
        if (!deletion.paths.length) return;
        const confirmed = await confirm({
            title: t({
                id: 'settings.media.delete_title',
                message: 'Delete unused files'
            }),
            message: i18n._({
                id: 'settings.media.delete_message',
                message:
                    'Delete {count, plural, one {# file} other {# files}} ({size})? They are removed from storage and cannot be restored.',
                values: {
                    count: deletion.paths.length,
                    size: formatFileSize(deletion.size, locale)
                }
            }),
            confirmText: t({
                id: 'settings.media.delete_confirm',
                message: 'Delete'
            }),
            variant: 'danger'
        });
        if (confirmed) deleteMutation.mutate(deletion.paths);
    };

    const formatDate = (value: string | null) =>
        value
            ? new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium',
                  timeZone: 'UTC'
              }).format(new Date(`${value}T00:00:00Z`))
            : '-';
    const formatTime = (value: string) =>
        new Intl.DateTimeFormat(locale, {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: getDocumentTimeZone()
        }).format(new Date(value));

    const statusBadge = (item: MediaLibraryItem) => {
        if (item.isUsed)
            return (
                <span className="shrink-0 rounded-full bg-success-surface px-2 py-1 text-xs font-semibold text-success">
                    <Trans id="settings.media.status.used">In use</Trans>
                </span>
            );
        if (item.isRecent)
            return (
                <span className="shrink-0 rounded-full bg-warning-surface px-2 py-1 text-xs font-semibold text-warning">
                    <Trans id="settings.media.status.recent">Recently uploaded</Trans>
                </span>
            );
        return (
            <span className="shrink-0 rounded-full bg-surface-subtle px-2 py-1 text-xs font-semibold text-content-secondary">
                <Trans id="settings.media.status.unused">Not in use</Trans>
            </span>
        );
    };

    const isDeleting = (item: MediaLibraryItem) =>
        deleteMutation.isPending && (deleteMutation.variables?.includes(item.path) ?? false);

    return (
        <div className="space-y-8">
            <SettingsHeader
                title={t({
                    id: 'settings.media.title',
                    message: 'Media library'
                })}
                description={t({
                    id: 'settings.media.description',
                    message:
                        'Review uploaded images and videos, see where each one is used, and delete files that nothing uses.'
                })}
            />

            <Card
                title={t({
                    id: 'settings.media.list_title',
                    message: 'Uploaded media'
                })}
                subtitle={
                    data
                        ? i18n._({
                              id: 'settings.media.summary',
                              message:
                                  '{total, plural, one {# file} other {# files}} ({size}) · {used} in use · {unused} not in use ({unusedSize})',
                              values: {
                                  total: data.summary.total,
                                  size: formatFileSize(data.summary.totalSize, locale),
                                  used: data.summary.used,
                                  unused: data.summary.unused,
                                  unusedSize: formatFileSize(data.summary.unusedSize, locale)
                              }
                          })
                        : undefined
                }
                icon={<Image aria-hidden="true" className="h-4 w-4" />}
            >
                <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,220px)_auto] sm:justify-between">
                    <Select
                        density="compact"
                        value={filter}
                        ariaLabel={t({
                            id: 'settings.media.filter_label',
                            message: 'Filter media by use'
                        })}
                        onValueChange={(value) => {
                            updateSearch({
                                status: value === 'all' ? undefined : value,
                                page: undefined
                            });
                        }}
                        items={filterItems.map((item) => ({
                            value: item.value,
                            label: i18n._(item.label)
                        }))}
                    />
                    <Button
                        density="compact"
                        variant="secondary"
                        isLoading={refreshMutation.isPending}
                        onClick={() => refreshMutation.mutate()}
                    >
                        <RotateCw aria-hidden="true" className="h-4 w-4" />
                        <Trans id="settings.media.refresh">Check again</Trans>
                    </Button>
                </div>

                <p className="mb-4 text-xs leading-relaxed text-content-secondary">
                    {data &&
                        i18n._({
                            id: 'settings.media.checked',
                            message: 'Last checked {time}.',
                            values: { time: formatTime(data.checkedDate) }
                        })}{' '}
                    {i18n._({
                        id: 'settings.media.protection',
                        message:
                            'Files uploaded in the last {hours} hours cannot be deleted yet, so posts being written keep their images.',
                        values: { hours: data?.protectionHours ?? 24 }
                    })}
                </p>

                {deletableItems.length > 0 && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-subtle px-4 py-2">
                        <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm text-content [@media(pointer:fine)]:min-h-9">
                            <input
                                type="checkbox"
                                className="size-4 accent-action"
                                checked={allSelected}
                                onChange={toggleAll}
                            />
                            <Trans id="settings.media.select_page">Select unused files on this page</Trans>
                        </label>
                        <Button
                            density="compact"
                            size="sm"
                            variant="danger"
                            disabled={!pending.paths.length || deleteMutation.isPending}
                            onClick={() => void requestDelete(pending)}
                        >
                            <Trash2 aria-hidden="true" className="h-4 w-4" />
                            {i18n._({
                                id: 'settings.media.delete_selected',
                                message: 'Delete selected ({count})',
                                values: { count: pending.paths.length }
                            })}
                        </Button>
                    </div>
                )}

                {isFetching && data && (
                    <p className="mb-3 text-xs text-content-secondary" role="status">
                        <Trans id="settings.media.updating">Updating the list…</Trans>
                    </p>
                )}

                <div
                    ref={listRef}
                    className="scroll-mt-24 divide-y divide-line overflow-hidden rounded-xl border border-line"
                >
                    {items.map((item) => {
                        const deletable = isDeletableMedia(item);
                        return (
                            <div key={item.path} className="flex gap-4 px-4 py-4">
                                <div className="flex w-4 shrink-0 justify-center pt-6">
                                    {deletable && (
                                        <label className="touch-target relative inline-flex cursor-pointer">
                                            <input
                                                type="checkbox"
                                                className="size-4 accent-action"
                                                checked={selected.has(item.path)}
                                                onChange={() => toggle(item.path)}
                                                aria-label={i18n._({
                                                    id: 'settings.media.select_file',
                                                    message: 'Select {name}',
                                                    values: { name: item.name }
                                                })}
                                            />
                                        </label>
                                    )}
                                </div>
                                <MediaPreview
                                    item={item}
                                    label={i18n._({
                                        id: 'settings.media.open_file',
                                        message: 'Open {name}',
                                        values: { name: item.name }
                                    })}
                                />
                                <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                    <div className="min-w-0">
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                            <span
                                                className="min-w-0 break-all text-sm font-semibold text-content"
                                                title={item.path}
                                            >
                                                {item.name}
                                            </span>
                                            {statusBadge(item)}
                                        </div>
                                        <p className="mt-1 text-xs text-content-secondary">
                                            {i18n._({
                                                id: 'settings.media.meta',
                                                message: '{size} · {uploader} · {date}',
                                                values: {
                                                    size: formatFileSize(item.size, locale),
                                                    uploader: item.uploader
                                                        ? `@${item.uploader}`
                                                        : t({
                                                              id: 'settings.media.unknown_uploader',
                                                              message: 'Unknown uploader'
                                                          }),
                                                    date: formatDate(item.uploadedDate)
                                                }
                                            })}
                                        </p>
                                        {item.usages.length > 0 && (
                                            <ul className="mt-2 space-y-1 text-xs text-content-secondary">
                                                {item.usages.map((usage) => (
                                                    <li
                                                        key={`${usage.type}:${usage.url ?? ''}:${usage.label}`}
                                                        className="flex min-w-0 items-center gap-1.5"
                                                    >
                                                        <span className="shrink-0 font-medium text-content">
                                                            {i18n._(usageLabels[usage.type])}
                                                        </span>
                                                        {usage.url ? (
                                                            <a
                                                                href={usage.url}
                                                                target="_blank"
                                                                rel="noreferrer"
                                                                className="inline-flex min-w-0 items-center gap-1 hover:underline"
                                                            >
                                                                <span className="truncate">{usage.label}</span>
                                                                <ExternalLink
                                                                    aria-hidden="true"
                                                                    className="h-3 w-3 shrink-0 text-content-hint"
                                                                />
                                                            </a>
                                                        ) : (
                                                            usage.label && (
                                                                <span className="min-w-0 truncate">{usage.label}</span>
                                                            )
                                                        )}
                                                        {usage.state && (
                                                            <span className="shrink-0 text-content-hint">
                                                                {i18n._(stateLabels[usage.state])}
                                                            </span>
                                                        )}
                                                    </li>
                                                ))}
                                                {item.usageCount > item.usages.length && (
                                                    <li className="text-content-hint">
                                                        {i18n._({
                                                            id: 'settings.media.usage.more',
                                                            message: 'And {count} more',
                                                            values: { count: item.usageCount - item.usages.length }
                                                        })}
                                                    </li>
                                                )}
                                            </ul>
                                        )}
                                    </div>
                                    {deletable && (
                                        <Button
                                            density="compact"
                                            size="sm"
                                            variant="danger"
                                            className="self-start"
                                            isLoading={isDeleting(item)}
                                            disabled={deleteMutation.isPending}
                                            onClick={() =>
                                                void requestDelete(selectedDeletion([item], new Set([item.path])))
                                            }
                                        >
                                            <Trash2 aria-hidden="true" className="h-4 w-4" />
                                            <Trans id="settings.media.delete">Delete</Trans>
                                        </Button>
                                    )}
                                </div>
                            </div>
                        );
                    })}

                    {!data && !isError && (
                        <LoadingState
                            type="list"
                            ariaLabel={t({
                                id: 'settings.media.loading',
                                message: 'Checking media files…'
                            })}
                        />
                    )}

                    {isError ? (
                        <div className="px-4 py-8 text-center text-sm text-danger" role="alert">
                            <Trans id="settings.media.load_failed">
                                Could not load the media library. Try again shortly.
                            </Trans>
                        </div>
                    ) : (
                        data &&
                        items.length === 0 && (
                            <div className="px-4 py-8 text-center text-sm text-content-secondary">
                                <Trans id="settings.media.empty">No files match this filter.</Trans>
                            </div>
                        )
                    )}
                </div>

                {data && (
                    <SettingsPagination
                        page={String(data.pagination.page)}
                        lastPage={data.pagination.totalPages}
                        ariaLabel={t({
                            id: 'settings.media.pagination',
                            message: 'Media pages'
                        })}
                        onPageChange={(value) => goToPage(Number(value))}
                    />
                )}
            </Card>
        </div>
    );
};

export default MediaLibrarySetting;
