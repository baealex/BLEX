import { useCallback, useEffect, useRef, useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import { createDraft, getPostForEdit, updateDraft, type SavedDraft } from '~/lib/api/posts';
import type { Response } from '~/lib/http.module';
import { EditorRequestError, type EditorFailure } from '../utils/requestError';
import {
    editorConflictSnapshot,
    clearUnknownSaveAttempts,
    isConflictError,
    runSerializedSave,
    sameEditorSnapshot,
    saveWithConflictResolution,
    sendEditorSave,
    snapshotAfterEditorSave,
    type EditorConflictSnapshot,
    type EditorSaveHistory,
    type SaveQueue,
    type VersionedEditorCopy
} from '../utils/saveConflict';
import { versionedPostCopy } from '../utils/editorSaveData';
import { useEditorError } from './useEditorError';

interface AutoSaveData {
    title: string;
    content: string;
    tags: string;
    subtitle?: string;
    description?: string;
    seriesUrl?: string;
    customUrl?: string;
    coverLayout?: string;
    coverImagePosition?: string;
    coverImageRatio?: string;
    hide: boolean;
    advertise: boolean;
    blockComment: boolean;
    reservedDate?: string;
    imageFile?: File | null;
    imageDeleted?: boolean;
    coverImageUrl?: string;
}

interface UseAutoSaveOptions {
    enabled: boolean;
    username: string;
    intervalMs?: number;
    draftUrl?: string;
    onSuccess?: (url: string | undefined, fullySaved: boolean, saved?: SavedDraft) => void;
    initialSavedAt?: string | null;
    saveHistory?: EditorSaveHistory;
}

const buildDraftPayload = (
    data: AutoSaveData,
    useFormData: boolean,
    untitledLabel: string,
    expectedUpdatedDate?: string,
    forceDraftRevision = false
) => {
    if (useFormData) {
        const formData = new FormData();
        formData.append('title', data.title || untitledLabel);
        formData.append('content', data.content);
        formData.append('tags', data.tags);
        if (data.subtitle) formData.append('subtitle', data.subtitle);
        if (data.description) formData.append('description', data.description);
        if (data.seriesUrl !== undefined) formData.append('seriesUrl', data.seriesUrl);
        if (data.customUrl) formData.append('customUrl', data.customUrl);
        if (data.coverLayout) formData.append('coverLayout', data.coverLayout);
        if (data.coverImagePosition) formData.append('coverImagePosition', data.coverImagePosition);
        if (data.coverImageRatio) formData.append('coverImageRatio', data.coverImageRatio);
        formData.append('isHide', String(data.hide));
        formData.append('isAdvertise', String(data.advertise));
        formData.append('blockComment', String(data.blockComment));
        if (data.reservedDate !== undefined) formData.append('reservedDate', data.reservedDate);
        if (data.imageFile) formData.append('image', data.imageFile);
        if (data.imageDeleted) formData.append('imageDelete', 'true');
        if (data.coverImageUrl) formData.append('coverImageUrl', data.coverImageUrl);
        if (expectedUpdatedDate) formData.append('expectedUpdatedDate', expectedUpdatedDate);
        if (forceDraftRevision) formData.append('forceDraftRevision', 'true');
        return formData;
    }

    return {
        title: data.title || untitledLabel,
        content: data.content,
        tags: data.tags,
        subtitle: data.subtitle,
        description: data.description,
        seriesUrl: data.seriesUrl,
        customUrl: data.customUrl,
        coverLayout: data.coverLayout,
        coverImagePosition: data.coverImagePosition,
        coverImageRatio: data.coverImageRatio,
        isHide: data.hide,
        isAdvertise: data.advertise,
        blockComment: data.blockComment,
        reservedDate: data.reservedDate,
        coverImageUrl: data.coverImageUrl,
        ...(expectedUpdatedDate ? { expectedUpdatedDate } : {}),
        ...(forceDraftRevision ? { forceDraftRevision: true } : {})
    };
};

const ensureDraftSaved = (response: Response<SavedDraft>) => {
    if (response.status === 'DONE') return response.body;
    throw new EditorRequestError(response);
};

const autoSaveSnapshot = (data: AutoSaveData, draftUrl: string | undefined, untitledLabel: string) =>
    editorConflictSnapshot({
        title: data.title || untitledLabel,
        subtitle: data.subtitle ?? '',
        url: data.customUrl || draftUrl || '',
        content: data.content,
        description: data.description ?? '',
        tags: data.tags,
        seriesUrl: data.seriesUrl ?? '',
        coverImage: data.imageDeleted ? null : (data.coverImageUrl ?? null),
        pendingCover: data.imageFile
            ? `${data.imageFile.name}:${data.imageFile.size}:${data.imageFile.lastModified}`
            : '',
        hide: data.hide,
        advertise: data.advertise,
        allowComments: !data.blockComment,
        coverLayout: data.coverLayout ?? 'default',
        coverImagePosition: data.coverImagePosition ?? 'right',
        coverImageRatio: data.coverImageRatio ?? 'auto',
        reservedDate: data.reservedDate ?? ''
    });

const ensurePostCopy = async (username: string, url: string): Promise<VersionedEditorCopy> => {
    const { data } = await getPostForEdit(username, url);
    if (data.status !== 'DONE') throw new EditorRequestError(data);
    return versionedPostCopy(data.body);
};

export const useAutoSave = (data: AutoSaveData, options: UseAutoSaveOptions) => {
    const { t } = useLingui();
    const readError = useEditorError();
    const [lastSaved, setLastSaved] = useState<Date | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const [saveError, setSaveError] = useState<EditorFailure | null>(null);
    const [hasPendingChanges, setHasPendingChanges] = useState(false);
    const [autoSaveCountdown, setAutoSaveCountdown] = useState<number | null>(null);
    const [conflictCopy, setConflictCopy] = useState<VersionedEditorCopy | null>(null);
    const [isConflictDialogOpen, setConflictDialogOpen] = useState(false);

    const autoSaveRef = useRef<number | null>(null);
    const countdownRef = useRef<number | null>(null);
    const dataRef = useRef(data);
    const optionsRef = useRef(options);
    const draftUrlRef = useRef<string | undefined>(options.draftUrl);
    const versionRef = useRef<string | undefined>(options.initialSavedAt ?? undefined);
    const lastSyncedSnapshotRef = useRef(autoSaveSnapshot(data, options.draftUrl, 'Untitled'));
    const conflictRef = useRef<VersionedEditorCopy | null>(null);
    const conflictDetectedRef = useRef(false);
    const pausedRef = useRef(false);
    const saveQueueRef = useRef<SaveQueue>({ current: Promise.resolve() });
    const hasUnsavedEditsRef = useRef(false);
    const [resumeCount, setResumeCount] = useState(0);
    const getContentSignature = useCallback(
        (value: AutoSaveData) =>
            JSON.stringify({
                title: value.title,
                content: value.content,
                tags: value.tags,
                subtitle: value.subtitle,
                description: value.description,
                seriesUrl: value.seriesUrl,
                customUrl: value.customUrl,
                coverLayout: value.coverLayout,
                coverImagePosition: value.coverImagePosition,
                coverImageRatio: value.coverImageRatio,
                hide: value.hide,
                advertise: value.advertise,
                blockComment: value.blockComment,
                reservedDate: value.reservedDate,
                coverImageUrl: value.coverImageUrl
            }),
        []
    );
    const getDataSignature = useCallback(
        (value: AutoSaveData) =>
            JSON.stringify({
                content: JSON.parse(getContentSignature(value)),
                imageDeleted: value.imageDeleted,
                imageFile: value.imageFile
                    ? {
                          name: value.imageFile.name,
                          size: value.imageFile.size,
                          lastModified: value.imageFile.lastModified
                      }
                    : null
            }),
        [getContentSignature]
    );

    const prevDataStringRef = useRef<string>(getDataSignature(data));
    const prevContentStringRef = useRef<string>(getContentSignature(data));
    const skipNextImageResetRef = useRef(false);
    const isInitialLoadRef = useRef(true);

    dataRef.current = data;
    optionsRef.current = options;

    useEffect(() => {
        if (options.draftUrl) draftUrlRef.current = options.draftUrl;
    }, [options.draftUrl]);

    useEffect(() => {
        const savedAt = options.initialSavedAt ? new Date(options.initialSavedAt) : null;
        versionRef.current =
            savedAt && Number.isFinite(savedAt.getTime()) ? (options.initialSavedAt ?? undefined) : undefined;
        setLastSaved(savedAt && Number.isFinite(savedAt.getTime()) ? savedAt : null);
        if (savedAt && Number.isFinite(savedAt.getTime())) {
            const snapshot = autoSaveSnapshot(
                dataRef.current,
                draftUrlRef.current,
                t({ id: 'editor.common.untitled', message: 'Untitled' })
            );
            lastSyncedSnapshotRef.current = snapshot;
        }
    }, [options.initialSavedAt, t]);

    const { intervalMs = 3000 } = options;
    const currentDataString = getDataSignature(data);
    const currentContentString = getContentSignature(data);

    const applySuccess = useCallback(
        (
            saved: { url?: string; updatedDate: string; image?: string | null },
            attemptedData: AutoSaveData,
            attempted: EditorConflictSnapshot
        ) => {
            if (saved.url) draftUrlRef.current = saved.url;
            versionRef.current = saved.updatedDate;
            const synced = snapshotAfterEditorSave(attempted, saved);
            lastSyncedSnapshotRef.current = synced;
            const savedAt = new Date(saved.updatedDate);
            if (Number.isFinite(savedAt.getTime())) setLastSaved(savedAt);
            const pending = getDataSignature(dataRef.current) !== getDataSignature(attemptedData);
            hasUnsavedEditsRef.current = pending;
            setSaveError(null);
            setHasPendingChanges(pending);
            prevDataStringRef.current = getDataSignature(attemptedData);
            prevContentStringRef.current = getContentSignature(attemptedData);
            skipNextImageResetRef.current = !pending;
            optionsRef.current.onSuccess?.(draftUrlRef.current, !pending, {
                url: draftUrlRef.current ?? saved.url ?? '',
                updatedDate: saved.updatedDate,
                image: saved.image
            });
        },
        [getDataSignature, getContentSignature]
    );

    const pauseForConflict = useCallback(() => {
        pausedRef.current = true;
        conflictDetectedRef.current = true;
        if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
        if (countdownRef.current) clearInterval(countdownRef.current);
        setAutoSaveCountdown(null);
    }, []);

    const runSave = useCallback(
        (allowPaused = false, overwrite = false, expectedOverride?: string): Promise<string | null> => {
            const operation = runSerializedSave(saveQueueRef.current, async () => {
                const currentOptions = optionsRef.current;
                if (
                    !currentOptions.enabled ||
                    (pausedRef.current && !allowPaused) ||
                    (conflictRef.current && !overwrite)
                )
                    return null;
                const currentData = dataRef.current;
                const untitledLabel = t({ id: 'editor.common.untitled', message: 'Untitled' });
                const attempted = autoSaveSnapshot(currentData, draftUrlRef.current, untitledLabel);
                if (!currentData.title && !currentData.content) return null;
                setIsSaving(true);
                const needsFormData = Boolean(currentData.imageFile || currentData.imageDeleted);
                const send = async (expectedUpdatedDate?: string, forceDraftRevision = false) => {
                    const payload = buildDraftPayload(
                        currentData,
                        needsFormData,
                        untitledLabel,
                        expectedUpdatedDate,
                        forceDraftRevision
                    );
                    try {
                        const response = draftUrlRef.current
                            ? await updateDraft(draftUrlRef.current, payload)
                            : await createDraft(payload);
                        const saved = ensureDraftSaved(response.data);
                        if (saved.url) draftUrlRef.current = saved.url;
                        return saved;
                    } catch (error) {
                        if (isConflictError(error)) pauseForConflict();
                        throw error;
                    }
                };
                try {
                    const draftUrl = draftUrlRef.current;
                    if (!draftUrl) {
                        const saved = await sendEditorSave(currentOptions.saveHistory, attempted, () => send());
                        applySuccess(saved, currentData, attempted);
                        return draftUrlRef.current ?? saved.url ?? null;
                    }
                    const latest = await saveWithConflictResolution({
                        expectedUpdatedDate: expectedOverride ?? versionRef.current,
                        attempted,
                        lastSynced: lastSyncedSnapshotRef.current,
                        saveHistory: currentOptions.saveHistory,
                        fetchLatest: () => ensurePostCopy(currentOptions.username, draftUrlRef.current ?? draftUrl),
                        send,
                        onVersion: (copy) => {
                            versionRef.current = copy.updatedDate;
                        },
                        onSaved: (copy, snapshot) => {
                            applySuccess(copy, currentData, 'snapshot' in copy ? copy.snapshot : snapshot);
                            conflictRef.current = null;
                            conflictDetectedRef.current = false;
                            setConflictCopy(null);
                            pausedRef.current = false;
                        },
                        onConflict: (copy) => {
                            conflictRef.current = copy;
                            setConflictCopy(copy);
                            setConflictDialogOpen(true);
                            pauseForConflict();
                            hasUnsavedEditsRef.current = true;
                            setHasPendingChanges(true);
                        },
                        overwrite
                    });
                    if (latest === 'conflict') return null;
                    return draftUrlRef.current ?? null;
                } catch (error) {
                    if (isConflictError(error)) pauseForConflict();
                    setSaveError({
                        operation: 'save',
                        occurredAt: Date.now(),
                        message: readError(
                            error,
                            t({ id: 'editor.autosave.error', message: 'Could not save the draft.' })
                        )
                    });
                    setHasPendingChanges(true);
                    return null;
                } finally {
                    setIsSaving(false);
                }
            });
            return operation;
        },
        [applySuccess, pauseForConflict, readError, t]
    );

    const manualSave = useCallback(() => runSave(), [runSave]);

    const pauseAutoSave = useCallback(async () => {
        pausedRef.current = true;
        if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
        if (countdownRef.current) clearInterval(countdownRef.current);
        setAutoSaveCountdown(null);
        await saveQueueRef.current.current;
        if (conflictRef.current) return draftUrlRef.current;
        const untitledLabel = t({ id: 'editor.common.untitled', message: 'Untitled' });
        const current = autoSaveSnapshot(dataRef.current, draftUrlRef.current, untitledLabel);
        if (
            (dataRef.current.title || dataRef.current.content) &&
            !sameEditorSnapshot(current, lastSyncedSnapshotRef.current)
        ) {
            await runSave(true);
        }
        return draftUrlRef.current;
    }, [runSave, t]);

    const resumeAutoSave = useCallback(() => {
        if (conflictRef.current) return;
        conflictDetectedRef.current = false;
        pausedRef.current = false;
        setResumeCount((count) => count + 1);
    }, []);

    const acceptConflictCopy = useCallback((copy: VersionedEditorCopy) => {
        clearUnknownSaveAttempts(optionsRef.current.saveHistory);
        versionRef.current = copy.updatedDate;
        draftUrlRef.current = copy.url;
        lastSyncedSnapshotRef.current = copy.snapshot;
        const savedAt = new Date(copy.updatedDate);
        if (Number.isFinite(savedAt.getTime())) setLastSaved(savedAt);
        conflictRef.current = null;
        conflictDetectedRef.current = false;
        setConflictCopy(null);
        setConflictDialogOpen(false);
        pausedRef.current = false;
        hasUnsavedEditsRef.current = false;
        setHasPendingChanges(false);
        setSaveError(null);
        setResumeCount((count) => count + 1);
    }, []);

    const overwriteConflict = useCallback(async () => {
        const copy = conflictRef.current;
        if (!copy) return false;
        const result = await runSave(true, true, copy.updatedDate);
        return Boolean(result);
    }, [runSave]);

    const presentConflict = useCallback(
        (copy: VersionedEditorCopy) => {
            versionRef.current = copy.updatedDate;
            draftUrlRef.current = copy.url;
            conflictRef.current = copy;
            setConflictCopy(copy);
            setConflictDialogOpen(true);
            pauseForConflict();
            hasUnsavedEditsRef.current = true;
            setHasPendingChanges(true);
        },
        [pauseForConflict]
    );

    const observeVersion = useCallback((copy: VersionedEditorCopy) => {
        versionRef.current = copy.updatedDate;
        draftUrlRef.current = copy.url;
    }, []);

    const publishSaved = useCallback((updatedDate: string, snapshot: EditorConflictSnapshot, image?: string | null) => {
        versionRef.current = updatedDate;
        lastSyncedSnapshotRef.current = snapshotAfterEditorSave(snapshot, { image });
        const savedAt = new Date(updatedDate);
        if (Number.isFinite(savedAt.getTime())) setLastSaved(savedAt);
    }, []);

    useEffect(() => {
        if (!options.enabled || pausedRef.current) return;

        if (isInitialLoadRef.current) {
            isInitialLoadRef.current = false;
            prevDataStringRef.current = currentDataString;
            prevContentStringRef.current = currentContentString;
            return;
        }

        const current = autoSaveSnapshot(
            dataRef.current,
            draftUrlRef.current,
            t({ id: 'editor.common.untitled', message: 'Untitled' })
        );
        if (JSON.stringify(current) === JSON.stringify(lastSyncedSnapshotRef.current)) {
            prevDataStringRef.current = currentDataString;
            prevContentStringRef.current = currentContentString;
            hasUnsavedEditsRef.current = false;
            setHasPendingChanges(false);
            return;
        }

        const hasNewChanges = prevDataStringRef.current !== currentDataString;
        if (!hasNewChanges && !hasUnsavedEditsRef.current) return;

        if (hasNewChanges && skipNextImageResetRef.current && prevContentStringRef.current === currentContentString) {
            skipNextImageResetRef.current = false;
            prevDataStringRef.current = currentDataString;
            return;
        }

        skipNextImageResetRef.current = false;
        prevDataStringRef.current = currentDataString;
        prevContentStringRef.current = currentContentString;
        hasUnsavedEditsRef.current = true;
        setHasPendingChanges(true);

        if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
        if (countdownRef.current) clearInterval(countdownRef.current);
        const totalSeconds = Math.ceil(intervalMs / 1000);
        setAutoSaveCountdown(totalSeconds);
        countdownRef.current = window.setInterval(() => {
            setAutoSaveCountdown((previous) => {
                if (previous === null || previous <= 1) return null;
                return previous - 1;
            });
        }, 1000);

        autoSaveRef.current = window.setTimeout(() => {
            if (countdownRef.current) clearInterval(countdownRef.current);
            setAutoSaveCountdown(null);
            const currentData = dataRef.current;
            if (currentData.title || currentData.content) void manualSave();
            else hasUnsavedEditsRef.current = false;
        }, intervalMs);

        return () => {
            if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
            if (countdownRef.current) clearInterval(countdownRef.current);
        };
    }, [currentDataString, currentContentString, options.enabled, intervalMs, manualSave, resumeCount, t]);

    return {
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
        isConflict: Boolean(conflictCopy),
        openConflictDialog: () => setConflictDialogOpen(true),
        closeConflictDialog: () => setConflictDialogOpen(false),
        overwriteConflict,
        acceptConflictCopy,
        getExpectedUpdatedDate: () => versionRef.current,
        getLastSyncedSnapshot: () => lastSyncedSnapshotRef.current,
        isConflictPaused: () => conflictDetectedRef.current,
        presentConflict,
        observeVersion,
        publishSaved
    };
};
