import type React from 'react';
import { useState, useEffect, useRef, useCallback } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { toast } from '~/utils/toast';
import { useConfirm } from '~/hooks/useConfirm';
import PostEditorWrapper from './PostEditorWrapper';
import PostActions from './components/PostActions';
import PostForm from './components/PostForm';
import SettingsDrawer from './components/SettingsDrawer';
import ScheduleStatusNotice from './components/ScheduleStatusNotice';
import EditRecoveryNotice from './components/EditRecoveryNotice';
import PostRevisionDialog from './components/PostRevisionDialog';
import { useLeaveWarning } from './hooks/useLeaveWarning';
import { useEditorError } from './hooks/useEditorError';
import { EditorRequestError, type EditorFailure } from './utils/requestError';
import { getSeries } from '~/lib/api/settings';
import {
    cancelPostSchedule,
    deletePost,
    getPostForEdit,
    publishScheduledPostNow,
    submitPostEdit
} from '~/lib/api/posts';
import { api } from '~/components/shared';
import { logger } from '~/utils/logger';
import type { Series } from './types';
import { isFutureScheduleDate, parseScheduleDate, toReservedDateValue } from './utils/scheduleDate';
import {
    clearPostEditRecovery,
    postEditRecoverySnapshotsMatch,
    readPostEditRecovery,
    resolveRecoveredSeries,
    writePostEditRecovery,
    type PostEditRecovery,
    type PostEditRecoverySnapshot
} from './utils/postEditRecovery';

interface EditPostEditorProps {
    username: string;
    postUrl: string;
}

interface DirtySnapshot {
    title: string;
    subtitle: string;
    url: string;
    content: string;
    metaDescription: string;
    hide: boolean;
    advertise: boolean;
    allowComments: boolean;
    coverLayout: string;
    coverImagePosition: string;
    coverImageRatio: string;
    reservedDate: string;
    tags: string[];
    seriesUrl: string;
    imagePreview: string | null;
    imageDeleted: boolean;
    imageFilePending: boolean;
}

