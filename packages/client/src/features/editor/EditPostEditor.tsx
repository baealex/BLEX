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
import EditorLoadErrorPanel, { type EditorLoadFailureReason } from './components/EditorLoadErrorPanel';
import PostRevisionDialog from './components/PostRevisionDialog';
import PostConflictDialog from './components/PostConflictDialog';
import { useLeaveWarning } from './hooks/useLeaveWarning';
import { useSeriesRefresh } from './hooks/useSeriesRefresh';
import { useEditorError } from './hooks/useEditorError';
import { EditorRequestError, readEditorRequestError, type EditorFailure } from './utils/requestError';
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
    editorConflictSnapshot,
    clearUnknownSaveAttempts,
    saveWithConflictResolution,
    type EditorConflictSnapshot,
    type EditorSaveHistory,
    type VersionedEditorCopy
} from './utils/saveConflict';
import { cloneFormData, versionedPostCopy } from './utils/editorSaveData';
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

type EditorLoadState =
    | { status: 'loading' }
    | { status: 'ready' }
    | { status: 'failed'; reason: EditorLoadFailureReason };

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

const conflictSnapshotFromDirty = (value: DirtySnapshot): EditorConflictSnapshot =>
    editorConflictSnapshot({
        title: value.title,
        subtitle: value.subtitle,
        url: value.url,
        content: value.content,
        description: value.metaDescription,
        tags: value.tags,
        seriesUrl: value.seriesUrl,
        coverImage: value.imagePreview,
        pendingCover: value.imageFilePending ? 'pending' : '',
        imageDeleted: value.imageDeleted,
        hide: value.hide,
        advertise: value.advertise,
        allowComments: value.allowComments,
        coverLayout: value.coverLayout,
        coverImagePosition: value.coverImagePosition,
        coverImageRatio: value.coverImageRatio,
        reservedDate: value.reservedDate
    });

const dirtyFromConflictSnapshot = (snapshot: EditorConflictSnapshot, image: string | null): DirtySnapshot => ({
    title: snapshot.title,
    subtitle: snapshot.subtitle,
    url: snapshot.url,
    content: snapshot.content,
    metaDescription: snapshot.description,
    hide: snapshot.hide,
    advertise: snapshot.advertise,
    allowComments: snapshot.allowComments,
    coverLayout: snapshot.coverLayout,
    coverImagePosition: snapshot.coverImagePosition,
    coverImageRatio: snapshot.coverImageRatio,
    reservedDate: snapshot.reservedDate,
    tags: snapshot.tags,
    seriesUrl: snapshot.seriesUrl,
    imagePreview: image,
    imageDeleted: false,
    imageFilePending: false
});

const recoveryFromDirtySnapshot = (snapshot: DirtySnapshot): PostEditRecoverySnapshot => ({
    title: snapshot.title,
    subtitle: snapshot.subtitle,
    content: snapshot.content,
    metaDescription: snapshot.metaDescription,
    hide: snapshot.hide,
    advertise: snapshot.advertise,
    allowComments: snapshot.allowComments,
    coverLayout: snapshot.coverLayout,
    coverImagePosition: snapshot.coverImagePosition,
    coverImageRatio: snapshot.coverImageRatio,
    reservedDate: snapshot.reservedDate,
    tags: snapshot.tags,
    seriesUrl: snapshot.seriesUrl,
    imageDeleted: snapshot.imageDeleted,
    coverImageUrl:
        !snapshot.imageDeleted && snapshot.imagePreview?.startsWith('/resources/media/')
            ? snapshot.imagePreview
            : undefined
});

