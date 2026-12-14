import { useState, useEffect } from 'react';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import { logger } from '~/utils/logger';
import { Dialog } from '~/ui/dialog';
import { IconButton } from '~/ui/icon-button';
import { AlertTriangle, Clock, FileText, X } from '~/ui/icons';
import { DIM_OVERLAY_DEFAULT, ENTRANCE_DURATION } from '~/ui/design-tokens';
import { getDrafts, type DraftSummary } from '~/lib/api/posts';
import { cx } from '~/ui/lib/classnames';
import { getDocumentTimeZone, normalizeLocale } from '~/i18n/locale';
import { createDraftListLoader } from '../utils/draftListLoader';

interface DraftsPanelProps {
    isOpen: boolean;
    onClose: () => void;
    onSelectPost: (url: string) => void;
    currentDraftUrl?: string;
}

const DraftsPanel = ({ isOpen, onClose, onSelectPost, currentDraftUrl }: DraftsPanelProps) => {
    const { i18n, t } = useLingui();
    const [drafts, setDrafts] = useState<DraftSummary[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [hasError, setHasError] = useState(false);
    const [draftList] = useState(() =>
        createDraftListLoader(
            async () => {
                const { data } = await getDrafts();
                return data.status === 'DONE' && Array.isArray(data.body?.drafts) ? data.body.drafts : [];
            },
            (state) => {
                setIsLoading(state.status === 'loading');
                setHasError(state.status === 'error');
                if (state.status === 'loaded') setDrafts(state.drafts);
                if (state.status === 'error') {
                    logger.error('Failed to fetch drafts:', state.error);
                    setDrafts([]);
                }
            }
        )
    );

    const formatRelativeTime = (dateString: string): string => {
        const date = new Date(dateString);
        if (Number.isNaN(date.getTime())) return dateString;

        const diffMs = Date.now() - date.getTime();
        const diffMinutes = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);

        if (diffMinutes < 1) {
            return t({
                id: 'editor.drafts.time.just_now',
                message: 'Edited just now'
            });
        }
        if (diffMinutes < 60) {
            return i18n._({
                id: 'editor.drafts.time.minutes_ago',
                message: 'Edited {count, plural, one {# minute ago} other {# minutes ago}}',
                values: { count: diffMinutes }
            });
        }
        if (diffHours < 24) {
            return i18n._({
                id: 'editor.drafts.time.hours_ago',
                message: 'Edited {count, plural, one {# hour ago} other {# hours ago}}',
                values: { count: diffHours }
            });
        }
        if (diffDays < 7) {
            return i18n._({
                id: 'editor.drafts.time.days_ago',
                message: 'Edited {count, plural, one {# day ago} other {# days ago}}',
                values: { count: diffDays }
            });
        }

        const editedDate = new Intl.DateTimeFormat(normalizeLocale(i18n.locale), {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            timeZone: getDocumentTimeZone()
        }).format(date);
        return i18n._({
            id: 'editor.drafts.time.edited_date',
            message: 'Edited {date}',
            values: { date: editedDate }
        });
    };

    const formatFullDateTime = (dateString: string): string => {
        const date = new Date(dateString);
        if (Number.isNaN(date.getTime())) return dateString;
        return new Intl.DateTimeFormat(normalizeLocale(i18n.locale), {
            dateStyle: 'long',
            timeStyle: 'short',
            timeZone: getDocumentTimeZone()
        }).format(date);
    };

    useEffect(() => {
        if (!isOpen) return;
        void draftList.load();
        return draftList.cancel;
    }, [isOpen, draftList]);

    return (
        <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <Dialog.Portal>
                <Dialog.Overlay
                    className={`fixed inset-0 ${DIM_OVERLAY_DEFAULT} z-40 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0`}
                />

                <Dialog.Content
                    className={cx(
                        'fixed inset-y-0 left-0 z-50 w-full sm:w-[480px] bg-surface shadow-2xl flex flex-col focus:outline-none',
                        'data-[state=open]:animate-in data-[state=closed]:animate-out',
                        'data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left',
                        `${ENTRANCE_DURATION} ease-in-out`
                    )}
                >
                    <div className="flex items-center justify-between p-5 border-b border-line">
                        <Dialog.Title className="text-lg font-semibold text-content">
                            <Trans id="editor.drafts.title">Drafts</Trans>
                        </Dialog.Title>
                        <Dialog.Close asChild>
                            <IconButton
                                aria-label={t({
                                    id: 'common.close',
                                    message: 'Close'
                                })}
                            >
                                <X className="w-5 h-5" />
                            </IconButton>
                        </Dialog.Close>
                    </div>

                    <div className="flex-1 overflow-y-auto">
                        {isLoading ? (
                            <div className="flex items-center justify-center flex-1 min-h-[200px]">
                                <div className="w-6 h-6 border-2 border-line border-t-content-secondary rounded-full animate-spin" />
                            </div>
                        ) : hasError ? (
                            <div className="flex flex-col items-center justify-center flex-1 min-h-[200px] text-content-secondary px-6">
                                <AlertTriangle className="w-12 h-12 mb-3 text-content-hint" />
                                <p className="text-sm mb-3">
                                    <Trans id="editor.drafts.error.load">Could not load drafts</Trans>
                                </p>
                                <button
                                    type="button"
                                    onClick={draftList.load}
                                    className="text-sm text-content hover:text-content font-medium"
                                >
                                    <Trans id="common.retry">Try again</Trans>
                                </button>
                            </div>
                        ) : drafts.length === 0 ? (
                            <div className="flex flex-col items-center justify-center flex-1 min-h-[200px] text-content-secondary">
                                <FileText className="w-12 h-12 mb-3 text-content-hint" />
                                <p className="text-sm">
                                    <Trans id="editor.drafts.empty">No saved drafts</Trans>
                                </p>
                            </div>
                        ) : (
                            <div className="divide-y divide-line-light">
                                {drafts.map((draft) => (
                                    <button
                                        type="button"
                                        key={draft.url}
                                        onClick={() => onSelectPost(draft.url)}
                                        className={cx(
                                            'w-full text-left p-4 hover:bg-surface-subtle transition-colors',
                                            draft.url === currentDraftUrl &&
                                                'bg-surface-subtle border-l-4 border-line-strong'
                                        )}
                                    >
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="flex-1 min-w-0">
                                                <h3 className="text-sm font-medium text-content truncate mb-1">
                                                    {draft.title ||
                                                        t({
                                                            id: 'editor.common.untitled',
                                                            message: 'Untitled'
                                                        })}
                                                </h3>
                                                <p className="text-xs text-content-hint flex items-center gap-1">
                                                    <Clock className="w-3 h-3" />
                                                    <span title={formatFullDateTime(draft.updatedAt)}>
                                                        {formatRelativeTime(draft.updatedAt)}
                                                    </span>
                                                </p>
                                            </div>
                                            {draft.url === currentDraftUrl && (
                                                <div className="flex-shrink-0">
                                                    <div className="w-2 h-2 bg-action rounded-full" />
                                                </div>
                                            )}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="p-4 border-t border-line bg-surface-subtle">
                        <p className="text-xs text-content-secondary text-center">
                            <Plural id="editor.drafts.total" value={drafts.length} one="# draft" other="# drafts" />
                        </p>
                    </div>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

export default DraftsPanel;