const EditPostEditor = ({ username, postUrl }: EditPostEditorProps) => {
    const { t } = useLingui();
    const readError = useEditorError();
    const { confirm } = useConfirm();
    const [isLoading, setIsLoading] = useState(true);
    const [seriesList, setSeriesList] = useState<Series[]>([]);
    const [isSettingsDrawerOpen, setIsSettingsDrawerOpen] = useState(false);

    const [formData, setFormData] = useState({
        title: '',
        subtitle: '',
        url: '',
        content: '',
        metaDescription: '',
        hide: false,
        advertise: false,
        allowComments: true,
        coverLayout: 'default',
        coverImagePosition: 'right',
        coverImageRatio: 'auto',
        reservedDate: ''
    });

    const [tags, setTags] = useState<string[]>([]);
    const [imagePreview, setImagePreview] = useState<string | null>(null);
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [imageDeleted, setImageDeleted] = useState(false);
    const [selectedSeries, setSelectedSeries] = useState<Series>({
        id: '',
        name: '',
        url: ''
    });
    const [isScheduledPost, setIsScheduledPost] = useState(false);
    const [pendingScheduleAction, setPendingScheduleAction] = useState<'cancel' | 'publish-now' | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isEditorMediaUploading, setIsEditorMediaUploading] = useState(false);
    const [availableRecovery, setAvailableRecovery] = useState<PostEditRecovery | null>(null);
    const [lastSaved, setLastSaved] = useState<Date | null>(null);
    const [browserBackup, setBrowserBackup] = useState<{ savedAt: Date; snapshot: PostEditRecoverySnapshot } | null>(
        null
    );
    const [backupError, setBackupError] = useState<EditorFailure | null>(null);
    const [updateError, setUpdateError] = useState<EditorFailure | null>(null);
    const [recoveryEditorRevision, setRecoveryEditorRevision] = useState(0);
    const [isRevisionDialogOpen, setIsRevisionDialogOpen] = useState(false);

    const failure =
        updateError && (!backupError || updateError.occurredAt >= backupError.occurredAt) ? updateError : backupError;

    const formRef = useRef<HTMLFormElement>(null);
    const imageReadRef = useRef(0);
    const initialDataRef = useRef<DirtySnapshot | null>(null);
    const initialRecoverySnapshotRef = useRef<PostEditRecoverySnapshot | null>(null);
    const baseRevisionRef = useRef('');
    const initialImagePreviewRef = useRef<string | null>(null);
    const initialSeriesRef = useRef<Series>({
        id: '',
        name: '',
        url: ''
    });
    const isIntentionalSubmitRef = useRef(false);
    const isSubmitLockedRef = useRef(false);
    const revisionTriggerRef = useRef<HTMLButtonElement | null>(null);

    const createDirtySnapshot = useCallback(
        (): DirtySnapshot => ({
            title: formData.title,
            subtitle: formData.subtitle,
            url: formData.url,
            content: formData.content,
            metaDescription: formData.metaDescription,
            hide: formData.hide,
            advertise: formData.advertise,
            allowComments: formData.allowComments,
            coverLayout: formData.coverLayout,
            coverImagePosition: formData.coverImagePosition,
            coverImageRatio: formData.coverImageRatio,
            reservedDate: formData.reservedDate,
            tags,
            seriesUrl: selectedSeries.url,
            imagePreview,
            imageDeleted,
            imageFilePending: Boolean(imageFile)
        }),
        [formData, tags, selectedSeries.url, imagePreview, imageDeleted, imageFile]
    );

    const createRecoverySnapshot = useCallback(
        (): PostEditRecoverySnapshot => ({
            title: formData.title,
            subtitle: formData.subtitle,
            content: formData.content,
            metaDescription: formData.metaDescription,
            hide: formData.hide,
            advertise: formData.advertise,
            allowComments: formData.allowComments,
            coverLayout: formData.coverLayout,
            coverImagePosition: formData.coverImagePosition,
            coverImageRatio: formData.coverImageRatio,
            reservedDate: formData.reservedDate,
            tags,
            seriesUrl: selectedSeries.url,
            imageDeleted,
            coverImageUrl: !imageDeleted && imagePreview?.startsWith('/resources/media/') ? imagePreview : undefined
        }),
        [formData, tags, selectedSeries.url, imageDeleted, imagePreview]
    );

    useEffect(() => {
        const fetchData = async () => {
            setIsLoading(true);
            try {
                const { data: seriesResponse } = await getSeries();
                if (seriesResponse.status === 'DONE') {
                    const mappedSeries = (seriesResponse.body.series || []).map((s) => ({
                        id: String(s.id),
                        name: s.title,
                        url: s.url
                    }));
                    setSeriesList(mappedSeries);
                }

                const { data: postResponse } = await getPostForEdit(username, postUrl);
                if (postResponse.status === 'DONE') {
                    const postData = postResponse.body;
                    const reservedDate = postData.isScheduled ? toReservedDateValue(postData.publishedDate) : '';
                    const initialFormData = {
                        title: postData.title || '',
                        subtitle: postData.subtitle || '',
                        url: postData.url || '',
                        content: postData.contentHtml || '',
                        metaDescription: postData.description || '',
                        hide: postData.isHide || false,
                        advertise: postData.isAdvertise || false,
                        allowComments: !(postData.blockComment ?? false),
                        coverLayout: postData.coverLayout || 'default',
                        coverImagePosition: postData.coverImagePosition || 'right',
                        coverImageRatio: postData.coverImageRatio || 'auto',
                        reservedDate
                    };
                    const initialTags = postData.tags || [];
                    const initialSeries = {
                        id: postData.series?.id || '',
                        name: postData.series?.name || '',
                        url: postData.series?.url || ''
                    };
                    const initialImagePreview = postData.image || null;
                    const initialRecoverySnapshot: PostEditRecoverySnapshot = {
                        title: initialFormData.title,
                        subtitle: initialFormData.subtitle,
                        content: initialFormData.content,
                        metaDescription: initialFormData.metaDescription,
                        hide: initialFormData.hide,
                        advertise: initialFormData.advertise,
                        allowComments: initialFormData.allowComments,
                        coverLayout: initialFormData.coverLayout,
                        coverImagePosition: initialFormData.coverImagePosition,
                        coverImageRatio: initialFormData.coverImageRatio,
                        reservedDate,
                        tags: initialTags,
                        seriesUrl: initialSeries.url,
                        imageDeleted: false,
                        coverImageUrl: initialImagePreview?.startsWith('/resources/media/')
                            ? initialImagePreview
                            : undefined
                    };
                    const baseRevision = postData.updatedDate || JSON.stringify(initialRecoverySnapshot);
                    const serverSaved = postData.updatedDate ? new Date(postData.updatedDate) : null;
                    setLastSaved(serverSaved && Number.isFinite(serverSaved.getTime()) ? serverSaved : null);

                    setFormData(initialFormData);
                    setIsScheduledPost(Boolean(postData.isScheduled));
                    setTags(initialTags);
                    initialDataRef.current = {
                        ...initialFormData,
                        tags: initialTags,
                        seriesUrl: initialSeries.url,
                        imagePreview: initialImagePreview,
                        imageDeleted: false,
                        imageFilePending: false
                    };
                    initialRecoverySnapshotRef.current = initialRecoverySnapshot;
                    baseRevisionRef.current = baseRevision;
                    initialImagePreviewRef.current = initialImagePreview;
                    initialSeriesRef.current = initialSeries;
                    setImagePreview(initialImagePreview);
                    setSelectedSeries(initialSeries);
                    setAvailableRecovery(
                        readPostEditRecovery({
                            username,
                            postUrl,
                            baseRevision,
                            baseline: initialRecoverySnapshot
                        })
                    );
                    setImageDeleted(false);
                }
            } catch {
                toast.error(
                    t({
                        id: 'editor.error.load_post',
                        message: 'Could not load the post.'
                    })
                );
            } finally {
                setIsLoading(false);
            }
        };

        fetchData();
    }, [username, postUrl, t]);

    const hasUnsavedChanges = useCallback(() => {
        if (!initialDataRef.current) return false;
        return JSON.stringify(createDirtySnapshot()) !== JSON.stringify(initialDataRef.current);
    }, [createDirtySnapshot]);

    const hasReservedDateChanged = () => {
        return formData.reservedDate !== (initialDataRef.current?.reservedDate || '');
    };

    const persistRecovery = useCallback(() => {
        const baseline = initialRecoverySnapshotRef.current;
        const baseRevision = baseRevisionRef.current;
        if (isLoading || availableRecovery || !baseline || !baseRevision) return;

        const snapshot = createRecoverySnapshot();
        if (postEditRecoverySnapshotsMatch(snapshot, baseline)) {
            clearPostEditRecovery({
                username,
                postUrl
            });
            setBrowserBackup(null);
            setBackupError(null);
            return;
        }

        const saved = writePostEditRecovery({
            username,
            postUrl,
            baseRevision,
            snapshot
        });
        if (saved) {
            setBrowserBackup({ savedAt: new Date(), snapshot });
            setBackupError(null);
        } else {
            setBackupError({
                operation: 'backup',
                occurredAt: Date.now(),
                message: t({
                    id: 'editor.feedback.backup_unavailable',
                    message: 'Could not back up your edits in this browser. Keep this page open and retry.'
                })
            });
        }
    }, [isLoading, availableRecovery, createRecoverySnapshot, username, postUrl, t]);

    useEffect(() => {
        const baseline = initialRecoverySnapshotRef.current;
        if (isLoading || availableRecovery || !baseline || !baseRevisionRef.current) return;

        const snapshot = createRecoverySnapshot();
        if (postEditRecoverySnapshotsMatch(snapshot, baseline)) {
            clearPostEditRecovery({
                username,
                postUrl
            });
            setBrowserBackup(null);
            setBackupError(null);
            return;
        }

        const timeoutId = window.setTimeout(persistRecovery, 1000);
        return () => window.clearTimeout(timeoutId);
    }, [isLoading, availableRecovery, createRecoverySnapshot, persistRecovery, username, postUrl]);

    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (isIntentionalSubmitRef.current) {
                return;
            }

            persistRecovery();
            if (hasUnsavedChanges()) {
                e.preventDefault();
            }
        };
        let leavingDocument = false;
        const handlePageShow = () => {
            leavingDocument = false;
        };
        const handlePageHide = () => {
            leavingDocument = true;
            if (!isIntentionalSubmitRef.current) {
                persistRecovery();
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        const handleVisibility = () => {
            if (document.visibilityState === 'hidden' && !leavingDocument && !isIntentionalSubmitRef.current)
                persistRecovery();
        };
        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('pagehide', handlePageHide);
        window.addEventListener('pageshow', handlePageShow);
        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('pagehide', handlePageHide);
            window.removeEventListener('pageshow', handlePageShow);
        };
    }, [hasUnsavedChanges, persistRecovery]);

    useLeaveWarning({
        warns: () => !isIntentionalSubmitRef.current && hasUnsavedChanges(),
        beforeLeave: () => {
            if (!isIntentionalSubmitRef.current) persistRecovery();
        }
    });

    const handleRecoverEdit = () => {
        if (!availableRecovery) return;

        const recovery = availableRecovery.snapshot;
        setFormData((prev) => ({
            ...prev,
            title: recovery.title,
            subtitle: recovery.subtitle,
            content: recovery.content,
            metaDescription: recovery.metaDescription,
            hide: recovery.hide,
            advertise: recovery.advertise,
            allowComments: recovery.allowComments,
            coverLayout: recovery.coverLayout,
            coverImagePosition: recovery.coverImagePosition,
            coverImageRatio: recovery.coverImageRatio,
            reservedDate: toReservedDateValue(recovery.reservedDate)
        }));
        setTags([...recovery.tags]);

        setSelectedSeries(
            resolveRecoveredSeries(recovery.seriesUrl, seriesList, initialSeriesRef.current, {
                id: '',
                name: '',
                url: ''
            })
        );

        setImageFile(null);
        imageReadRef.current += 1;
        setImagePreview(recovery.imageDeleted ? null : (recovery.coverImageUrl ?? initialImagePreviewRef.current));
        setImageDeleted(recovery.imageDeleted);
        setAvailableRecovery(null);
        setRecoveryEditorRevision((revision) => revision + 1);
        toast.success(
            t({
                id: 'editor.recovery.success',
                message: 'Backup recovered. Select Update to save these changes.'
            })
        );
    };

    const handleDiscardRecovery = async () => {
        if (!availableRecovery) return;

        const confirmed = await confirm({
            title: t({
                id: 'editor.recovery.confirm_delete_title',
                message: 'Delete edit backup'
            }),
            message: t({
                id: 'editor.recovery.confirm_delete_description',
                message: 'Unrecovered edits will be deleted from this browser.'
            }),
            confirmText: t({
                id: 'editor.recovery.delete_backup',
                message: 'Delete backup'
            }),
            cancelText: t({
                id: 'common.cancel',
                message: 'Cancel'
            }),
            variant: 'danger'
        });
        if (!confirmed) return;

        clearPostEditRecovery({
            username,
            postUrl
        });
        setAvailableRecovery(null);
        toast.info(
            t({
                id: 'editor.recovery.deleted',
                message: 'Edit backup deleted.'
            })
        );
    };

    const handleTitleChange = (title: string) => {
        setFormData((prev) => ({
            ...prev,
            title
        }));
    };

    const handleSubtitleChange = (subtitle: string) => {
        setFormData((prev) => ({
            ...prev,
            subtitle
        }));
    };

    const handleImageUpload = (file: File) => {
        if (file) {
            const version = ++imageReadRef.current;
            setImageFile(file);
            setImageDeleted(false);
            const reader = new FileReader();
            reader.onload = (e) => {
                if (version !== imageReadRef.current) return;
                setImagePreview(e.target?.result as string);
            };
            reader.readAsDataURL(file);
        }
    };

    const handleRemoveImage = () => {
        imageReadRef.current += 1;
        setImagePreview(null);
        setImageFile(null);
        setImageDeleted(true);
    };

    const handleEditorImageUpload = async (file: File) => {
        const { data } = await api.uploadImage(file).catch((error) => {
            logger.error('Image upload failed', error);
            throw new Error(
                t({
                    id: 'editor.media.error.upload',
                    message: 'File upload failed.'
                })
            );
        });

        if (data.status === 'DONE') {
            return data.body.url;
        }

        throw new Error(
            data.errorMessage ||
                t({
                    id: 'editor.media.error.upload',
                    message: 'File upload failed.'
                })
        );
    };

    const rejectUpdate = (message: string) => {
        setUpdateError({ operation: 'update', message, occurredAt: Date.now() });
        toast.error(message);
    };

    const validateForm = () => {
        if (!formData.title.trim()) {
            rejectUpdate(
                t({
                    id: 'editor.validation.title_required',
                    message: 'Enter a title.'
                })
            );
            return false;
        }

        if (isScheduledPost && hasReservedDateChanged()) {
            if (!parseScheduleDate(formData.reservedDate)) {
                rejectUpdate(
                    t({
                        id: 'editor.validation.schedule_invalid',
                        message: 'Check the scheduled time.'
                    })
                );
                return false;
            }

            if (!isFutureScheduleDate(formData.reservedDate)) {
                rejectUpdate(
                    t({
                        id: 'editor.validation.schedule_future',
                        message: 'Choose a scheduled time in the future.'
                    })
                );
                return false;
            }
        }

        return true;
    };

    const submitCurrentPost = async () => {
        if (availableRecovery) {
            toast.warning(
                t({
                    id: 'editor.recovery.resolve_first',
                    message: 'Recover or delete the edit backup first.'
                })
            );
            return;
        }
        if (!hasUnsavedChanges() || isSubmitLockedRef.current) return;
        if (!validateForm()) return;

        if (isEditorMediaUploading) {
            toast.warning(
                t({
                    id: 'editor.media.wait_before_update',
                    message: 'Wait for the upload to finish before updating.'
                })
            );
            return;
        }

        const form = formRef.current;
        if (!form) return;

        isSubmitLockedRef.current = true;
        setIsSubmitting(true);
        try {
            const payload = new FormData(form);
            payload.set('title', formData.title);
            payload.set('subtitle', formData.subtitle);
            payload.set('url', formData.url);
            payload.set('contentHtml', formData.content);
            payload.set('metaDescription', formData.metaDescription);
            payload.set('hide', formData.hide ? 'true' : 'false');
            payload.set('advertise', formData.advertise ? 'true' : 'false');
            payload.set('blockComment', formData.allowComments ? 'false' : 'true');
            payload.set('tag', tags.join(','));
            payload.set('coverLayout', formData.coverLayout);
            payload.set('coverImagePosition', formData.coverImagePosition);
            payload.set('coverImageRatio', formData.coverImageRatio);

            payload.set('series', selectedSeries.id);

            if (isScheduledPost && hasReservedDateChanged()) {
                payload.set('reservedDate', toReservedDateValue(formData.reservedDate));
            } else {
                payload.delete('reservedDate');
            }

            if (imageDeleted) {
                payload.set('imageDelete', 'true');
            } else {
                payload.delete('imageDelete');
                if (imageFile) payload.set('image', imageFile);
                else if (imagePreview?.startsWith('/resources/media/')) payload.set('coverImageUrl', imagePreview);
            }

            const { data } = await submitPostEdit(username, postUrl, payload);
            if (data.status === 'ERROR') {
                isSubmitLockedRef.current = false;
                setIsSubmitting(false);
                rejectUpdate(
                    readError(
                        new EditorRequestError(data),
                        t({
                            id: 'editor.error.update',
                            message: 'Could not update the post.'
                        })
                    )
                );
                return;
            }

            clearPostEditRecovery({
                username,
                postUrl
            });
            isIntentionalSubmitRef.current = true;
            window.location.assign(`/@${encodeURIComponent(username)}/${encodeURIComponent(postUrl)}`);
        } catch (error) {
            isSubmitLockedRef.current = false;
            isIntentionalSubmitRef.current = false;
            rejectUpdate(
                readError(
                    error,
                    t({
                        id: 'editor.error.update',
                        message: 'Could not update the post.'
                    })
                )
            );
            setIsSubmitting(false);
        }
    };

    const handleSubmit = async () => {
        await submitCurrentPost();
    };

    const handleDelete = async () => {
        const confirmed = await confirm({
            title: t({
                id: 'editor.trash.title',
                message: 'Move to trash'
            }),
            message: t({
                id: 'editor.confirm.move_to_trash',
                message: 'Move this post to the trash? You can restore it from post settings.'
            }),
            confirmText: t({
                id: 'editor.trash.confirm',
                message: 'Move to trash'
            }),
            variant: 'danger'
        });

        if (!confirmed) return;

        setIsSubmitting(true);
        try {
            const { data } = await deletePost(username, postUrl);
            if (data.status === 'ERROR') {
                toast.error(
                    data.errorMessage ||
                        t({
                            id: 'editor.error.move_to_trash',
                            message: 'Could not move the post to the trash.'
                        })
                );
                setIsSubmitting(false);
                return;
            }

            clearPostEditRecovery({
                username,
                postUrl
            });
            isIntentionalSubmitRef.current = true;
            window.location.assign(`/@${encodeURIComponent(username)}`);
        } catch {
            toast.error(
                t({
                    id: 'editor.error.move_to_trash',
                    message: 'Could not move the post to the trash.'
                })
            );
            setIsSubmitting(false);
        }
    };

    const handleOpenRevisionHistory = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (availableRecovery) {
            toast.warning(
                t({
                    id: 'editor.recovery.resolve_first',
                    message: 'Recover or delete the edit backup first.'
                })
            );
            return;
        }
        if (hasUnsavedChanges()) {
            toast.warning(
                t({
                    id: 'editor.revisions.save_changes_first',
                    message: 'Update your changes before opening revision history.'
                })
            );
            return;
        }
        if (isEditorMediaUploading) {
            toast.warning(
                t({
                    id: 'editor.media.wait_before_revisions',
                    message: 'Wait for the upload to finish before opening revision history.'
                })
            );
            return;
        }

        revisionTriggerRef.current = event.currentTarget;
        setIsSettingsDrawerOpen(false);
        setIsRevisionDialogOpen(true);
    };

    const handleRevisionRestored = () => {
        clearPostEditRecovery({
            username,
            postUrl
        });
        isIntentionalSubmitRef.current = true;
        window.location.reload();
    };

    const canRunScheduleAction = () => {
        if (availableRecovery) {
            toast.warning(
                t({
                    id: 'editor.recovery.resolve_first',
                    message: 'Recover or delete the edit backup first.'
                })
            );
            return false;
        }

        if (hasUnsavedChanges()) {
            toast.warning(
                t({
                    id: 'editor.schedule.save_changes_first',
                    message: 'Update your changes before changing the schedule.'
                })
            );
            return false;
        }

        if (isEditorMediaUploading) {
            toast.warning(
                t({
                    id: 'editor.media.wait_before_schedule_change',
                    message: 'Wait for the upload to finish before changing the schedule.'
                })
            );
            return false;
        }

        return true;
    };

    const handleCancelSchedule = async () => {
        if (!canRunScheduleAction()) return;

        const confirmed = await confirm({
            title: t({
                id: 'editor.schedule.cancel',
                message: 'Cancel schedule'
            }),
            message: t({
                id: 'editor.schedule.cancel_description',
                message:
                    'Cancel the schedule and return this post to drafts. Its content and settings will be preserved, and it will no longer appear publicly.'
            }),
            confirmText: t({
                id: 'editor.schedule.cancel',
                message: 'Cancel schedule'
            })
        });
        if (!confirmed) return;

        setPendingScheduleAction('cancel');
        setIsSubmitting(true);
        try {
            const { data } = await cancelPostSchedule(username, postUrl);
            if (data.status === 'ERROR') {
                toast.error(
                    data.errorMessage ||
                        t({
                            id: 'editor.schedule.error.cancel',
                            message: 'Could not cancel the schedule.'
                        })
                );
                return;
            }

            clearPostEditRecovery({
                username,
                postUrl
            });
            isIntentionalSubmitRef.current = true;
            window.location.assign(`/write?draft=${encodeURIComponent(data.body.url)}`);
        } catch {
            toast.error(
                t({
                    id: 'editor.schedule.error.cancel',
                    message: 'Could not cancel the schedule.'
                })
            );
        } finally {
            setPendingScheduleAction(null);
            setIsSubmitting(false);
        }
    };

    const handlePublishNow = async () => {
        if (!canRunScheduleAction()) return;

        const confirmed = await confirm({
            title: t({
                id: 'editor.schedule.publish_now',
                message: 'Publish now'
            }),
            message: formData.hide
                ? t({
                      id: 'editor.schedule.publish_now_private_description',
                      message:
                          'Publish now as a private post without waiting for the scheduled time. Only the author will be able to view it.'
                  })
                : t({
                      id: 'editor.schedule.publish_now_public_description',
                      message:
                          'Publish publicly now without waiting for the scheduled time. Connected notification channels will also receive the publication update.'
                  }),
            confirmText: t({
                id: 'editor.schedule.publish_now',
                message: 'Publish now'
            })
        });
        if (!confirmed) return;

        setPendingScheduleAction('publish-now');
        setIsSubmitting(true);
        try {
            const { data } = await publishScheduledPostNow(username, postUrl);
            if (data.status === 'ERROR') {
                toast.error(
                    data.errorMessage ||
                        t({
                            id: 'editor.schedule.error.publish_now',
                            message: 'Could not publish the post now.'
                        })
                );
                return;
            }

            clearPostEditRecovery({
                username,
                postUrl
            });
            isIntentionalSubmitRef.current = true;
            window.location.assign(`/@${encodeURIComponent(username)}/${encodeURIComponent(data.body.url)}`);
        } catch {
            toast.error(
                t({
                    id: 'editor.schedule.error.publish_now',
                    message: 'Could not publish the post now.'
                })
            );
        } finally {
            setPendingScheduleAction(null);
            setIsSubmitting(false);
        }
    };

    if (isLoading) {
        return (
            <PostEditorWrapper title={<Trans id="editor.heading.edit_post">Edit post</Trans>}>
                <div className="flex items-center justify-center py-32">
                    <div className="text-center space-y-4">
                        <div className="inline-block animate-spin rounded-full h-12 w-12 border-4 border-line border-t-action" />
                        <p className="text-content-secondary text-sm font-medium">
                            <Trans id="editor.loading_post">Loading post...</Trans>
                        </p>
                    </div>
                </div>
            </PostEditorWrapper>
        );
    }

    return (
        <PostEditorWrapper title={<Trans id="editor.heading.edit_post">Edit post</Trans>}>
            {availableRecovery && (
                <EditRecoveryNotice
                    recovery={availableRecovery}
                    onRecover={handleRecoverEdit}
                    onDiscard={handleDiscardRecovery}
                />
            )}

            <PostForm
                key={recoveryEditorRevision}
                beforeContent={<ScheduleStatusNotice value={isScheduledPost ? formData.reservedDate : ''} />}
                formRef={formRef}
                formData={formData}
                tags={tags}
                imagePreview={imagePreview}
                selectedSeries={selectedSeries}
                onTitleChange={handleTitleChange}
                onSubtitleChange={handleSubtitleChange}
                onContentChange={(content) =>
                    setFormData((prev) => ({
                        ...prev,
                        content
                    }))
                }
                onTagsChange={setTags}
                onImageUpload={handleImageUpload}
                onImageReuse={(url) => {
                    imageReadRef.current += 1;
                    setImageFile(null);
                    setImagePreview(url);
                    setImageDeleted(false);
                }}
                onEditorImageUpload={handleEditorImageUpload}
                onEditorImageUploadError={(errorMessage) => toast.error(errorMessage)}
                onEditorTemplateError={(errorMessage) => toast.error(errorMessage)}
                onEditorUploadStateChange={setIsEditorMediaUploading}
                onRemoveImage={handleRemoveImage}
            />

            <PostActions
                mode="edit"
                isSaving={false}
                isSubmitting={isSubmitting}
                isMediaUploading={isEditorMediaUploading}
                isSubmitDisabled={Boolean(availableRecovery) || !hasUnsavedChanges()}
                lastSaved={lastSaved}
                lastBackedUp={browserBackup?.savedAt}
                hasPendingChanges={hasUnsavedChanges()}
                hasPendingBackup={
                    Boolean(
                        browserBackup &&
                            !postEditRecoverySnapshotsMatch(browserBackup.snapshot, createRecoverySnapshot())
                    ) || !browserBackup
                }
                hasRecovery={Boolean(availableRecovery)}
                failure={failure}
                onRetryFailure={failure?.operation === 'backup' ? persistRecovery : () => handleSubmit()}
                onManualSave={persistRecovery}
                onSubmit={() => handleSubmit()}
                onOpenHistory={handleOpenRevisionHistory}
                onOpenSettings={() => setIsSettingsDrawerOpen(true)}
            />

            <SettingsDrawer
                isOpen={isSettingsDrawerOpen}
                onClose={() => setIsSettingsDrawerOpen(false)}
                isEdit={true}
                isScheduled={isScheduledPost}
                url={formData.url}
                metaDescription={formData.metaDescription}
                selectedSeries={selectedSeries}
                seriesList={seriesList}
                formData={formData}
                imagePreview={imagePreview}
                onUrlChange={() => {}}
                onMetaDescriptionChange={(metaDescription) =>
                    setFormData((prev) => ({
                        ...prev,
                        metaDescription
                    }))
                }
                onSeriesChange={setSelectedSeries}
                onFormDataChange={(field, value) =>
                    setFormData((prev) => ({
                        ...prev,
                        [field]: value
                    }))
                }
                onDelete={handleDelete}
                onCancelSchedule={handleCancelSchedule}
                onPublishNow={handlePublishNow}
                pendingScheduleAction={pendingScheduleAction}
            />

            <PostRevisionDialog
                isOpen={isRevisionDialogOpen}
                username={username}
                postUrl={postUrl}
                expectedUpdatedDate={baseRevisionRef.current}
                returnFocusTo={revisionTriggerRef.current}
                onClose={() => setIsRevisionDialogOpen(false)}
                onRestored={handleRevisionRestored}
            />
        </PostEditorWrapper>
    );
};

export default EditPostEditor;
