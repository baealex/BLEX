import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { MouseEvent } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { toast } from '~/utils/toast';
import { useConfirm } from '~/hooks/useConfirm';
import PostEditorWrapper from './PostEditorWrapper';
import PostActions from './components/PostActions';
import PostForm from './components/PostForm';
import DraftsPanel from './components/DraftsPanel';
import SettingsDrawer from './components/SettingsDrawer';
import PostPreviewDialog from './components/PostPreviewDialog';
import PostConflictDialog from './components/PostConflictDialog';
import PublishChecklist from './components/PublishChecklist';
import ScheduleStatusNotice from './components/ScheduleStatusNotice';
import EditorLoadErrorPanel, { type EditorLoadFailureReason } from './components/EditorLoadErrorPanel';
import { useAutoSave } from './hooks/useAutoSave';
import { useImageUpload } from './hooks/useImageUpload';
import { useFormSubmit } from './hooks/useFormSubmit';
import { useLeaveWarning } from './hooks/useLeaveWarning';
import { useSeriesRefresh } from './hooks/useSeriesRefresh';
import { Info } from '~/ui/icons';
import { startFirstPublishTour as startFirstPublishTourDriver } from './utils/firstPublishTour';
import { getPublishChecklist } from './utils/publishChecklist';
import { toReservedDateValue } from './utils/scheduleDate';
import { getSeries } from '~/lib/api/settings';
import { getDraft, getPostForEdit, publishPost } from '~/lib/api/posts';
import { normalizeLocale } from '~/i18n/locale';
import { api } from '~/components/shared';
import type { Series } from './types';
import { EditorRequestError, readEditorRequestError, type EditorFailure } from './utils/requestError';
import {
    editorConflictSnapshot,
    resolveObservedEditorConflict,
    type EditorConflictSnapshot,
    type EditorSaveHistory
} from './utils/saveConflict';
import { cloneFormData, versionedPostCopy } from './utils/editorSaveData';

interface NewPostEditorProps {
    username: string;
    draftUrl?: string;
    showFirstPublishGuide?: boolean;
}

const normalizeUrlInput = (value: string) => {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9가-힣\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .substring(0, 50);
};

const normalizeUrlForSubmit = (value: string) => {
    return normalizeUrlInput(value).replace(/^-+|-+$/g, '');
};

const generateUrlFromTitle = (title: string) => {
    return normalizeUrlForSubmit(title);
};

const EMPTY_FORM_DATA = {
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
};

type PostFormData = typeof EMPTY_FORM_DATA;

type EditorLoadState =
    | { status: 'loading' }
    | { status: 'ready' }
    | { status: 'failed'; reason: EditorLoadFailureReason };

type DirtySnapshot = PostFormData & {
    tags: string[];
    seriesUrl: string;
    imagePreview: string;
    imageFilePending: boolean;
    imageDeleted: boolean;
};

interface DirtySnapshotSource {
    formData: PostFormData;
    tags: string[];
    seriesUrl: string;
    imagePreview: string | null;
    imageFilePending?: boolean;
    imageDeleted?: boolean;
}

const toDirtySnapshot = ({
    formData,
    tags,
    seriesUrl,
    imagePreview,
    imageFilePending = false,
    imageDeleted = false
}: DirtySnapshotSource): DirtySnapshot => ({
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
    seriesUrl,
    imagePreview: imagePreview || '',
    imageFilePending,
    imageDeleted
});

const EMPTY_POST_SNAPSHOT = toDirtySnapshot({ formData: EMPTY_FORM_DATA, tags: [], seriesUrl: '', imagePreview: null });

