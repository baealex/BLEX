import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { Button } from '~/ui/button';
import { FloatingBarDivider, FloatingBottomBar } from '~/ui/floating-bottom-bar';
import { IconButton } from '~/ui/icon-button';
import {
    AlertTriangle,
    ChevronDown,
    ChevronUp,
    Eye,
    FileText,
    History,
    Loader2,
    Save,
    Send,
    SlidersHorizontal,
    X
} from '~/ui/icons';
import { getDocumentTimeZone, normalizeLocale } from '~/i18n/locale';
import type { EditorFailure } from '../utils/requestError';

interface PostActionsProps {
    mode: 'new' | 'edit' | 'draft';
    isSaving: boolean;
    isSubmitting: boolean;
    isMediaUploading?: boolean;
    isSubmitDisabled?: boolean;
    lastSaved: Date | null;
    lastBackedUp?: Date | null;
    hasPendingCover?: boolean;
    hasPendingBackup?: boolean;
    hasRecovery?: boolean;
    failure?: EditorFailure | null;
    isConflict?: boolean;
    onOpenConflict?: () => void;
    onRetryFailure?: () => void;
    hasPendingChanges?: boolean;
    autoSaveCountdown?: number | null;
    onManualSave: () => void;
    onSubmit: () => void;
    onOpenDrafts?: () => void;
    onPreview?: (event: MouseEvent<HTMLButtonElement>) => void;
    isPreviewing?: boolean;
    onOpenHistory?: (event: MouseEvent<HTMLButtonElement>) => void;
    onOpenSettings?: () => void;
    submitLabel?: string;
}

