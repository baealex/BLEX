import { type RefObject, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import { type EditSnapshot, type SavedPost, toRecoverySnapshot } from '../utils/editSnapshot';
import {
    clearPostEditRecovery,
    type PostEditRecovery,
    type PostEditRecoverySnapshot,
    postEditRecoverySnapshotsMatch,
    readPostEditRecovery,
    writePostEditRecovery
} from '../utils/postEditRecovery';
import type { EditorFailure } from '../utils/requestError';
import { useLeaveWarning } from './useLeaveWarning';

const BACKUP_DELAY_MS = 1000;

interface EditRecoveryOptions {
    username: string;
    postUrl: string;
    isReady: boolean;
    edited: EditSnapshot;
    savedRef: RefObject<SavedPost | null>;
    isLeavingRef: RefObject<boolean>;
    hasUnsavedChanges: () => boolean;
}

export const useEditRecovery = ({
    username,
    postUrl,
    isReady,
    edited,
    savedRef,
    isLeavingRef,
    hasUnsavedChanges
}: EditRecoveryOptions) => {
    const { t } = useLingui();
    const [available, setAvailable] = useState<PostEditRecovery | null>(null);
    const [backup, setBackup] = useState<{ savedAt: Date; snapshot: PostEditRecoverySnapshot } | null>(null);
    const [error, setError] = useState<EditorFailure | null>(null);
    const snapshot = useMemo(() => toRecoverySnapshot(edited), [edited]);
    const latestSnapshotRef = useRef(snapshot);
    latestSnapshotRef.current = snapshot;

    const check = useCallback(() => {
        const saved = savedRef.current;
        if (!saved) return;
        setAvailable(
            readPostEditRecovery({
                username,
                postUrl,
                baseRevision: saved.updatedDate,
                baseline: toRecoverySnapshot(saved.snapshot)
            })
        );
    }, [username, postUrl, savedRef]);

    const clear = () => {
        clearPostEditRecovery({ username, postUrl });
        setAvailable(null);
        setBackup(null);
        setError(null);
    };

    const matches = (saved: SavedPost) =>
        postEditRecoverySnapshotsMatch(latestSnapshotRef.current, toRecoverySnapshot(saved.snapshot));

    const backUp = () => {
        const saved = savedRef.current;
        if (!isReady || !saved || available || isLeavingRef.current) return;
        if (matches(saved)) {
            clear();
            return;
        }

        const current = latestSnapshotRef.current;
        if (writePostEditRecovery({ username, postUrl, baseRevision: saved.updatedDate, snapshot: current })) {
            setBackup({ savedAt: new Date(), snapshot: current });
            setError(null);
        } else {
            setError({
                operation: 'backup',
                occurredAt: Date.now(),
                message: t({
                    id: 'editor.feedback.backup_unavailable',
                    message: 'Could not back up your edits in this browser. Keep this page open and retry.'
                })
            });
        }
    };
    const backUpLatest = useEffectEvent(backUp);

    const scheduleBackup = useEffectEvent(() => {
        const saved = savedRef.current;
        if (!isReady || !saved || available) return;
        if (matches(saved)) {
            clear();
            return;
        }
        const timer = window.setTimeout(() => backUpLatest(), BACKUP_DELAY_MS);
        return () => window.clearTimeout(timer);
    });
    useEffect(() => scheduleBackup(), [isReady, snapshot, available]);

    const warnBeforeUnload = useEffectEvent((event: BeforeUnloadEvent) => {
        if (isLeavingRef.current) return;
        backUp();
        if (hasUnsavedChanges()) event.preventDefault();
    });
    useEffect(() => {
        const listeners = new AbortController();
        const { signal } = listeners;
        let hidden = false;
        window.addEventListener('beforeunload', (event) => warnBeforeUnload(event), { signal });
        window.addEventListener(
            'pagehide',
            () => {
                hidden = true;
                backUpLatest();
            },
            { signal }
        );
        window.addEventListener(
            'pageshow',
            () => {
                hidden = false;
            },
            { signal }
        );
        document.addEventListener(
            'visibilitychange',
            () => {
                if (document.visibilityState === 'hidden' && !hidden) backUpLatest();
            },
            { signal }
        );
        return () => listeners.abort();
    }, []);

    useLeaveWarning({
        warns: () => !isLeavingRef.current && hasUnsavedChanges(),
        beforeLeave: backUp
    });

    return {
        available,
        backedUpAt: backup?.savedAt,
        isBackedUp: backup !== null && postEditRecoverySnapshotsMatch(backup.snapshot, snapshot),
        error,
        check,
        backUp,
        clear,
        dismiss: () => setAvailable(null)
    };
};
