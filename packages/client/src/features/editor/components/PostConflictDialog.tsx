import { useRef, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { Button } from '~/ui/button';
import { Dialog } from '~/ui/dialog';
import { IconButton } from '~/ui/icon-button';
import { X } from '~/ui/icons';
import { getDocumentTimeZone, normalizeLocale } from '~/i18n/locale';
import {
    conflictTextPreview,
    plainTextFromHtml,
    type EditorConflictSnapshot,
    type VersionedEditorCopy
} from '../utils/saveConflict';

interface PostConflictDialogProps {
    isOpen: boolean;
    current: EditorConflictSnapshot;
    saved: VersionedEditorCopy | null;
    isSaving?: boolean;
    onClose: () => void;
    onOverwrite: () => void | Promise<void>;
    onLoadSaved: () => void;
}

const PostConflictDialog = ({
    isOpen,
    current,
    saved,
    isSaving = false,
    onClose,
    onOverwrite,
    onLoadSaved
}: PostConflictDialogProps) => {
    const { i18n, t } = useLingui();
    const [copyResult, setCopyResult] = useState<'success' | 'failure' | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    if (!saved) return null;

    const preview = conflictTextPreview(saved.snapshot, current);
    const savedDate = new Date(saved.updatedDate);
    const savedAt = Number.isFinite(savedDate.getTime())
        ? new Intl.DateTimeFormat(normalizeLocale(i18n.locale), {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: getDocumentTimeZone()
          }).format(savedDate)
        : saved.updatedDate;
    const savedText =
        preview.kind === 'title'
            ? i18n._({ id: 'editor.conflict.title_value', message: 'Title: {title}', values: { title: preview.saved } })
            : preview.kind === 'settings'
              ? t({ id: 'editor.conflict.saved_settings', message: 'Other saved settings differ.' })
              : preview.saved;
    const screenText =
        preview.kind === 'title'
            ? i18n._({
                  id: 'editor.conflict.title_value',
                  message: 'Title: {title}',
                  values: { title: preview.screen }
              })
            : preview.kind === 'settings'
              ? t({ id: 'editor.conflict.screen_settings', message: 'Other settings on this screen differ.' })
              : preview.screen;

    const copyContent = async () => {
        try {
            const text = plainTextFromHtml(current.content);
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const area = document.createElement('textarea');
                area.value = text;
                area.setAttribute('readonly', '');
                area.style.position = 'fixed';
                area.style.opacity = '0';
                document.body.append(area);
                area.select();
                const copied = document.execCommand('copy');
                area.remove();
                if (!copied) throw new Error('Clipboard unavailable');
            }
            setCopyResult('success');
        } catch {
            setCopyResult('failure');
        }
    };

    return (
        <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-70 dim-overlay-default" />
                <Dialog.Content
                    ref={contentRef}
                    onOpenAutoFocus={(event) => {
                        event.preventDefault();
                        contentRef.current?.focus();
                    }}
                    className="fixed inset-0 z-80 flex h-dvh flex-col overflow-hidden bg-surface text-content outline-none sm:inset-auto sm:left-1/2 sm:top-1/2 sm:h-auto sm:max-h-[min(720px,calc(100dvh-64px))] sm:w-[min(640px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:border sm:border-line sm:shadow-subtle"
                >
                    <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5 sm:py-4">
                        <Dialog.Title className="pt-1 text-base font-semibold sm:text-lg">
                            <Trans id="editor.conflict.title">This post was changed somewhere else</Trans>
                        </Dialog.Title>
                        <Dialog.Close asChild>
                            <IconButton
                                aria-label={t({ id: 'editor.conflict.close', message: 'Close conflict details' })}
                                size="sm"
                            >
                                <X aria-hidden="true" className="size-5" />
                            </IconButton>
                        </Dialog.Close>
                    </header>
                    <div className="grid gap-3 overflow-y-auto p-4 sm:grid-cols-2 sm:p-5">
                        <section className="min-w-0 rounded-xl border border-line bg-surface-subtle p-3">
                            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                                <h3 className="text-sm font-semibold text-content">
                                    <Trans id="editor.conflict.saved_version">Saved version</Trans>
                                </h3>
                                <time className="text-xs text-content-hint" dateTime={saved.updatedDate}>
                                    {savedAt}
                                </time>
                            </div>
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-content-secondary">
                                {savedText || t({ id: 'editor.conflict.empty_body', message: 'No body text.' })}
                            </p>
                        </section>
                        <section className="min-w-0 rounded-xl border border-line bg-surface-subtle p-3">
                            <h3 className="mb-2 text-sm font-semibold text-content">
                                <Trans id="editor.conflict.this_screen">This screen</Trans>
                            </h3>
                            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-content-secondary">
                                {screenText || t({ id: 'editor.conflict.empty_body', message: 'No body text.' })}
                            </p>
                        </section>
                    </div>
                    <footer className="flex shrink-0 flex-col gap-2 border-t border-line bg-surface-elevated p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end sm:px-5">
                        <Button variant="ghost" onClick={copyContent} disabled={isSaving} className="sm:mr-auto">
                            <Trans id="editor.conflict.copy">Copy this body text</Trans>
                        </Button>
                        {copyResult && (
                            <p role="status" className="text-xs text-content-secondary sm:mr-auto">
                                {copyResult === 'success' ? (
                                    <Trans id="editor.conflict.copy_success">
                                        The body text was copied. The title and settings were not.
                                    </Trans>
                                ) : (
                                    <Trans id="editor.conflict.copy_failure">Could not copy the body text.</Trans>
                                )}
                            </p>
                        )}
                        <Button variant="secondary" onClick={onLoadSaved} disabled={isSaving}>
                            <Trans id="editor.conflict.load_saved">Load saved version</Trans>
                        </Button>
                        <Button variant="primary" onClick={onOverwrite} isLoading={isSaving}>
                            <Trans id="editor.conflict.overwrite">Save this screen</Trans>
                        </Button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

export default PostConflictDialog;
