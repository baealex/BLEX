import type React from 'react';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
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
import { useEditRecovery } from './hooks/useEditRecovery';
import { useImageUpload } from './hooks/useImageUpload';
import { useScheduleActions } from './hooks/useScheduleActions';
import { useSeriesRefresh } from './hooks/useSeriesRefresh';
import { useEditorError } from './hooks/useEditorError';
import { EditorRequestError, readEditorRequestError, type EditorFailure } from './utils/requestError';
import { getSeries } from '~/lib/api/settings';
import { deletePost, getPostForEdit, submitPostEdit } from '~/lib/api/posts';
import { api } from '~/components/shared';
import { logger } from '~/utils/logger';
import type { Series } from './types';
import { isFutureScheduleDate, parseScheduleDate, toReservedDateValue } from './utils/scheduleDate';
import {
    clearUnknownSaveAttempts,
    saveWithConflictResolution,
    type EditorSaveHistory,
    type VersionedEditorCopy
} from './utils/saveConflict';
import { cloneFormData, versionedPostCopy } from './utils/editorSaveData';
import { fromConflictSnapshot, toConflictSnapshot, type EditSnapshot, type SavedPost } from './utils/editSnapshot';
import { DEFAULT_POST_FIELDS, pickPostFields, type PostFields } from './utils/postFields';
import { buildPublishPayload } from './utils/publishSubmission';
import { resolveRecoveredSeries } from './utils/postEditRecovery';

interface EditPostEditorProps {
    username: string;
    postUrl: string;
}

type EditorLoadState =
    | { status: 'loading' }
    | { status: 'ready' }
    | { status: 'failed'; reason: EditorLoadFailureReason };

const NO_SERIES: Series = { id: '', name: '', url: '' };

