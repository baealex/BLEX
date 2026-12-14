import { useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog } from '~/ui/dialog';
import { IconButton } from '~/ui/icon-button';
import { ArrowLeft, History, X } from '~/ui/icons';
import { DIM_OVERLAY_DEFAULT, ENTRANCE_DURATION } from '~/ui/design-tokens';
import { cx } from '~/ui/lib/classnames';
import { getPostRevisions } from '~/lib/api/posts';
import { acceptedBody, revisionQueryOptions } from '../utils/postRevisions';
import PostRevisionDetail from './PostRevisionDetail';
import PostRevisionList from './PostRevisionList';

interface RevisionHistoryProps {
    username: string;
    postUrl: string;
    expectedUpdatedDate: string;
    onClose: () => void;
    onRestored: () => void;
}

interface PostRevisionDialogProps extends RevisionHistoryProps {
    isOpen: boolean;
    returnFocusTo?: HTMLButtonElement | null;
}

const RevisionHistory = ({ username, postUrl, expectedUpdatedDate, onClose, onRestored }: RevisionHistoryProps) => {
    const { t } = useLingui();
    const queryClient = useQueryClient();
    const [revisionId, setRevisionId] = useState<number | null>(null);
    const queryKey = ['post-revisions', username, postUrl];
    const list = useInfiniteQuery({
        ...revisionQueryOptions,
        queryKey,
        initialPageParam: 1,
        queryFn: async ({ pageParam, signal }) =>
            acceptedBody((await getPostRevisions(username, postUrl, pageParam, signal)).data),
        getNextPageParam: ({ pagination }) => (pagination.page < pagination.lastPage ? pagination.page + 1 : undefined)
    });
    const pages = list.data?.pages ?? [];

    return (
        <>
            <header className="flex items-start justify-between gap-3 border-b border-line bg-surface-elevated p-5">
                <div className="flex min-w-0 items-start gap-2">
                    {revisionId !== null && (
                        <IconButton
                            size="sm"
                            aria-label={t({
                                id: 'editor.revisions.back_to_list',
                                message: 'Back to revision history'
                            })}
                            title={t({
                                id: 'editor.revisions.back_to_list',
                                message: 'Back to revision history'
                            })}
                            onClick={() => setRevisionId(null)}
                        >
                            <ArrowLeft className="h-5 w-5" />
                        </IconButton>
                    )}
                    <div className="min-w-0 pt-1.5">
                        <div className="flex items-center gap-2">
                            {revisionId === null && (
                                <History aria-hidden="true" className="h-5 w-5 shrink-0 text-content-hint" />
                            )}
                            <Dialog.Title className="truncate text-lg font-semibold text-content">
                                {revisionId !== null ? (
                                    <Trans id="editor.revisions.detail_title">Revision details</Trans>
                                ) : (
                                    <Trans id="editor.revisions.title">Revision history</Trans>
                                )}
                            </Dialog.Title>
                        </div>
                        <Dialog.Description className="mt-1 text-xs leading-relaxed text-content-secondary">
                            {revisionId !== null ? (
                                <Trans id="editor.revisions.detail_description">
                                    Review, restore, or delete this saved revision
                                </Trans>
                            ) : (
                                <Trans id="editor.revisions.description">
                                    Review snapshots saved before each content edit
                                </Trans>
                            )}
                        </Dialog.Description>
                    </div>
                </div>
                <IconButton
                    size="sm"
                    aria-label={t({
                        id: 'editor.revisions.close',
                        message: 'Close revision history'
                    })}
                    title={t({
                        id: 'editor.revisions.close',
                        message: 'Close revision history'
                    })}
                    onClick={onClose}
                >
                    <X className="h-5 w-5" />
                </IconButton>
            </header>

            {revisionId === null ? (
                <PostRevisionList list={list} onSelect={setRevisionId} />
            ) : (
                <PostRevisionDetail
                    username={username}
                    postUrl={postUrl}
                    revisionId={revisionId}
                    expectedUpdatedDate={expectedUpdatedDate}
                    serverUpdatedDate={pages[pages.length - 1]?.currentUpdatedDate ?? ''}
                    onBack={() => setRevisionId(null)}
                    onDeleted={() => {
                        setRevisionId(null);
                        void queryClient.resetQueries({ queryKey });
                    }}
                    onRestored={onRestored}
                />
            )}
        </>
    );
};

const PostRevisionDialog = ({ isOpen, returnFocusTo, ...history }: PostRevisionDialogProps) => {
    const { onClose } = history;
    return (
        <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
            <Dialog.Portal>
                <Dialog.Overlay
                    className={`fixed inset-0 ${DIM_OVERLAY_DEFAULT} z-[70] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0`}
                />
                <Dialog.Content
                    onEscapeKeyDown={(event) => {
                        event.preventDefault();
                        onClose();
                    }}
                    onCloseAutoFocus={(event) => {
                        if (!returnFocusTo?.isConnected) return;
                        event.preventDefault();
                        returnFocusTo.focus({ preventScroll: true });
                    }}
                    className={cx(
                        'fixed inset-y-0 left-0 z-[80] flex w-full flex-col bg-surface shadow-2xl focus:outline-none sm:w-[520px]',
                        'data-[state=open]:animate-in data-[state=closed]:animate-out',
                        'data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left',
                        `${ENTRANCE_DURATION} ease-in-out`
                    )}
                >
                    <RevisionHistory {...history} />
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
};

export default PostRevisionDialog;
