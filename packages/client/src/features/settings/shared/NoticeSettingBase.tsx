import { Fragment, useMemo, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { toast } from '~/utils/toast';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Megaphone, Pencil, Trash2 } from '~/ui/icons';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { useConfirm } from '~/hooks/useConfirm';
import { SettingsEmptyState, SettingsHeader, SettingsHeaderAction, SettingsListItem } from '../layout';
import { Button, Checkbox, Dropdown, Input } from '~/components/shared';
import { Toggle } from '~/ui/toggle';
import { getSettingsIconClass, SETTINGS_LIST_TITLE } from '~/styles/settingsStyles';
import {
    getNotices,
    createNotice,
    updateNotice,
    deleteNotice,
    getGlobalNotices,
    createGlobalNotice,
    updateGlobalNotice,
    deleteGlobalNotice,
    type NoticeData,
    type NoticeCreateData,
    type NoticeUpdateData,
    type GlobalNoticeData,
    type GlobalNoticeCreateData,
    type GlobalNoticeUpdateData
} from '~/lib/api/settings';

type NoticeScope = 'user' | 'global';
type NoticeItem = NoticeData | GlobalNoticeData;
type NoticeCreatePayload = NoticeCreateData | GlobalNoticeCreateData;
type NoticeUpdatePayload = NoticeUpdateData | GlobalNoticeUpdateData;

interface NoticeSettingBaseProps {
    scope: NoticeScope;
}

const isValidNoticeUrl = (value: string) => {
    if (value.startsWith('/')) {
        return true;
    }

    try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
};

interface NoticeFormInputs {
    title: string;
    url: string;
    isActive: boolean;
}

const defaultValues: NoticeFormInputs = {
    title: '',
    url: '',
    isActive: true
};