const EditPostEditor = ({ username, postUrl }: EditPostEditorProps) => {
    const { t } = useLingui();
    const readError = useEditorError();
    const { confirm } = useConfirm();
    const [loadState, setLoadState] = useState<EditorLoadState>({ status: 'loading' });
    const [seriesList, setSeriesList] = useState<Series[]>([]);
    const [contentUploadLimitMb, setContentUploadLimitMb] = useState<number | null>(null);
    const [isSettingsDrawerOpen, setIsSettingsDrawerOpen] = useState(false);
    const [isRevisionDialogOpen, setIsRevisionDialogOpen] = useState(false);
    const [isConflictDialogOpen, setConflictDialogOpen] = useState(false);

    const [formData, setFormData] = useState(DEFAULT_POST_FIELDS);
    const [tags, setTags] = useState<string[]>([]);
    const [selectedSeries, setSelectedSeries] = useState(NO_SERIES);
    const { imagePreview, imageFile, imageDeleted, handleImageUpload, handleRemoveImage, setImagePreviewUrl } =
        useImageUpload();
    const [contentRevision, setContentRevision] = useState(0);

    const [isScheduledPost, setIsScheduledPost] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isEditorMediaUploading, setIsEditorMediaUploading] = useState(false);
    const [lastSaved, setLastSaved] = useState<Date | null>(null);
    const [updateError, setUpdateError] = useState<EditorFailure | null>(null);
    const [conflictCopy, setConflictCopy] = useState<VersionedEditorCopy | null>(null);

    const formRef = useRef<HTMLFormElement>(null);
    const revisionTriggerRef = useRef<HTMLButtonElement | null>(null);
    const savedRef = useRef<SavedPost | null>(null);
    const saveHistoryRef = useRef<EditorSaveHistory>({ unknownAttempts: [] });
    const isSubmitLockedRef = useRef(false);
    const isLeavingRef = useRef(false);

    const edited = useMemo<EditSnapshot>(
        () => ({
            ...formData,
            tags,
            seriesUrl: selectedSeries.url,
            imagePreview,
            imageDeleted,
            imageFilePending: Boolean(imageFile)
        }),
        [formData, tags, selectedSeries.url, imagePreview, imageDeleted, imageFile]
    );
    const editedRef = useRef(edited);
    editedRef.current = edited;

    const hasUnsavedChanges = () =>
        conflictCopy !== null ||
        (savedRef.current !== null && JSON.stringify(edited) !== JSON.stringify(savedRef.current.snapshot));

    const recovery = useEditRecovery({
        username,
        postUrl,
        isReady: loadState.status === 'ready',
        edited,
        savedRef,
        isLeavingRef,
        hasUnsavedChanges
    });
    const checkRecovery = recovery.check;
    const recoveryFirstMessage = t({
        id: 'editor.recovery.resolve_first',
        message: 'Recover or delete the edit backup first.'
    });
    const failure =
        updateError && (!recovery.error || updateError.occurredAt >= recovery.error.occurredAt)
            ? updateError
            : recovery.error;

    useSeriesRefresh(isSettingsDrawerOpen, setSeriesList);

    const updateFields = (fields: Partial<PostFields>) => setFormData((prev) => ({ ...prev, ...fields }));

    const showSavedPost = useCallback(
        (copy: VersionedEditorCopy, savedTags: string[], series: Series) => {
            const image = copy.image ?? copy.snapshot.coverImage;
            const snapshot = { ...fromConflictSnapshot(copy.snapshot, image), tags: savedTags };
            savedRef.current = {
                updatedDate: copy.updatedDate,
                isDraft: copy.publishedDate === null,
                series,
                snapshot,
                synced: copy.snapshot
            };
            setFormData(pickPostFields(snapshot));
            setTags(savedTags);
            setSelectedSeries(series);
            setImagePreviewUrl(image);
            setLastSaved(new Date(copy.updatedDate));
        },
        [setImagePreviewUrl]
    );

    const loadEditorData = useCallback(async () => {
        savedRef.current = null;
        setLoadState({ status: 'loading' });
        try {
            const { data: seriesResponse } = await getSeries();
            if (seriesResponse.status !== 'DONE' || !Array.isArray(seriesResponse.body?.series)) {
                throw new EditorRequestError(seriesResponse);
            }
            setContentUploadLimitMb(seriesResponse.body.contentUploadLimitMb);
            setSeriesList(
                seriesResponse.body.series.map((series) => ({
                    id: String(series.id),
                    name: series.title,
                    url: series.url
                }))
            );

            const { data: postResponse } = await getPostForEdit(username, postUrl);
            if (postResponse.status !== 'DONE' || !postResponse.body) throw new EditorRequestError(postResponse);

            const post = postResponse.body;
            showSavedPost(versionedPostCopy(post), post.tags, post.series ?? NO_SERIES);
            setIsScheduledPost(post.isScheduled);
            checkRecovery();
            setLoadState({ status: 'ready' });
        } catch (error) {
            const kind = readEditorRequestError(error).kind;
            const reason: EditorLoadFailureReason = kind === 'session' || kind === 'not-found' ? kind : 'temporary';
            setLoadState({ status: 'failed', reason });
        }
    }, [username, postUrl, showSavedPost, checkRecovery]);

    useEffect(() => {
        void loadEditorData();
    }, [loadEditorData]);

    const leaveTo = (path: string) => {
        recovery.clear();
        isLeavingRef.current = true;
        window.location.assign(path);
    };

    const handleRecoverEdit = () => {
        const saved = savedRef.current;
        if (!recovery.available || !saved) return;

        const { snapshot } = recovery.available;
        setFormData((prev) => ({
            ...pickPostFields({ ...snapshot, url: prev.url }),
            reservedDate: toReservedDateValue(snapshot.reservedDate)
        }));
        setTags([...snapshot.tags]);
        setSelectedSeries(resolveRecoveredSeries(snapshot.seriesUrl, seriesList, saved.series, NO_SERIES));
        if (snapshot.imageDeleted) handleRemoveImage();
        else setImagePreviewUrl(snapshot.coverImageUrl ?? saved.snapshot.imagePreview);
        recovery.dismiss();
        setContentRevision((revision) => revision + 1);
        toast.success(
            snapshot.coverFilePending
                ? t({
                      id: 'editor.recovery.success_cover_pending',
                      message: 'Backup recovered. Choose the new cover again.'
                  })
                : t({
                      id: 'editor.recovery.success',
                      message: 'Backup recovered. Select Update to save these changes.'
                  })
        );
    };

    const handleDiscardRecovery = async () => {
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

        recovery.clear();
        toast.info(
            t({
                id: 'editor.recovery.deleted',
                message: 'Edit backup deleted.'
            })
        );
    };

    const handleEditorImageUpload = async (file: File) => {
        const failed = t({
            id: 'editor.media.error.upload',
            message: 'File upload failed.'
        });
        const { data } = await api.uploadImage(file).catch((error) => {
            logger.error('Image upload failed', error);
            throw new Error(readEditorRequestError(error).message || failed);
        });
        if (data.status !== 'DONE') throw new Error(data.errorMessage || failed);
        return data.body.url;
    };

    const rejectUpdate = (message: string) => {
        setUpdateError({ operation: 'update', message, occurredAt: Date.now() });
        toast.error(message);
    };

    const hasReservedDateChanged = () =>
        isScheduledPost && formData.reservedDate !== savedRef.current?.snapshot.reservedDate;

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
        if (!hasReservedDateChanged()) return true;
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
        return true;
    };

    const submitCurrentPost = async (overwrittenCopy?: VersionedEditorCopy) => {
        if (conflictCopy && !overwrittenCopy) {
            setConflictDialogOpen(true);
            return;
        }
        if (recovery.available) {
            toast.warning(recoveryFirstMessage);
            return;
        }
        const form = formRef.current;
        const saved = savedRef.current;
        if (!form || !saved || !hasUnsavedChanges() || isSubmitLockedRef.current || !validateForm()) return;
        if (isEditorMediaUploading) {
            toast.warning(
                t({
                    id: 'editor.media.wait_before_update',
                    message: 'Wait for the upload to finish before updating.'
                })
            );
            return;
        }

        const sourcePayload = buildPublishPayload(new FormData(form), {
            ...formData,
            tags,
            seriesId: selectedSeries.id,
            imageDeleted,
            imageFile,
            coverImageUrl: imagePreview?.startsWith('/resources/media/') ? imagePreview : undefined
        });
        if (hasReservedDateChanged()) {
            sourcePayload.set('reservedDate', toReservedDateValue(formData.reservedDate));
        } else {
            sourcePayload.delete('reservedDate');
        }

        isSubmitLockedRef.current = true;
        setIsSubmitting(true);
        try {
            await saveWithConflictResolution({
                expectedUpdatedDate: overwrittenCopy?.updatedDate ?? saved.updatedDate,
                attempted: toConflictSnapshot(edited),
                lastSynced: saved.synced,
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
                    if (forceDraftRevision && saved.isDraft) payload.set('forceDraftRevision', 'true');
                    else payload.delete('forceDraftRevision');
                    const { data } = await submitPostEdit(username, postUrl, payload);
                    if (data.status !== 'DONE') throw new EditorRequestError(data);
                    return data.body;
                },
                onVersion: (copy) => {
                    savedRef.current = { ...saved, updatedDate: copy.updatedDate };
                },
                onSaved: (copy, attempted) => {
                    const snapshot = fromConflictSnapshot(
                        'snapshot' in copy ? copy.snapshot : attempted,
                        copy.image ?? null
                    );
                    savedRef.current = {
                        ...saved,
                        updatedDate: copy.updatedDate,
                        snapshot,
                        synced: 'snapshot' in copy ? copy.snapshot : toConflictSnapshot(snapshot)
                    };
                    setLastSaved(new Date(copy.updatedDate));
                    setUpdateError(null);
                    setConflictCopy(null);
                    setConflictDialogOpen(false);
                    if (JSON.stringify(editedRef.current) === JSON.stringify(edited)) {
                        leaveTo(`/@${encodeURIComponent(username)}/${encodeURIComponent(postUrl)}`);
                    } else {
                        recovery.backUp();
                    }
                },
                onConflict: (copy) => {
                    setConflictCopy(copy);
                    setConflictDialogOpen(true);
                    setUpdateError(null);
                },
                overwrite: Boolean(overwrittenCopy)
            });
        } catch (error) {
            isLeavingRef.current = false;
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

    const handleOverwriteConflict = async () => {
        if (!conflictCopy) return;
        setUpdateError(null);
        await submitCurrentPost(conflictCopy);
    };

    const handleLoadConflictCopy = () => {
        if (!conflictCopy) return;
        const { snapshot, publishedDate } = conflictCopy;
        clearUnknownSaveAttempts(saveHistoryRef.current);
        showSavedPost(
            conflictCopy,
            snapshot.tags,
            seriesList.find((series) => series.url === snapshot.seriesUrl) ?? { ...NO_SERIES, url: snapshot.seriesUrl }
        );
        setIsScheduledPost(isFutureScheduleDate(publishedDate ?? ''));
        recovery.clear();
        setUpdateError(null);
        setConflictCopy(null);
        setConflictDialogOpen(false);
        setContentRevision((revision) => revision + 1);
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

        const failed = t({
            id: 'editor.error.move_to_trash',
            message: 'Could not move the post to the trash.'
        });
        setIsSubmitting(true);
        try {
            const { data } = await deletePost(username, postUrl);
            if (data.status !== 'ERROR') {
                leaveTo(`/@${encodeURIComponent(username)}`);
                return;
            }
            toast.error(data.errorMessage || failed);
        } catch {
            toast.error(failed);
        }
        setIsSubmitting(false);
    };

    const warnIfUnfinished = (unsavedMessage: string, uploadingMessage: string) => {
        const message =
            (recovery.available && recoveryFirstMessage) ||
            (hasUnsavedChanges() && unsavedMessage) ||
            (isEditorMediaUploading && uploadingMessage);
        if (message) toast.warning(message);
        return Boolean(message);
    };

    const handleOpenRevisionHistory = (event: React.MouseEvent<HTMLButtonElement>) => {
        const isUnfinished = warnIfUnfinished(
            t({
                id: 'editor.revisions.save_changes_first',
                message: 'Update your changes before opening revision history.'
            }),
            t({
                id: 'editor.media.wait_before_revisions',
                message: 'Wait for the upload to finish before opening revision history.'
            })
        );
        if (isUnfinished) return;

        revisionTriggerRef.current = event.currentTarget;
        setIsSettingsDrawerOpen(false);
        setIsRevisionDialogOpen(true);
    };

    const handleRevisionRestored = () => {
        recovery.clear();
        isLeavingRef.current = true;
        window.location.reload();
    };

    const scheduleActions = useScheduleActions({
        username,
        postUrl,
        isPrivate: formData.hide,
        canStart: () => {
            if (conflictCopy) {
                setConflictDialogOpen(true);
                return false;
            }
            return !warnIfUnfinished(
                t({
                    id: 'editor.schedule.save_changes_first',
                    message: 'Update your changes before changing the schedule.'
                }),
                t({
                    id: 'editor.media.wait_before_schedule_change',
                    message: 'Wait for the upload to finish before changing the schedule.'
                })
            );
        },
        setIsSubmitting,
        leaveTo
    });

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
            {recovery.available && (
                <EditRecoveryNotice
                    recovery={recovery.available}
                    onRecover={handleRecoverEdit}
                    onDiscard={handleDiscardRecovery}
                />
            )}

            <PostForm
                key={contentRevision}
                beforeContent={<ScheduleStatusNotice value={isScheduledPost ? formData.reservedDate : ''} />}
                formRef={formRef}
                formData={formData}
                tags={tags}
                imagePreview={imagePreview}
                contentUploadLimitMb={contentUploadLimitMb}
                selectedSeries={selectedSeries}
                onTitleChange={(title) => updateFields({ title })}
                onSubtitleChange={(subtitle) => updateFields({ subtitle })}
                onContentChange={(content) => updateFields({ content })}
                onTagsChange={setTags}
                onImageUpload={handleImageUpload}
                onImageReuse={setImagePreviewUrl}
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
                isSubmitDisabled={Boolean(recovery.available) || !hasUnsavedChanges()}
                lastSaved={lastSaved}
                lastBackedUp={recovery.backedUpAt}
                hasPendingCover={Boolean(imageFile)}
                hasPendingChanges={hasUnsavedChanges()}
                hasPendingBackup={!recovery.isBackedUp}
                hasRecovery={Boolean(recovery.available)}
                failure={failure}
                isConflict={Boolean(conflictCopy)}
                onOpenConflict={() => setConflictDialogOpen(true)}
                onRetryFailure={failure?.operation === 'backup' ? recovery.backUp : () => submitCurrentPost()}
                onManualSave={recovery.backUp}
                onSubmit={() => submitCurrentPost()}
                onOpenHistory={handleOpenRevisionHistory}
                onOpenSettings={() => setIsSettingsDrawerOpen(true)}
            />

            <SettingsDrawer
                isOpen={isSettingsDrawerOpen}
                onClose={() => setIsSettingsDrawerOpen(false)}
                isEdit={true}
                isScheduled={isScheduledPost}
                selectedSeries={selectedSeries}
                seriesList={seriesList}
                formData={formData}
                imagePreview={imagePreview}
                onUrlChange={() => {}}
                onMetaDescriptionChange={(metaDescription) => updateFields({ metaDescription })}
                onSeriesChange={setSelectedSeries}
                onFormDataChange={(field, value) => updateFields({ [field]: value })}
                onDelete={handleDelete}
                onCancelSchedule={scheduleActions.cancelSchedule}
                onPublishNow={scheduleActions.publishNow}
                pendingScheduleAction={scheduleActions.pendingAction}
            />

            <PostRevisionDialog
                isOpen={isRevisionDialogOpen}
                username={username}
                postUrl={postUrl}
                expectedUpdatedDate={savedRef.current?.updatedDate ?? ''}
                returnFocusTo={revisionTriggerRef.current}
                onClose={() => setIsRevisionDialogOpen(false)}
                onRestored={handleRevisionRestored}
            />

            <PostConflictDialog
                isOpen={isConflictDialogOpen}
                current={toConflictSnapshot(edited)}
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
