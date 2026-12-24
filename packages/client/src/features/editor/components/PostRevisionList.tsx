import { Plural, Trans, useLingui } from '@lingui/react/macro';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import { Button } from '~/ui/button';
import { AlertTriangle, ChevronRight, Clock, History, Loader2 } from '~/ui/icons';
import { cx } from '~/ui/lib/classnames';
import type { PostRevisionPage } from '~/lib/api/posts';
import { toast } from '~/utils/toast';
import { useRevisionText } from '../hooks/useRevisionText';
import { rejectionMessage } from '../utils/postRevisions';

interface PostRevisionListProps {
    list: UseInfiniteQueryResult<InfiniteData<PostRevisionPage>>;
    onSelect: (revisionId: number) => void;
}

const PostRevisionList = ({ list, onSelect }: PostRevisionListProps) => {
    const { t } = useLingui();
    const revisionText = useRevisionText();
    const pages = list.data?.pages ?? [];
    const revisions = pages.flatMap((page) => page.revisions);
    const totalCount = pages[pages.length - 1]?.pagination.totalCount ?? 0;
    const loadFailure = rejectionMessage(
        list.error,
        t({
            id: 'editor.revisions.error.load_list',
            message: 'Could not load revision history.'
        })
    );

    const loadMore = async () => {
        if (list.isFetchingNextPage) return;
        const { error, isFetchNextPageError } = await list.fetchNextPage();
        if (!isFetchNextPageError) return;
        toast.error(
            rejectionMessage(
                error,
                t({
                    id: 'editor.revisions.error.load_more',
                    message: 'Could not load more revision history.'
                })
            )
        );
    };

    return (
        <>
            <div className="min-h-0 flex-1 overflow-y-auto">
                {list.isPending ? (
                    <div className="flex h-full min-h-52 items-center justify-center" role="status">
                        <Loader2 className="h-5 w-5 animate-spin text-content-hint" />
                        <span className="sr-only">
                            <Trans id="editor.revisions.loading">Loading revision history</Trans>
                        </span>
                    </div>
                ) : !list.data ? (
                    <div className="flex h-full min-h-52 flex-col items-center justify-center gap-3 px-6 text-center">
                        <AlertTriangle className="h-8 w-8 text-danger" aria-hidden="true" />
                        <p className="text-sm text-content-secondary">{loadFailure}</p>
                        <Button size="sm" variant="secondary" onClick={() => void list.refetch()}>
                            <Trans id="common.retry">Try again</Trans>
                        </Button>
                    </div>
                ) : revisions.length === 0 ? (
                    <div className="flex h-full min-h-52 flex-col items-center justify-center gap-2 px-6 text-center">
                        <History className="h-8 w-8 text-content-hint" aria-hidden="true" />
                        <p className="text-sm font-medium text-content">
                            <Trans id="editor.revisions.empty">No revision history yet</Trans>
                        </p>
                        <p className="text-xs leading-relaxed text-content-secondary">
                            <Trans id="editor.revisions.empty_description">
                                When you edit a published post, the previous version will appear here.
                            </Trans>
                        </p>
                    </div>
                ) : (
                    <ul
                        className="divide-y divide-line-light"
                        aria-label={t({
                            id: 'editor.revisions.list_aria_label',
                            message: 'Revisions'
                        })}
                    >
                        {revisions.map((revision) => {
                            const { title, changeType, createdDate } = revisionText(revision);
                            return (
                                <li key={revision.id}>
                                    <button
                                        type="button"
                                        onClick={() => onSelect(revision.id)}
                                        className="flex min-h-24 w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-content"
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                                <span className="min-w-0 truncate text-sm font-semibold text-content">
                                                    {title}
                                                </span>
                                                <span className="shrink-0 rounded-full bg-line-light px-2 py-0.5 text-[0.6875rem] font-medium text-content-secondary">
                                                    {changeType}
                                                </span>
                                            </div>
                                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-content-secondary">
                                                {revision.contentExcerpt ||
                                                    t({
                                                        id: 'editor.revisions.no_content_preview',
                                                        message: 'No content preview'
                                                    })}
                                            </p>
                                            <span className="mt-2 flex items-center gap-1 text-[0.6875rem] text-content-hint">
                                                <Clock className="h-3 w-3" aria-hidden="true" />
                                                {createdDate}
                                            </span>
                                        </div>
                                        <ChevronRight
                                            aria-hidden="true"
                                            className="h-4 w-4 shrink-0 text-content-hint"
                                        />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            <footer className="border-t border-line bg-surface-subtle p-4">
                {list.hasNextPage && (
                    <Button
                        size="sm"
                        variant="ghost"
                        fullWidth
                        isLoading={list.isFetchingNextPage}
                        onClick={() => void loadMore()}
                    >
                        <Trans id="common.load_more">Load more</Trans>
                    </Button>
                )}
                <p className={cx('text-center text-xs text-content-secondary', list.hasNextPage && 'mt-2')}>
                    <Plural id="editor.revisions.total" value={totalCount} one="# revision" other="# revisions" />
                </p>
            </footer>
        </>
    );
};

export default PostRevisionList;