const PostActions = ({
    mode,
    isSaving,
    isSubmitting,
    isMediaUploading = false,
    isSubmitDisabled = false,
    lastSaved,
    lastBackedUp,
    hasPendingCover = false,
    hasPendingBackup = false,
    hasRecovery = false,
    failure,
    isConflict = false,
    onOpenConflict,
    onRetryFailure,
    hasPendingChanges = false,
    autoSaveCountdown = null,
    onManualSave,
    onSubmit,
    onOpenDrafts,
    onPreview,
    isPreviewing = false,
    onOpenHistory,
    onOpenSettings,
    submitLabel
}: PostActionsProps) => {
    const { i18n, t } = useLingui();
    const isEdit = mode === 'edit';
    const isBusy = isSubmitting || isSaving || isMediaUploading;
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [, setTick] = useState(0);
    const failureTrigger = useRef<HTMLButtonElement>(null);
    const retryButton = useRef<HTMLButtonElement>(null);
    const saveButton = useRef<HTMLButtonElement>(null);
    const submitButton = useRef<HTMLButtonElement>(null);
    const details = useRef<HTMLElement>(null);
    const retryFocusPending = useRef(false);
    const failureMessage = failure?.message;
    const failureOperation = failure?.operation;
    const actionLabel =
        submitLabel ||
        (isEdit
            ? t({ id: 'editor.actions.update', message: 'Update' })
            : t({ id: 'editor.actions.publish', message: 'Publish' }));

    useEffect(() => {
        setDetailsOpen(Boolean(failureMessage));
    }, [failureMessage, failureOperation]);

    useEffect(() => {
        if (!lastSaved) return;
        const timer = setInterval(() => setTick((tick) => tick + 1), 30000);
        return () => clearInterval(timer);
    }, [lastSaved]);

    useEffect(() => {
        if (!retryFocusPending.current || isBusy) return;
        retryFocusPending.current = false;
        const active = document.activeElement;
        if (active !== document.body && active?.isConnected && !details.current?.contains(active)) return;
        (failure ? retryButton.current : isEdit ? submitButton.current : saveButton.current)?.focus();
    }, [failure, isBusy, isEdit]);

    const failedLabel =
        failureOperation === 'publish'
            ? t({ id: 'editor.feedback.publish_failed', message: 'Publish failed' })
            : failureOperation === 'update'
              ? t({ id: 'editor.feedback.update_failed', message: 'Update failed' })
              : failureOperation === 'backup'
                ? t({ id: 'editor.feedback.backup_failed', message: 'Backup failed' })
                : t({ id: 'editor.autosave.failed', message: 'Save failed' });
    const failureTitle =
        failureOperation === 'publish'
            ? t({ id: 'editor.feedback.publish_title', message: 'The post was not published' })
            : failureOperation === 'update'
              ? t({ id: 'editor.feedback.update_title', message: 'The post was not updated' })
              : failureOperation === 'backup'
                ? t({ id: 'editor.feedback.backup_title', message: 'The edit backup was not saved' })
                : t({ id: 'editor.feedback.save_title', message: 'Could not save to the server' });
    const retryLabel =
        failureOperation === 'publish'
            ? t({ id: 'editor.feedback.retry_publish', message: 'Publish again' })
            : failureOperation === 'backup'
              ? t({ id: 'editor.feedback.retry_backup', message: 'Retry backup' })
              : t({ id: 'editor.feedback.retry_save', message: 'Save again' });

    const savedLabel = () => {
        if (isSaving) return t({ id: 'editor.autosave.saving', message: 'Saving...' });
        if (isSubmitting) return t({ id: 'editor.feedback.submitting', message: 'Submitting...' });
        if (isConflict) return t({ id: 'editor.conflict.status', message: 'Changed somewhere else' });
        if (hasRecovery) return t({ id: 'editor.feedback.recovery', message: 'Edit backup available' });
        if (isEdit && hasPendingChanges)
            return lastBackedUp && !hasPendingBackup
                ? hasPendingCover
                    ? t({
                          id: 'editor.feedback.browser_backed_up_without_cover',
                          message: 'New cover not backed up'
                      })
                    : t({ id: 'editor.feedback.browser_backed_up', message: 'Backed up in this browser' })
                : t({ id: 'editor.feedback.unpublished', message: 'Unpublished changes' });
        if (!isEdit && autoSaveCountdown !== null)
            return i18n._({
                id: 'editor.autosave.countdown',
                message: 'Save in {seconds, plural, one {# second} other {# seconds}}',
                values: { seconds: autoSaveCountdown }
            });
        if (hasPendingChanges) return t({ id: 'editor.autosave.pending', message: 'Waiting to save' });
        if (lastSaved) {
            const minutes = Math.max(0, Math.floor((Date.now() - lastSaved.getTime()) / 60000));
            if (minutes < 1) return t({ id: 'editor.autosave.saved_just_now', message: 'Saved just now' });
            if (minutes < 60)
                return i18n._({
                    id: 'editor.autosave.saved_minutes_ago',
                    message: 'Saved {count, plural, one {# minute ago} other {# minutes ago}}',
                    values: { count: minutes }
                });
            return i18n._({
                id: 'editor.autosave.saved_hours_ago',
                message: 'Saved {count, plural, one {# hour ago} other {# hours ago}}',
                values: { count: Math.floor(minutes / 60) }
            });
        }
        return t({ id: 'editor.autosave.enabled', message: 'Autosave on' });
    };
    const renderTime = (date: Date, label: string, server = false) => {
        const locale = normalizeLocale(i18n.locale);
        const timeZone = getDocumentTimeZone();
        const day = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone });
        const today = day.format(date) === day.format(new Date());
        const formatted = new Intl.DateTimeFormat(locale, {
            ...(today ? {} : ({ year: '2-digit', month: 'numeric', day: 'numeric' } as const)),
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
            timeZone
        }).format(date);
        return (
            <span className="whitespace-nowrap text-xs text-content-hint">
                {label}{' '}
                <time
                    data-server-saved={server || undefined}
                    dateTime={date.toISOString()}
                    title={new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone }).format(
                        date
                    )}
                >
                    {formatted}
                </time>
            </span>
        );
    };
    const closeDetails = () => {
        setDetailsOpen(false);
        failureTrigger.current?.focus();
    };

    return (
        <FloatingBottomBar className="relative max-w-[calc(100vw-32px)] flex-wrap justify-between !rounded-3xl md:flex-nowrap md:!rounded-full">
            {failure && detailsOpen && (
                <section
                    ref={details}
                    aria-label={t({ id: 'editor.feedback.details', message: 'Save error details' })}
                    className="absolute bottom-[calc(100%+12px)] left-1/2 max-h-[min(320px,45dvh)] w-[480px] max-w-[calc(100vw-32px)] -translate-x-1/2 overflow-auto rounded-2xl border border-danger-line bg-surface p-4 shadow-subtle"
                    onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                            event.preventDefault();
                            event.stopPropagation();
                            closeDetails();
                        }
                    }}
                >
                    <div className="mb-2 flex items-center justify-between gap-3">
                        <h2 className="text-sm font-semibold text-danger">{failureTitle}</h2>
                        <IconButton
                            aria-label={t({ id: 'editor.feedback.close', message: 'Close save error details' })}
                            onClick={closeDetails}
                            size="sm"
                            className="-mr-2 -my-2 shrink-0"
                        >
                            <X aria-hidden="true" className="size-4" />
                        </IconButton>
                    </div>
                    <p className="text-sm leading-relaxed text-content">{failure.message}</p>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 flex-col gap-1">
                            {lastSaved ? (
                                renderTime(
                                    lastSaved,
                                    t({ id: 'editor.feedback.last_server_save', message: 'Last server save' }),
                                    true
                                )
                            ) : (
                                <span className="text-xs text-content-hint">
                                    <Trans id="editor.feedback.no_server_save">Not saved to the server yet</Trans>
                                </span>
                            )}
                            {lastBackedUp &&
                                renderTime(
                                    lastBackedUp,
                                    t({ id: 'editor.feedback.last_browser_backup', message: 'Last browser backup' })
                                )}
                        </div>
                        <Button
                            ref={retryButton}
                            density="compact"
                            size="sm"
                            onClick={() => {
                                retryFocusPending.current = true;
                                onRetryFailure?.();
                            }}
                            disabled={isBusy || !onRetryFailure}
                            isLoading={isBusy}
                        >
                            {retryLabel}
                        </Button>
                    </div>
                </section>
            )}
            {!isEdit && onOpenDrafts && (
                <IconButton
                    onClick={onOpenDrafts}
                    size="sm"
                    rounded="full"
                    className="shrink-0"
                    aria-label={t({ id: 'editor.drafts.title', message: 'Drafts' })}
                    title={t({ id: 'editor.drafts.title', message: 'Drafts' })}
                >
                    <FileText className="size-5" />
                </IconButton>
            )}
            {onPreview && (
                <IconButton
                    onClick={onPreview}
                    size="sm"
                    disabled={isBusy || isPreviewing}
                    rounded="full"
                    className="shrink-0"
                    aria-label={t({ id: 'editor.preview.open', message: 'Preview post' })}
                    aria-busy={isPreviewing}
                    title={t({ id: 'editor.preview.open', message: 'Preview post' })}
                >
                    {isPreviewing ? <Loader2 className="size-5 animate-spin" /> : <Eye className="size-5" />}
                </IconButton>
            )}
            {onOpenHistory && (
                <IconButton
                    onClick={onOpenHistory}
                    size="sm"
                    disabled={isBusy}
                    rounded="full"
                    className="shrink-0"
                    aria-label={t({ id: 'editor.revisions.title', message: 'Revision history' })}
                    title={t({ id: 'editor.revisions.title', message: 'Revision history' })}
                >
                    <History className="size-5" />
                </IconButton>
            )}
            {onOpenSettings && (
                <IconButton
                    onClick={onOpenSettings}
                    size="sm"
                    rounded="full"
                    className="shrink-0"
                    aria-label={t({ id: 'editor.settings.title', message: 'Post settings' })}
                    title={t({ id: 'editor.settings.title', message: 'Post settings' })}
                    data-tour="post-settings"
                >
                    <SlidersHorizontal className="size-5" />
                </IconButton>
            )}
            {!isEdit && (
                <>
                    <FloatingBarDivider />
                    <button
                        type="button"
                        ref={saveButton}
                        onClick={onManualSave}
                        disabled={isBusy}
                        className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-content-secondary transition-colors hover:bg-surface-subtle hover:text-content disabled:opacity-50 md:min-h-9"
                        aria-label={t({ id: 'editor.actions.save_draft', message: 'Save draft' })}
                        title={t({ id: 'editor.actions.save_draft', message: 'Save draft' })}
                    >
                        <Save aria-hidden="true" className="size-4 md:hidden" />
                        <span className="hidden md:inline">
                            <Trans id="editor.actions.save_draft">Save draft</Trans>
                        </span>
                    </button>
                </>
            )}
            <div
                data-tour="post-autosave"
                className="order-first mb-1 flex w-full shrink-0 items-center justify-center gap-2 border-b border-line px-2 pb-1 text-xs md:order-none md:mb-0 md:w-auto md:border-0 md:px-1 md:pb-0"
            >
                <span className="sr-only" role="status">
                    {failure ? `${failureTitle}. ${failure.message}` : savedLabel()}
                </span>
                {failure ? (
                    <button
                        type="button"
                        ref={failureTrigger}
                        aria-expanded={detailsOpen}
                        onClick={() => setDetailsOpen(!detailsOpen)}
                        className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-1 font-semibold text-danger md:min-h-9"
                    >
                        <AlertTriangle aria-hidden="true" className="size-4" />
                        <span>{isBusy ? savedLabel() : failedLabel}</span>
                        {detailsOpen ? (
                            <ChevronUp aria-hidden="true" className="size-3" />
                        ) : (
                            <ChevronDown aria-hidden="true" className="size-3" />
                        )}
                    </button>
                ) : (
                    <>
                        <span className="inline-flex min-h-11 shrink-0 items-center gap-1.5 text-content-secondary md:min-h-9">
                            {isBusy ? (
                                <Loader2 aria-hidden="true" className="size-3 animate-spin" />
                            ) : (
                                <span aria-hidden="true" className="size-1.5 rounded-full bg-line-strong" />
                            )}
                            {savedLabel()}
                        </span>
                        {isConflict && onOpenConflict && (
                            <button
                                type="button"
                                onClick={onOpenConflict}
                                className="min-h-11 rounded-lg px-1 text-xs font-semibold text-action hover:underline md:min-h-9"
                            >
                                <Trans id="editor.conflict.review">Review conflict</Trans>
                            </button>
                        )}
                    </>
                )}
                {lastSaved &&
                    renderTime(lastSaved, t({ id: 'editor.feedback.server_saved', message: 'Server saved' }), true)}
            </div>
            <Button
                ref={submitButton}
                onClick={onSubmit}
                disabled={isBusy || isSubmitDisabled}
                variant="primary"
                className="min-h-11! shrink-0 !rounded-full max-[359px]:gap-1 max-[359px]:px-3 max-[359px]:text-xs"
                leftIcon={<Send className="size-4" />}
                data-tour="post-publish"
            >
                {actionLabel}
            </Button>
        </FloatingBottomBar>
    );
};

export default PostActions;