const EditPostEditor = ({ username, postUrl }: EditPostEditorProps) => {
    const { t } = useLingui();
    const readError = useEditorError();
    const { confirm } = useConfirm();
    const [loadState, setLoadState] = useState<EditorLoadState>({ status: 'loading' });
    const [seriesList, setSeriesList] = useState<Series[]>([]);
    const [contentUploadLimitMb, setContentUploadLimitMb] = useState<number | null>(null);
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
    const [conflictCopy, setConflictCopy] = useState<VersionedEditorCopy | null>(null);
    const [isConflictDialogOpen, setConflictDialogOpen] = useState(false);

    const failure =
        updateError && (!backupError || updateError.occurredAt >= backupError.occurredAt) ? updateError : backupError;

    const formRef = useRef<HTMLFormElement>(null);
    const imageReadRef = useRef(0);
    const initialDataRef = useRef<DirtySnapshot | null>(null);
    const initialRecoverySnapshotRef = useRef<PostEditRecoverySnapshot | null>(null);
    const baseRevisionRef = useRef('');
    const lastSyncedSnapshotRef = useRef<EditorConflictSnapshot | null>(null);
    const conflictRef = useRef<VersionedEditorCopy | null>(null);
    const saveHistoryRef = useRef<EditorSaveHistory>({ unknownAttempts: [] });
    const isDraftPostRef = useRef(false);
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
    const currentDirtySnapshotRef = useRef(createDirtySnapshot());
    const currentRecoverySnapshotRef = useRef(createRecoverySnapshot());
    currentDirtySnapshotRef.current = createDirtySnapshot();
    currentRecoverySnapshotRef.current = createRecoverySnapshot();

    useSeriesRefresh(isSettingsDrawerOpen, setSeriesList);

    const loadEditorData = useCallback(async () => {
        setLoadState({ status: 'loading' });
        try {
            const { data: seriesResponse } = await getSeries();
            if (seriesResponse.status !== 'DONE' || !Array.isArray(seriesResponse.body?.series)) {
                throw new EditorRequestError(seriesResponse);
            }
            setContentUploadLimitMb(seriesResponse.body.contentUploadLimitMb);
            const mappedSeries = seriesResponse.body.series.map((series) => ({
                id: String(series.id),
                name: series.title,
                url: series.url
            }));
            setSeriesList(mappedSeries);

            const { data: postResponse } = await getPostForEdit(username, postUrl);
            if (postResponse.status !== 'DONE' || !postResponse.body) throw new EditorRequestError(postResponse);

            const postData = postResponse.body;
            const reservedDate = postData.isScheduled
                ? toReservedDateValue(postData.publishedDate)
                : postData.publishedDate === null
                  ? toReservedDateValue(postData.reservedDate)
                  : '';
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
                coverImageUrl: initialImagePreview?.startsWith('/resources/media/') ? initialImagePreview : undefined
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
            lastSyncedSnapshotRef.current = conflictSnapshotFromDirty(initialDataRef.current);
            isDraftPostRef.current = postData.publishedDate === null;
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
            setLoadState({ status: 'ready' });
        } catch (error) {
            const kind = readEditorRequestError(error).kind;
            const reason: EditorLoadFailureReason = kind === 'session' || kind === 'not-found' ? kind : 'temporary';
            setLoadState({ status: 'failed', reason });
        }
    }, [username, postUrl]);

    useEffect(() => {
        void loadEditorData();
    }, [loadEditorData]);

    const hasUnsavedChanges = useCallback(() => {
        if (conflictRef.current) return true;
        if (!initialDataRef.current) return false;
        return JSON.stringify(createDirtySnapshot()) !== JSON.stringify(initialDataRef.current);
    }, [createDirtySnapshot]);

    const hasReservedDateChanged = () => {
        return formData.reservedDate !== (initialDataRef.current?.reservedDate || '');
    };

    const persistRecovery = useCallback(() => {
        const baseline = initialRecoverySnapshotRef.current;
        const baseRevision = baseRevisionRef.current;
        if (loadState.status !== 'ready' || availableRecovery || !baseline || !baseRevision) return;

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
    }, [loadState.status, availableRecovery, createRecoverySnapshot, username, postUrl, t]);

    useEffect(() => {
        const baseline = initialRecoverySnapshotRef.current;
        if (loadState.status !== 'ready' || availableRecovery || !baseline || !baseRevisionRef.current) return;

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
    }, [loadState.status, availableRecovery, createRecoverySnapshot, persistRecovery, username, postUrl]);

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
            const message = readEditorRequestError(error).message;
            throw new Error(
                message ||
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

    const submitCurrentPost = async (expectedUpdatedDate?: string, overwrite = false) => {
        if (conflictRef.current && !overwrite) {
            setConflictDialogOpen(true);
            return;
        }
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

        const attemptedDirty = createDirtySnapshot();
        const attemptedSnapshot = conflictSnapshotFromDirty(attemptedDirty);
        const sourcePayload = new FormData(form);
        sourcePayload.set('title', formData.title);
        sourcePayload.set('subtitle', formData.subtitle);
        sourcePayload.set('url', formData.url);
        sourcePayload.set('contentHtml', formData.content);
        sourcePayload.set('metaDescription', formData.metaDescription);
        sourcePayload.set('hide', formData.hide ? 'true' : 'false');
        sourcePayload.set('advertise', formData.advertise ? 'true' : 'false');
        sourcePayload.set('blockComment', formData.allowComments ? 'false' : 'true');
        sourcePayload.set('tag', tags.join(','));
        sourcePayload.set('coverLayout', formData.coverLayout);
        sourcePayload.set('coverImagePosition', formData.coverImagePosition);
        sourcePayload.set('coverImageRatio', formData.coverImageRatio);
        sourcePayload.set('series', selectedSeries.id);
        if (isScheduledPost && hasReservedDateChanged()) {
            sourcePayload.set('reservedDate', toReservedDateValue(formData.reservedDate));
        } else {
            sourcePayload.delete('reservedDate');
        }
        if (imageDeleted) {
            sourcePayload.set('imageDelete', 'true');
        } else {
            sourcePayload.delete('imageDelete');
            if (imageFile) sourcePayload.set('image', imageFile);
            else if (imagePreview?.startsWith('/resources/media/')) sourcePayload.set('coverImageUrl', imagePreview);
        }

        isSubmitLockedRef.current = true;
        setIsSubmitting(true);
        try {
            const result = await saveWithConflictResolution({
                expectedUpdatedDate: expectedUpdatedDate ?? baseRevisionRef.current,
                attempted: attemptedSnapshot,
                lastSynced: lastSyncedSnapshotRef.current ?? attemptedSnapshot,
                saveHistory: saveHistoryRef.current,
                fetchLatest: async () => {
                    const { data } = await getPostForEdit(username, postUrl);
                    if (data.status !== 'DONE') throw new EditorRequestError(data);
                    return versionedPostCopy(data.body);
                },
                send: async (expected, forceDraftRevision) => {
                    const payload = cloneFormData(sourcePayload);
                    if (expected) payload.set('expectedUpdatedDate', expected);
                    else payload.delete('expectedUpdatedDate');
                    if (forceDraftRevision && isDraftPostRef.current) payload.set('forceDraftRevision', 'true');
                    else payload.delete('forceDraftRevision');
                    const { data } = await submitPostEdit(username, postUrl, payload);
                    if (data.status !== 'DONE') throw new EditorRequestError(data);
                    return data.body;
                },
                onVersion: (copy) => {
                    baseRevisionRef.current = copy.updatedDate;
                },
                onSaved: (copy, snapshot) => {
                    const savedImage = 'image' in copy ? (copy.image ?? null) : imagePreview;
                    const savedDirty = dirtyFromConflictSnapshot(
                        'snapshot' in copy ? copy.snapshot : snapshot,
                        savedImage
                    );
                    const syncedSnapshot = 'snapshot' in copy ? copy.snapshot : conflictSnapshotFromDirty(savedDirty);
                    baseRevisionRef.current = copy.updatedDate;
                    lastSyncedSnapshotRef.current = syncedSnapshot;
                    initialDataRef.current = savedDirty;
                    initialRecoverySnapshotRef.current = recoveryFromDirtySnapshot(savedDirty);
                    const savedAt = new Date(copy.updatedDate);
                    if (Number.isFinite(savedAt.getTime())) setLastSaved(savedAt);
                    setUpdateError(null);
                    conflictRef.current = null;
                    setConflictCopy(null);
                    setConflictDialogOpen(false);
                    const current = currentDirtySnapshotRef.current;
                    if (JSON.stringify(current) === JSON.stringify(attemptedDirty)) {
                        clearPostEditRecovery({ username, postUrl });
                        setBrowserBackup(null);
                        setBackupError(null);
                        isIntentionalSubmitRef.current = true;
                        window.location.assign(`/@${encodeURIComponent(username)}/${encodeURIComponent(postUrl)}`);
                    } else {
                        const currentRecovery = currentRecoverySnapshotRef.current;
                        const baseline = initialRecoverySnapshotRef.current;
                        if (baseline && !postEditRecoverySnapshotsMatch(currentRecovery, baseline)) {
                            const saved = writePostEditRecovery({
                                username,
                                postUrl,
                                baseRevision: baseRevisionRef.current,
                                snapshot: currentRecovery
                            });
                            if (saved) setBrowserBackup({ savedAt: new Date(), snapshot: currentRecovery });
                        }
                    }
                },
                onConflict: (copy) => {
                    baseRevisionRef.current = copy.updatedDate;
                    conflictRef.current = copy;
                    setConflictCopy(copy);
                    setConflictDialogOpen(true);
                    setUpdateError(null);
                },
                overwrite
            });
            if (result === 'conflict') setUpdateError(null);
        } catch (error) {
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
        } finally {
            isSubmitLockedRef.current = false;
            setIsSubmitting(false);
        }
    };

    const handleSubmit = async () => {
        await submitCurrentPost();
    };

    const handleOverwriteConflict = async () => {
        const saved = conflictRef.current;
        if (!saved) return;
        setUpdateError(null);
        await submitCurrentPost(saved.updatedDate, true);
    };

    const handleLoadConflictCopy = () => {
        const saved = conflictRef.current;
        if (!saved) return;
        clearUnknownSaveAttempts(saveHistoryRef.current);
        const snapshot = saved.snapshot;
        const nextFormData = {
            title: snapshot.title,
            subtitle: snapshot.subtitle,
            url: snapshot.url,
            content: snapshot.content,
            metaDescription: snapshot.description,
            hide: snapshot.hide,
            advertise: snapshot.advertise,
            allowComments: snapshot.allowComments,
            coverLayout: snapshot.coverLayout,
            coverImagePosition: snapshot.coverImagePosition,
            coverImageRatio: snapshot.coverImageRatio,
            reservedDate: toReservedDateValue(snapshot.reservedDate)
        };
        const nextSeries = seriesList.find((series) => series.url === snapshot.seriesUrl) ?? {
            id: '',
            name: '',
            url: snapshot.seriesUrl
        };
        const nextDirtySnapshot = dirtyFromConflictSnapshot(snapshot, saved.image ?? snapshot.coverImage);
        const nextRecoverySnapshot = recoveryFromDirtySnapshot(nextDirtySnapshot);
        setFormData(nextFormData);
        setTags(snapshot.tags);
        setSelectedSeries(nextSeries);
        setImageFile(null);
        imageReadRef.current += 1;
        setImagePreview(saved.image ?? snapshot.coverImage);
        setImageDeleted(false);
        initialImagePreviewRef.current = saved.image ?? snapshot.coverImage;
        initialSeriesRef.current = nextSeries;
        isDraftPostRef.current = saved.publishedDate === null;
        setIsScheduledPost(Boolean(saved.publishedDate && Date.parse(saved.publishedDate) > Date.now()));
        initialDataRef.current = nextDirtySnapshot;
        initialRecoverySnapshotRef.current = nextRecoverySnapshot;
        lastSyncedSnapshotRef.current = snapshot;
        baseRevisionRef.current = saved.updatedDate;
        setLastSaved(new Date(saved.updatedDate));
        clearPostEditRecovery({ username, postUrl });
        setAvailableRecovery(null);
        setBrowserBackup(null);
        setBackupError(null);
        setUpdateError(null);
        conflictRef.current = null;
        setConflictCopy(null);
        setConflictDialogOpen(false);
        setRecoveryEditorRevision((revision) => revision + 1);
    };

    const handleDelete = async () => {
        const confirmed = await confirm({
            title: t({
                id: 'editor.trash.title',
                message: 'Move to trash'
            }),
            message: t({
                id: 'editor.confirm.move_to_trash',
                message: 'Move this post to the trash? You can restore it from the Trash tab in your post settings.'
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
        if (conflictRef.current) {
            setConflictDialogOpen(true);
            return false;
        }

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

    if (loadState.status === 'loading') {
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

    if (loadState.status === 'failed') {
        return (
            <PostEditorWrapper title={<Trans id="editor.heading.edit_post">Edit post</Trans>}>
                <EditorLoadErrorPanel editor="post" reason={loadState.reason} onRetry={() => void loadEditorData()} />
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
                contentUploadLimitMb={contentUploadLimitMb}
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
                isConflict={Boolean(conflictCopy)}
                onOpenConflict={() => setConflictDialogOpen(true)}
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

            <PostConflictDialog
                isOpen={isConflictDialogOpen}
                current={conflictSnapshotFromDirty(currentDirtySnapshotRef.current)}
                saved={conflictCopy}
                isSaving={isSubmitting}
                onClose={() => setConflictDialogOpen(false)}
                onOverwrite={handleOverwriteConflict}
                onLoadSaved={handleLoadConflictCopy}
            />
        </PostEditorWrapper>
    );
};

export default EditPostEditor;