const NewPostEditor = ({ username, draftUrl, showFirstPublishGuide = false }: NewPostEditorProps) => {
    const { i18n, t } = useLingui();
    const { confirm } = useConfirm();
    const [loadState, setLoadState] = useState<EditorLoadState>(draftUrl ? { status: 'loading' } : { status: 'ready' });
    const [initialSavedAt, setInitialSavedAt] = useState<string | null>(null);
    const [seriesList, setSeriesList] = useState<Series[]>([]);
    const [contentUploadLimitMb, setContentUploadLimitMb] = useState<number | null>(null);
    const [isDraftsPanelOpen, setIsDraftsPanelOpen] = useState(false);
    const [isSettingsDrawerOpen, setIsSettingsDrawerOpen] = useState(false);
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const [isPreparingPreview, setIsPreparingPreview] = useState(false);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [isUrlAutoSync, setIsUrlAutoSync] = useState(true);
    const [currentDraftUrl, setCurrentDraftUrl] = useState(draftUrl);
    const [showPublishChecklist, setShowPublishChecklist] = useState(false);
    const [isEditorMediaUploading, setIsEditorMediaUploading] = useState(false);
    const [conflictOperation, setConflictOperation] = useState<'draft' | 'publish'>('draft');
    const [conflictLookupError, setConflictLookupError] = useState<EditorFailure | null>(null);
    const previewTriggerRef = useRef<HTMLButtonElement | null>(null);
    const allowConflictPublishRef = useRef(false);
    const saveHistoryRef = useRef<EditorSaveHistory>({ unknownAttempts: [] });

    const [formData, setFormData] = useState(EMPTY_FORM_DATA);

    const [tags, setTags] = useState<string[]>([]);
    const [hasEditedSeries, setHasEditedSeries] = useState(false);
    const [selectedSeries, setSelectedSeries] = useState<Series>({
        id: '',
        name: '',
        url: ''
    });

    const initialDataRef = useRef<DirtySnapshot>(EMPTY_POST_SNAPSHOT);
    const isIntentionalSubmitRef = useRef(false);
    const firstPublishGuideButtonRef = useRef<HTMLButtonElement>(null);

    const {
        imagePreview,
        imageFile,
        imageDeleted,
        handleImageUpload,
        handleRemoveImage,
        setImagePreviewUrl,
        markImageSaved
    } = useImageUpload();

    const buildDirtySnapshot = useCallback(
        () =>
            toDirtySnapshot({
                formData,
                tags,
                seriesUrl: selectedSeries.url || '',
                imagePreview,
                imageFilePending: Boolean(imageFile),
                imageDeleted
            }),
        [formData, tags, selectedSeries.url, imagePreview, imageFile, imageDeleted]
    );

    const handleEditorImageUpload = async (file: File) => {
        const { data } = await api.uploadImage(file).catch((error) => {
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

    const handleAutoSaveSuccess = (url: string | undefined, fullySaved: boolean, saved?: { image?: string | null }) => {
        if (url) {
            if (url !== currentDraftUrl) {
                setCurrentDraftUrl(url);
            }

            if (/^\/write\/?$/.test(window.location.pathname)) {
                const newUrl = new URL(window.location.href);
                newUrl.searchParams.set('draft', url);
                window.history.replaceState(window.history.state, '', newUrl.toString());
            }
        }

        if (!fullySaved) return;
        setImagePreviewUrl(saved?.image ?? null);
        initialDataRef.current = {
            ...buildDirtySnapshot(),
            imagePreview: saved?.image ?? '',
            imageFilePending: false,
            imageDeleted: false
        };
        markImageSaved();
    };

    const sanitizedUrlForSubmit = normalizeUrlForSubmit(formData.url);

    const autoSaveData = {
        title: formData.title,
        content: formData.content,
        tags: tags.join(','),
        subtitle: formData.subtitle,
        description: formData.metaDescription,
        seriesUrl: selectedSeries.url || (hasEditedSeries ? '' : undefined),
        customUrl: sanitizedUrlForSubmit || undefined,
        coverLayout: formData.coverLayout,
        coverImagePosition: formData.coverImagePosition,
        coverImageRatio: formData.coverImageRatio,
        hide: formData.hide,
        advertise: formData.advertise,
        blockComment: !formData.allowComments,
        reservedDate: formData.reservedDate,
        imageFile,
        imageDeleted,
        coverImageUrl: !imageDeleted && imagePreview?.startsWith('/resources/media/') ? imagePreview : undefined
    };

    const autoSaveOptions = {
        enabled: loadState.status === 'ready' && !isEditorMediaUploading,
        username,
        draftUrl: currentDraftUrl,
        onSuccess: handleAutoSaveSuccess,
        initialSavedAt,
        saveHistory: saveHistoryRef.current
    };

    const {
        lastSaved,
        isSaving,
        saveError,
        hasPendingChanges,
        autoSaveCountdown,
        manualSave,
        pauseAutoSave,
        resumeAutoSave,
        conflictCopy,
        isConflictDialogOpen,
        isConflict,
        openConflictDialog,
        closeConflictDialog,
        overwriteConflict,
        acceptConflictCopy,
        getExpectedUpdatedDate,
        getLastSyncedSnapshot,
        isConflictPaused,
        presentConflict,
        observeVersion,
        publishSaved
    } = useAutoSave(autoSaveData, autoSaveOptions);

    const makePublishSnapshot = (
        fields: {
            title: string;
            subtitle: string;
            url: string;
            content: string;
            metaDescription: string;
            hide: boolean;
            advertise: boolean;
            allowComments: boolean;
            tags: string[];
            coverLayout: string;
            coverImagePosition: string;
            coverImageRatio: string;
            imageFile?: File | null;
            imageDeleted?: boolean;
            coverImageUrl?: string;
            reservedDate?: string;
        },
        draftUrl?: string
    ): EditorConflictSnapshot =>
        editorConflictSnapshot({
            title: fields.title || 'Untitled',
            subtitle: fields.subtitle,
            url: fields.url || draftUrl || '',
            content: fields.content,
            description: fields.metaDescription,
            tags: fields.tags,
            seriesUrl: selectedSeries.url,
            coverImage: fields.coverImageUrl ?? null,
            pendingCover: fields.imageFile
                ? `${fields.imageFile.name}:${fields.imageFile.size}:${fields.imageFile.lastModified}`
                : '',
            imageDeleted: fields.imageDeleted,
            hide: fields.hide,
            advertise: fields.advertise,
            allowComments: fields.allowComments,
            coverLayout: fields.coverLayout,
            coverImagePosition: fields.coverImagePosition,
            coverImageRatio: fields.coverImageRatio,
            reservedDate: fields.reservedDate ?? ''
        });

    const handlePublishConflict = async ({
        fields,
        draftUrl,
        payload
    }: {
        error: unknown;
        fields: {
            title: string;
            subtitle: string;
            url: string;
            content: string;
            metaDescription: string;
            hide: boolean;
            advertise: boolean;
            allowComments: boolean;
            tags: string[];
            coverLayout: string;
            coverImagePosition: string;
            coverImageRatio: string;
            imageFile?: File | null;
            imageDeleted?: boolean;
            coverImageUrl?: string;
            reservedDate?: string;
            forceDraftRevision?: boolean;
        };
        draftUrl?: string;
        payload: FormData;
    }) => {
        const attempted = makePublishSnapshot(fields, draftUrl);
        await resolveObservedEditorConflict({
            attempted,
            lastSynced: getLastSyncedSnapshot(),
            saveHistory: saveHistoryRef.current,
            overwrite: fields.forceDraftRevision,
            fetchLatest: async () => {
                const { data: response } = await getPostForEdit(username, fields.url || draftUrl || '');
                if (response.status !== 'DONE') throw new EditorRequestError(response);
                return versionedPostCopy(response.body);
            },
            send: async (expectedUpdatedDate, forceDraftRevision) => {
                const nextPayload = cloneFormData(payload);
                if (expectedUpdatedDate) nextPayload.set('expectedUpdatedDate', expectedUpdatedDate);
                else nextPayload.delete('expectedUpdatedDate');
                if (forceDraftRevision) nextPayload.set('forceDraftRevision', 'true');
                else nextPayload.delete('forceDraftRevision');
                const { data: response } = await publishPost(nextPayload);
                if (response.status !== 'DONE') throw new EditorRequestError(response);
                return { ...response.body, image: response.body.image };
            },
            onVersion: observeVersion,
            onSaved: (copy, snapshot) => {
                publishSaved(copy.updatedDate, 'snapshot' in copy ? copy.snapshot : snapshot, copy.image);
                isIntentionalSubmitRef.current = true;
                const publishedUrl = 'url' in copy ? copy.url : fields.url;
                window.location.assign(`/@${encodeURIComponent(username)}/${encodeURIComponent(publishedUrl)}`);
            },
            onConflict: (copy) => {
                setConflictOperation('publish');
                setConflictLookupError(null);
                presentConflict(copy);
            }
        });
        return true;
    };

    const { formRef, isSubmitting, submitForm, submitError } = useFormSubmit({
        settleDraft: pauseAutoSave,
        getExpectedUpdatedDate,
        canContinue: () => !isConflictPaused() || allowConflictPublishRef.current,
        onConflict: handlePublishConflict,
        saveHistory: saveHistoryRef.current,
        getConflictSnapshot: (fields, url) => makePublishSnapshot(fields, url),
        onConflictFailure: (message) =>
            setConflictLookupError({ operation: 'publish', occurredAt: Date.now(), message }),
        onPublished: (postUrl, updatedDate, image) => {
            if (updatedDate) {
                publishSaved(
                    updatedDate,
                    editorConflictSnapshot({
                        title: formData.title || 'Untitled',
                        subtitle: formData.subtitle,
                        url: sanitizedUrlForSubmit || currentDraftUrl || postUrl,
                        content: formData.content,
                        description: formData.metaDescription,
                        tags,
                        seriesUrl: selectedSeries.url,
                        coverImage: image ?? (!imageDeleted ? autoSaveData.coverImageUrl : null),
                        pendingCover: '',
                        imageDeleted,
                        hide: formData.hide,
                        advertise: formData.advertise,
                        allowComments: formData.allowComments,
                        coverLayout: formData.coverLayout,
                        coverImagePosition: formData.coverImagePosition,
                        coverImageRatio: formData.coverImageRatio,
                        reservedDate: formData.reservedDate
                    }),
                    image
                );
            }
            isIntentionalSubmitRef.current = true;
            window.location.assign(`/@${encodeURIComponent(username)}/${encodeURIComponent(postUrl)}`);
        },
        onRejected: resumeAutoSave
    });

    const failure =
        [submitError, saveError, conflictLookupError]
            .filter((item): item is EditorFailure => Boolean(item))
            .sort((left, right) => right.occurredAt - left.occurredAt)[0] ?? null;

    const publishChecklist = useMemo(
        () =>
            getPublishChecklist(
                {
                    title: formData.title,
                    content: formData.content,
                    description: formData.metaDescription,
                    tags,
                    hasCoverImage: Boolean(imagePreview),
                    isHidden: formData.hide,
                    scheduledAt: formData.reservedDate || undefined
                },
                normalizeLocale(i18n.locale)
            ),
        [
            formData.title,
            formData.content,
            formData.metaDescription,
            formData.hide,
            formData.reservedDate,
            tags,
            imagePreview,
            i18n.locale
        ]
    );

    const editorTitle = draftUrl ? (
        <Trans id="editor.heading.edit_draft">Edit draft</Trans>
    ) : (
        <Trans id="editor.heading.new_post">New post</Trans>
    );

    useSeriesRefresh(isSettingsDrawerOpen, setSeriesList);

    const loadEditorData = useCallback(async () => {
        setLoadState(draftUrl ? { status: 'loading' } : { status: 'ready' });
        setHasEditedSeries(false);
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

            if (draftUrl) {
                const { data: draftResponse } = await getDraft(draftUrl);
                if (
                    draftResponse.status !== 'DONE' ||
                    !draftResponse.body ||
                    !Number.isFinite(new Date(draftResponse.body.updatedDate).getTime())
                ) {
                    throw new EditorRequestError(draftResponse);
                }

                const draftData = draftResponse.body;
                setInitialSavedAt(draftData.updatedDate);
                const newTitle = draftData.title || '';
                const newContent = draftData.contentHtml || draftData.rawContent || '';
                const newTags = draftData.tags ? draftData.tags.split(',').filter(Boolean) : [];
                const newSubtitle = draftData.subtitle || '';
                const newDescription = draftData.description || '';
                const newReservedDate = toReservedDateValue(draftData.reservedDate);
                const draftFormData: PostFormData = {
                    title: newTitle,
                    subtitle: newSubtitle,
                    url: draftData.url || '',
                    content: newContent,
                    metaDescription: newDescription,
                    coverLayout: draftData.coverLayout || 'default',
                    coverImagePosition: draftData.coverImagePosition || 'right',
                    coverImageRatio: draftData.coverImageRatio || 'auto',
                    hide: draftData.isHide ?? false,
                    advertise: draftData.isAdvertise ?? false,
                    allowComments: !(draftData.blockComment ?? false),
                    reservedDate: newReservedDate
                };
                const matchingSeries = draftData.series
                    ? mappedSeries.find((series) => series.url === draftData.series?.url)
                    : undefined;
                const nextSeries = matchingSeries ?? { id: '', name: '', url: '' };

                setFormData(draftFormData);
                setCurrentDraftUrl(draftData.url || draftUrl);
                setIsUrlAutoSync(!draftData.url || draftData.url === generateUrlFromTitle(newTitle));
                setTags(newTags);
                setSelectedSeries(nextSeries);
                setImagePreviewUrl(draftData.image || null);

                initialDataRef.current = toDirtySnapshot({
                    formData: draftFormData,
                    tags: newTags,
                    seriesUrl: nextSeries.url,
                    imagePreview: draftData.image || null
                });
            }
            setLoadState({ status: 'ready' });
        } catch (error) {
            if (draftUrl) {
                const kind = readEditorRequestError(error).kind;
                const reason: EditorLoadFailureReason = kind === 'session' || kind === 'not-found' ? kind : 'temporary';
                setLoadState({ status: 'failed', reason });
            } else {
                toast.error(
                    t({
                        id: 'editor.error.load_series',
                        message: 'Could not load the series list.'
                    })
                );
                setLoadState({ status: 'ready' });
            }
        }
    }, [draftUrl, setImagePreviewUrl, t]);

    useEffect(() => {
        void loadEditorData();
    }, [loadEditorData]);

    const hasUnsavedChanges = () =>
        Boolean(conflictCopy) || JSON.stringify(buildDirtySnapshot()) !== JSON.stringify(initialDataRef.current);

    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (isIntentionalSubmitRef.current) {
                return;
            }

            if (hasUnsavedChanges()) {
                e.preventDefault();
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    });

    useLeaveWarning({ warns: () => !isIntentionalSubmitRef.current && hasUnsavedChanges() });

    const handleSelectDraft = async (url: string) => {
        if (url === currentDraftUrl) {
            setIsDraftsPanelOpen(false);
            return;
        }

        if (hasUnsavedChanges()) {
            const confirmed = await confirm({
                title: t({
                    id: 'editor.unsaved.title',
                    message: 'Unsaved changes'
                }),
                message: t({
                    id: 'editor.unsaved.switch_draft_description',
                    message: 'Your current edits have not been saved. Switch to another draft?'
                }),
                confirmText: t({
                    id: 'editor.unsaved.switch_draft',
                    message: 'Switch draft'
                }),
                cancelText: t({
                    id: 'common.cancel',
                    message: 'Cancel'
                })
            });

            if (confirmed) {
                window.location.assign(`/write?draft=${url}`);
            }
        } else {
            window.location.assign(`/write?draft=${url}`);
        }
    };

    const handleManualSave = async () => {
        if (conflictCopy) {
            openConflictDialog();
            return;
        }
        if (isConflictPaused()) {
            setConflictLookupError(null);
            resumeAutoSave();
        }
        if (isEditorMediaUploading) {
            toast.warning(
                t({
                    id: 'editor.media.wait_before_save',
                    message: 'Wait for the upload to finish before saving.'
                })
            );
            return;
        }

        const savedDraftUrl = await manualSave();
        if (savedDraftUrl) {
            toast.success(
                t({
                    id: 'editor.autosave.saved',
                    message: 'Draft saved.'
                })
            );
        }
    };

    const handleOpenPreview = async (event: MouseEvent<HTMLButtonElement>) => {
        previewTriggerRef.current = event.currentTarget;

        if (conflictCopy) {
            openConflictDialog();
            return;
        }

        if (isEditorMediaUploading) {
            toast.warning(
                t({
                    id: 'editor.media.wait_before_preview',
                    message: 'Wait for the upload to finish before opening the preview.'
                })
            );
            return;
        }

        setIsPreparingPreview(true);
        try {
            const savedDraftUrl = await manualSave();
            if (!savedDraftUrl) {
                toast.error(
                    t({
                        id: 'editor.preview.error.save_draft',
                        message: 'Could not save the draft for preview.'
                    })
                );
                return;
            }

            setPreviewUrl(`/write/preview/${encodeURIComponent(savedDraftUrl)}`);
            setIsPreviewOpen(true);
        } finally {
            setIsPreparingPreview(false);
        }
    };

    const handleStartFirstPublishGuide = async () => {
        try {
            await startFirstPublishTourDriver({ returnFocusTo: firstPublishGuideButtonRef.current });
        } catch {
            toast.error(
                t({
                    id: 'editor.guide.error.load',
                    message: 'Could not load the guide.'
                })
            );
        }
    };

    const handleTitleChange = (title: string) => {
        setFormData((prev) => ({
            ...prev,
            title,
            url: isUrlAutoSync ? (title ? generateUrlFromTitle(title) : '') : prev.url
        }));
    };

    const handleSubtitleChange = (subtitle: string) => {
        setFormData((prev) => ({
            ...prev,
            subtitle
        }));
    };

    const handleUrlChange = (url: string) => {
        const cleanUrl = normalizeUrlInput(url);
        const autoGeneratedUrl = generateUrlFromTitle(formData.title);
        setIsUrlAutoSync(cleanUrl === '' || cleanUrl === autoGeneratedUrl);

        setFormData((prev) => ({
            ...prev,
            url: cleanUrl
        }));
    };

    const handleSeriesChange = (series: Series) => {
        setHasEditedSeries(true);
        setSelectedSeries(series);
    };

    const submitCurrentPost = async (expectedUpdatedDate?: string, forceDraftRevision = false) => {
        await submitForm({
            title: formData.title,
            subtitle: formData.subtitle,
            url: normalizeUrlForSubmit(formData.url),
            content: formData.content,
            metaDescription: formData.metaDescription,
            hide: formData.hide,
            advertise: formData.advertise,
            allowComments: formData.allowComments,
            tags,
            seriesId: selectedSeries.id || (hasEditedSeries ? '' : undefined),
            coverLayout: formData.coverLayout,
            coverImagePosition: formData.coverImagePosition,
            coverImageRatio: formData.coverImageRatio,
            imageDeleted,
            imageFile,
            coverImageUrl: !imageDeleted && imagePreview?.startsWith('/resources/media/') ? imagePreview : undefined,
            reservedDate: formData.reservedDate,
            expectedUpdatedDate,
            forceDraftRevision
        });
    };

    const handleSubmit = () => {
        if (conflictCopy) {
            openConflictDialog();
            return;
        }
        if (isConflictPaused()) {
            setConflictLookupError(null);
            resumeAutoSave();
        }
        if (isEditorMediaUploading) {
            toast.warning(
                formData.reservedDate
                    ? t({
                          id: 'editor.media.wait_before_schedule',
                          message: 'Wait for the upload to finish before scheduling.'
                      })
                    : t({
                          id: 'editor.media.wait_before_publish',
                          message: 'Wait for the upload to finish before publishing.'
                      })
            );
            return;
        }

        setShowPublishChecklist(true);
    };

    const handleConfirmPublish = async () => {
        if (conflictCopy) {
            setShowPublishChecklist(false);
            openConflictDialog();
            return;
        }
        if (isEditorMediaUploading) {
            toast.warning(
                formData.reservedDate
                    ? t({
                          id: 'editor.media.wait_before_schedule',
                          message: 'Wait for the upload to finish before scheduling.'
                      })
                    : t({
                          id: 'editor.media.wait_before_publish',
                          message: 'Wait for the upload to finish before publishing.'
                      })
            );
            return;
        }

        if (publishChecklist.missingRecommended.length > 0) {
            const labels = publishChecklist.missingRecommended.map((item) => item.label).join(', ');
            toast.warning(
                i18n._({
                    id: 'editor.publish.recommended_missing',
                    message: 'Recommended fields are empty: {fields}',
                    values: { fields: labels }
                })
            );
        }

        setShowPublishChecklist(false);
        await submitCurrentPost();
    };

    const handleOverwriteConflict = async () => {
        const saved = conflictCopy;
        if (!saved) return;
        setConflictLookupError(null);
        if (conflictOperation === 'draft') {
            await overwriteConflict();
            return;
        }
        allowConflictPublishRef.current = true;
        try {
            await submitCurrentPost(saved.updatedDate, true);
        } finally {
            allowConflictPublishRef.current = false;
        }
    };

    const handleLoadConflictCopy = () => {
        if (!conflictCopy) return;
        const saved = conflictCopy;
        const snapshot = saved.snapshot;
        const nextFormData: PostFormData = {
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
        setFormData(nextFormData);
        setTags(snapshot.tags);
        setSelectedSeries(nextSeries);
        setHasEditedSeries(false);
        setIsUrlAutoSync(!snapshot.url || snapshot.url === generateUrlFromTitle(snapshot.title));
        setImagePreviewUrl(saved.image ?? snapshot.coverImage);
        initialDataRef.current = toDirtySnapshot({
            formData: nextFormData,
            tags: snapshot.tags,
            seriesUrl: nextSeries.url,
            imagePreview: saved.image ?? snapshot.coverImage
        });
        initialDataRef.current.imageFilePending = false;
        initialDataRef.current.imageDeleted = false;
        setInitialSavedAt(saved.updatedDate);
        setConflictLookupError(null);
        setConflictOperation('draft');
        acceptConflictCopy(saved);
    };

    if (loadState.status === 'loading') {
        return (
            <PostEditorWrapper title={editorTitle}>
                <div className="flex items-center justify-center py-32">
                    <div className="text-center space-y-4">
                        <div className="inline-block animate-spin rounded-full h-12 w-12 border-4 border-line border-t-action" />
                        <p className="text-content-secondary text-sm font-medium">
                            <Trans id="editor.loading_draft">Loading draft...</Trans>
                        </p>
                    </div>
                </div>
            </PostEditorWrapper>
        );
    }

    if (draftUrl && loadState.status === 'failed') {
        return (
            <PostEditorWrapper title={editorTitle}>
                <EditorLoadErrorPanel editor="draft" reason={loadState.reason} onRetry={() => void loadEditorData()} />
            </PostEditorWrapper>
        );
    }

    return (
        <PostEditorWrapper title={editorTitle}>
            {showFirstPublishGuide && (
                <div className="mb-4 flex justify-end">
                    <button
                        ref={firstPublishGuideButtonRef}
                        type="button"
                        onClick={handleStartFirstPublishGuide}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-sm font-medium text-content-secondary shadow-subtle transition-all duration-150 hover:bg-surface-elevated hover:text-content active:scale-95"
                        aria-label={t({
                            id: 'editor.guide.open',
                            message: 'Open first-publish guide'
                        })}
                        title={t({
                            id: 'editor.guide.open',
                            message: 'Open first-publish guide'
                        })}
                    >
                        <Info className="h-4 w-4 shrink-0" />
                        <span>
                            <Trans id="editor.guide.title">First-publish guide</Trans>
                        </span>
                    </button>
                </div>
            )}

            <PostForm
                beforeContent={<ScheduleStatusNotice value={formData.reservedDate} />}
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
                onImageReuse={setImagePreviewUrl}
                onEditorImageUpload={handleEditorImageUpload}
                onEditorImageUploadError={(errorMessage) => toast.error(errorMessage)}
                onEditorTemplateError={(errorMessage) => toast.error(errorMessage)}
                onEditorUploadStateChange={setIsEditorMediaUploading}
                onRemoveImage={handleRemoveImage}
            />

            <PostActions
                mode={draftUrl ? 'draft' : 'new'}
                isSaving={isSaving}
                isSubmitting={isSubmitting}
                isMediaUploading={isEditorMediaUploading}
                lastSaved={lastSaved}
                failure={failure}
                isConflict={isConflict}
                onOpenConflict={openConflictDialog}
                onRetryFailure={failure?.operation === 'publish' ? handleSubmit : handleManualSave}
                hasPendingChanges={hasPendingChanges}
                autoSaveCountdown={autoSaveCountdown}
                onManualSave={handleManualSave}
                onSubmit={handleSubmit}
                onOpenDrafts={() => setIsDraftsPanelOpen(true)}
                onPreview={handleOpenPreview}
                isPreviewing={isPreparingPreview}
                onOpenSettings={() => setIsSettingsDrawerOpen(true)}
                submitLabel={
                    formData.reservedDate
                        ? t({
                              id: 'editor.actions.schedule',
                              message: 'Schedule'
                          })
                        : undefined
                }
            />

            <PublishChecklist
                isOpen={showPublishChecklist}
                result={publishChecklist}
                isSubmitting={isSubmitting}
                onClose={() => setShowPublishChecklist(false)}
                onConfirm={handleConfirmPublish}
            />

            <PostPreviewDialog
                isOpen={isPreviewOpen}
                previewUrl={previewUrl}
                returnFocusTo={previewTriggerRef.current}
                onClose={() => setIsPreviewOpen(false)}
            />

            <PostConflictDialog
                isOpen={isConflictDialogOpen}
                current={makePublishSnapshot(
                    {
                        title: formData.title,
                        subtitle: formData.subtitle,
                        url: normalizeUrlForSubmit(formData.url),
                        content: formData.content,
                        metaDescription: formData.metaDescription,
                        hide: formData.hide,
                        advertise: formData.advertise,
                        allowComments: formData.allowComments,
                        tags,
                        coverLayout: formData.coverLayout,
                        coverImagePosition: formData.coverImagePosition,
                        coverImageRatio: formData.coverImageRatio,
                        imageFile,
                        imageDeleted,
                        coverImageUrl:
                            !imageDeleted && imagePreview?.startsWith('/resources/media/') ? imagePreview : undefined,
                        reservedDate: formData.reservedDate
                    },
                    currentDraftUrl
                )}
                saved={conflictCopy}
                isSaving={isSaving || isSubmitting}
                onClose={closeConflictDialog}
                onOverwrite={handleOverwriteConflict}
                onLoadSaved={handleLoadConflictCopy}
            />

            <SettingsDrawer
                isOpen={isSettingsDrawerOpen}
                onClose={() => setIsSettingsDrawerOpen(false)}
                isEdit={false}
                url={formData.url}
                metaDescription={formData.metaDescription}
                selectedSeries={selectedSeries}
                seriesList={seriesList}
                formData={formData}
                imagePreview={imagePreview}
                onUrlChange={handleUrlChange}
                onMetaDescriptionChange={(metaDescription) =>
                    setFormData((prev) => ({
                        ...prev,
                        metaDescription
                    }))
                }
                onSeriesChange={handleSeriesChange}
                onFormDataChange={(field, value) =>
                    setFormData((prev) => ({
                        ...prev,
                        [field]: value
                    }))
                }
            />

            <DraftsPanel
                isOpen={isDraftsPanelOpen}
                onClose={() => setIsDraftsPanelOpen(false)}
                onSelectPost={handleSelectDraft}
                currentDraftUrl={currentDraftUrl}
            />
        </PostEditorWrapper>
    );
};

export default NewPostEditor;