const NoticeSettingBase = ({ scope }: NoticeSettingBaseProps) => {
    const { i18n, t } = useLingui();
    const [showForm, setShowForm] = useState(false);
    const [editingNotice, setEditingNotice] = useState<NoticeItem | null>(null);
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const noticeSchema = useMemo(
        () =>
            z.object({
                title: z
                    .string()
                    .trim()
                    .min(
                        1,
                        t({
                            id: 'settings.notices.validation.title_required',
                            message: 'Enter a notice title.'
                        })
                    )
                    .max(
                        200,
                        t({
                            id: 'settings.notices.validation.title_max_length',
                            message: 'Notice titles must be 200 characters or fewer.'
                        })
                    ),
                url: z
                    .string()
                    .trim()
                    .min(
                        1,
                        t({
                            id: 'settings.notices.validation.url_required',
                            message: 'Enter a URL.'
                        })
                    )
                    .refine(
                        isValidNoticeUrl,
                        t({
                            id: 'settings.notices.validation.url_invalid',
                            message: 'Enter an absolute HTTP(S) URL or an internal path beginning with /.'
                        })
                    ),
                isActive: z.boolean()
            }),
        [t]
    );
    const {
        register,
        handleSubmit,
        reset,
        watch,
        setValue,
        formState: { errors }
    } = useForm<NoticeFormInputs>({
        resolver: zodResolver(noticeSchema),
        defaultValues
    });

    const isGlobal = scope === 'global';
    const queryKey = isGlobal ? ['global-notices'] : ['notices'];

    const { data: noticesData } = useSuspenseQuery({
        queryKey,
        queryFn: async () => {
            const { data } = isGlobal ? await getGlobalNotices() : await getNotices();
            if (data.status === 'DONE') {
                return data.body.notices as NoticeItem[];
            }
            throw new Error(
                t({
                    id: 'settings.notices.load_failed',
                    message: 'Could not load notices.'
                })
            );
        }
    });

    const createMutation = useMutation({
        mutationFn: (data: NoticeCreatePayload) =>
            isGlobal ? createGlobalNotice(data as GlobalNoticeCreateData) : createNotice(data as NoticeCreateData),
        onSuccess: () => {
            toast.success(
                i18n._({
                    id: 'settings.notices.create.success',
                    message: '{scope, select, global {Global notice created.} other {Notice created.}}',
                    values: { scope }
                })
            );
            queryClient.invalidateQueries({ queryKey });
            closeForm();
        },
        onError: () => {
            toast.error(
                i18n._({
                    id: 'settings.notices.create.failed',
                    message:
                        '{scope, select, global {Could not create the global notice.} other {Could not create the notice.}}',
                    values: { scope }
                })
            );
        }
    });

    const updateMutation = useMutation({
        mutationFn: ({ id, data }: { id: number; data: NoticeUpdatePayload }) =>
            isGlobal
                ? updateGlobalNotice(id, data as GlobalNoticeUpdateData)
                : updateNotice(id, data as NoticeUpdateData),
        onSuccess: () => {
            toast.success(
                i18n._({
                    id: 'settings.notices.update.success',
                    message: '{scope, select, global {Global notice updated.} other {Notice updated.}}',
                    values: { scope }
                })
            );
            queryClient.invalidateQueries({ queryKey });
        },
        onError: () => {
            toast.error(
                i18n._({
                    id: 'settings.notices.update.failed',
                    message:
                        '{scope, select, global {Could not update the global notice.} other {Could not update the notice.}}',
                    values: { scope }
                })
            );
        }
    });

    const deleteMutation = useMutation({
        mutationFn: (id: number) => (isGlobal ? deleteGlobalNotice(id) : deleteNotice(id)),
        onSuccess: () => {
            toast.success(
                i18n._({
                    id: 'settings.notices.delete.success',
                    message: '{scope, select, global {Global notice deleted.} other {Notice deleted.}}',
                    values: { scope }
                })
            );
            queryClient.invalidateQueries({ queryKey });
        },
        onError: () => {
            toast.error(
                i18n._({
                    id: 'settings.notices.delete.failed',
                    message:
                        '{scope, select, global {Could not delete the global notice.} other {Could not delete the notice.}}',
                    values: { scope }
                })
            );
        }
    });

    const onSubmit = (formData: NoticeFormInputs) => {
        const payload = {
            title: formData.title,
            url: formData.url,
            isActive: formData.isActive
        };

        if (editingNotice) {
            updateMutation.mutate(
                {
                    id: editingNotice.id,
                    data: payload
                },
                { onSuccess: closeForm }
            );
        } else {
            createMutation.mutate(payload);
        }
    };

    const handleDelete = async (id: number) => {
        const confirmed = await confirm({
            title: i18n._({
                id: 'settings.notices.delete.title',
                message: '{scope, select, global {Delete global notice} other {Delete notice}}',
                values: { scope }
            }),
            message: i18n._({
                id: 'settings.notices.delete.confirm',
                message: '{scope, select, global {Delete this global notice?} other {Delete this notice?}}',
                values: { scope }
            }),
            confirmText: t({
                id: 'common.delete',
                message: 'Delete'
            })
        });

        if (confirmed) {
            deleteMutation.mutate(id);
        }
    };

    const handleEdit = (notice: NoticeItem) => {
        setEditingNotice(notice);
        reset({
            title: notice.title,
            url: notice.url,
            isActive: notice.isActive
        });
        setShowForm(true);
    };

    const handleToggleActive = (notice: NoticeItem, isActive: boolean) => {
        updateMutation.mutate({
            id: notice.id,
            data: { isActive }
        });
    };

    const handleCreate = () => {
        setEditingNotice(null);
        reset(defaultValues);
        setShowForm(true);
    };

    const closeForm = () => {
        setShowForm(false);
        setEditingNotice(null);
        reset(defaultValues);
    };

    const isSubmitting =
        createMutation.isPending || (updateMutation.isPending && updateMutation.variables?.data.title !== undefined);
    const togglingId =
        updateMutation.isPending && updateMutation.variables?.data.title === undefined
            ? updateMutation.variables.id
            : null;
    const createAction = (
        <SettingsHeaderAction onClick={handleCreate} variant="primary">
            <Trans id="settings.notices.create_action">Add notice</Trans>
        </SettingsHeaderAction>
    );

    const editorCard = showForm ? (
        <form
            className="bg-surface ring-1 ring-line rounded-2xl p-6 shadow-subtle animate-in fade-in-0 slide-in-from-top-2 motion-interaction"
            onSubmit={handleSubmit(onSubmit)}
        >
            <h3 className="text-base font-semibold text-content mb-4">
                {editingNotice
                    ? i18n._({
                          id: 'settings.notices.form.edit_title',
                          message: '{scope, select, global {Edit global notice} other {Edit notice}}',
                          values: { scope }
                      })
                    : i18n._({
                          id: 'settings.notices.form.create_title',
                          message: '{scope, select, global {Create global notice} other {Create notice}}',
                          values: { scope }
                      })}
            </h3>
            <div className="space-y-4">
                <Input
                    density="compact"
                    label={t({
                        id: 'settings.notices.form.title.label',
                        message: 'Notice title'
                    })}
                    placeholder={t({
                        id: 'settings.notices.form.title.placeholder',
                        message: 'Enter a notice title'
                    })}
                    error={errors.title?.message}
                    {...register('title')}
                />

                <div>
                    <Input
                        density="compact"
                        label="URL"
                        placeholder="https://example.com/notice"
                        error={errors.url?.message}
                        {...register('url')}
                    />
                    {!isGlobal && (
                        <p className="mt-1.5 ml-1 text-xs text-content-secondary">
                            <Trans id="settings.notices.form.url.help">
                                Visitors go to this URL when they select the notice.
                            </Trans>
                        </p>
                    )}
                </div>

                <div className="ml-1">
                    <Checkbox
                        checked={watch('isActive')}
                        onCheckedChange={(checked) => setValue('isActive', checked)}
                        label={t({
                            id: 'settings.notices.form.active.label',
                            message: 'Active'
                        })}
                        description={
                            isGlobal
                                ? undefined
                                : t({
                                      id: 'settings.notices.form.active.help',
                                      message: 'Only active notices are shown on your blog.'
                                  })
                        }
                    />
                </div>

                <div className="flex items-center justify-between gap-3">
                    <Button
                        density="compact"
                        type="button"
                        variant="ghost"
                        size="md"
                        className="min-h-11! [@media(pointer:fine)]:min-h-10!"
                        onClick={closeForm}
                        disabled={isSubmitting}
                    >
                        <Trans id="common.cancel">Cancel</Trans>
                    </Button>
                    <Button
                        density="compact"
                        type="submit"
                        variant="primary"
                        size="md"
                        className="min-h-11! [@media(pointer:fine)]:min-h-10!"
                        isLoading={isSubmitting}
                    >
                        {isSubmitting ? (
                            <Trans id="common.saving">Saving</Trans>
                        ) : editingNotice ? (
                            <Trans id="common.update">Update</Trans>
                        ) : (
                            <Trans id="common.create">Create</Trans>
                        )}
                    </Button>
                </div>
            </div>
        </form>
    ) : null;

    return (
        <div className="space-y-8">
            <SettingsHeader
                title={i18n._({
                    id: 'settings.notices.title_count',
                    message: '{scope, select, global {Global notices ({count})} other {Notices ({count})}}',
                    values: {
                        scope,
                        count: noticesData?.length || 0
                    }
                })}
                description={
                    isGlobal
                        ? t({
                              id: 'settings.notices.global.description',
                              message: 'Active notices are shown across the entire site.'
                          })
                        : t({
                              id: 'settings.notices.user.description',
                              message:
                                  'Active notices appear on the Overview tab of your blog. Selecting one opens its URL.'
                          })
                }
                actionPosition="right"
                action={noticesData && noticesData.length > 0 ? createAction : undefined}
            />

            {showForm && !editingNotice && editorCard}

            {noticesData && noticesData.length > 0 ? (
                <div className="space-y-3">
                    {noticesData.map((notice) =>
                        editingNotice?.id === notice.id ? (
                            <Fragment key={notice.id}>{editorCard}</Fragment>
                        ) : (
                            <SettingsListItem
                                key={notice.id}
                                onClick={() => handleEdit(notice)}
                                left={
                                    <div className={getSettingsIconClass('default')}>
                                        <Megaphone aria-hidden="true" className="h-4 w-4" />
                                    </div>
                                }
                                actions={
                                    <div className="flex items-center gap-1">
                                        <Toggle
                                            checked={notice.isActive}
                                            disabled={togglingId === notice.id}
                                            onCheckedChange={(checked) => handleToggleActive(notice, checked)}
                                            aria-label={i18n._({
                                                id: 'settings.notices.list.active_label',
                                                message: 'Show “{title}”',
                                                values: { title: notice.title }
                                            })}
                                        />
                                        <Dropdown
                                            density="compact"
                                            triggerAriaLabel={
                                                isGlobal
                                                    ? i18n._({
                                                          id: 'settings.notices.list.global_menu_label',
                                                          message: 'Open menu for global notice “{title}”',
                                                          values: { title: notice.title }
                                                      })
                                                    : i18n._({
                                                          id: 'settings.notices.list.user_menu_label',
                                                          message: 'Open menu for notice “{title}”',
                                                          values: { title: notice.title }
                                                      })
                                            }
                                            triggerClassName="min-h-11 min-w-11 [@media(pointer:fine)]:min-h-9 [@media(pointer:fine)]:min-w-9"
                                            items={[
                                                {
                                                    label: t({
                                                        id: 'common.edit',
                                                        message: 'Edit'
                                                    }),
                                                    icon: <Pencil aria-hidden="true" className="h-4 w-4" />,
                                                    onClick: () => handleEdit(notice)
                                                },
                                                {
                                                    label: t({
                                                        id: 'common.delete',
                                                        message: 'Delete'
                                                    }),
                                                    icon: <Trash2 aria-hidden="true" className="h-4 w-4" />,
                                                    onClick: () => handleDelete(notice.id),
                                                    variant: 'danger'
                                                }
                                            ]}
                                        />
                                    </div>
                                }
                            >
                                <h3
                                    className={`${SETTINGS_LIST_TITLE} truncate ${notice.isActive ? '' : 'text-content-secondary'}`}
                                >
                                    {notice.title}
                                </h3>
                                <p className="mt-1 truncate text-sm text-content-secondary">{notice.url}</p>
                            </SettingsListItem>
                        )
                    )}
                </div>
            ) : !showForm ? (
                <SettingsEmptyState
                    icon={<Megaphone aria-hidden="true" className="h-4 w-4" />}
                    title={
                        isGlobal
                            ? t({
                                  id: 'settings.notices.empty.global',
                                  message: 'No global notices yet'
                              })
                            : t({
                                  id: 'settings.notices.empty.user',
                                  message: 'No notices yet'
                              })
                    }
                    action={createAction}
                />
            ) : null}
        </div>
    );
};

export default NoticeSettingBase;
