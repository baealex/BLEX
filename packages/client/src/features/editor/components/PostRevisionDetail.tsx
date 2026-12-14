import { useEffect, useEffectEvent, useState } from 'react';
import { Trans, useLingui } from '@lingui/react/macro';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '~/ui/button';
import { AlertTriangle, Loader2, RotateCcw, Trash2 } from '~/ui/icons';
import { deletePostRevision, getPostRevision, restorePostRevision } from '~/lib/api/posts';
import { toast } from '~/utils/toast';
import { useRevisionText } from '../hooks/useRevisionText';
import { acceptedBody, rejectionMessage, revisionQueryOptions } from '../utils/postRevisions';

interface PostRevisionDetailProps {
    username: string;
    postUrl: string;
    revisionId: number;
    expectedUpdatedDate: string;
    serverUpdatedDate: string;
    onBack: () => void;
    onDeleted: () => void;
    onRestored: () => void;
}

const PostRevisionDetail = ({
    username,
    postUrl,
    revisionId,
    expectedUpdatedDate,
    serverUpdatedDate,
    onBack,
    onDeleted,
    onRestored
}: PostRevisionDetailProps) => {
    const { t } = useLingui();
    const revisionText = useRevisionText();
    const [confirming, setConfirming] = useState<'delete' | 'restore' | null>(null);
    const detail = useQuery({
        ...revisionQueryOptions,
        queryKey: ['post-revision', username, postUrl, revisionId],
        queryFn: async ({ signal }) => {
            const { data } = await getPostRevision(username, postUrl, revisionId, signal);
            return acceptedBody(data).revision;
        }
    });
    const revision = detail.data;
    const { title, changeType, createdDate } = revision ? revisionText(revision) : {};
    const hasVersionConflict = Boolean(
        serverUpdatedDate && expectedUpdatedDate && serverUpdatedDate !== expectedUpdatedDate
    );

    const returnWithError = useEffectEvent((error: Error) => {
        toast.error(
            rejectionMessage(
                error,
                t({
                    id: 'editor.revisions.error.load_detail',
                    message: 'Could not load the revision.'
                })
            )
        );
        onBack();
    });
    useEffect(() => {
        if (detail.error) returnWithError(detail.error);
    }, [detail.error]);

    const remove = useMutation({
        networkMode: 'always',
        mutationFn: async () => acceptedBody((await deletePostRevision(username, postUrl, revisionId)).data),
        onSuccess: () => {
            toast.success(
                t({
                    id: 'editor.revisions.success.deleted',
                    message: 'Revision deleted.'
                })
            );
            onDeleted();
        },
        onError: (error) =>
            toast.error(
                rejectionMessage(
                    error,
                    t({
                        id: 'editor.revisions.error.delete',
                        message: 'Could not delete the revision.'
                    })
                )
            )
    });

    const restore = useMutation({
        networkMode: 'always',
        mutationFn: async () =>
            acceptedBody((await restorePostRevision(username, postUrl, revisionId, expectedUpdatedDate)).data),
        onSuccess: ({ restored }) => {
            if (!restored) {
                toast.info(
                    t({
                        id: 'editor.revisions.info.already_current',
                        message: 'The current post already matches this revision.'
                    })
                );
                setConfirming(null);
                return;
            }
            toast.success(
                t({
                    id: 'editor.revisions.success.restored',
                    message: 'Revision restored.'
                })
            );
            onRestored();
        },
        onError: (error) =>
            toast.error(
                rejectionMessage(
                    error,
                    t({
                        id: 'editor.revisions.error.restore',
                        message: 'Could not restore the revision.'
                    })
                )
            )
    });

    return (
        <>
            <div className="min-h-0 flex-1 overflow-y-auto bg-surface p-5">
                {detail.isPending ? (
                    <div className="flex min-h-52 items-center justify-center" role="status">
                        <Loader2 className="h-5 w-5 animate-spin text-content-hint" />
                        <span className="sr-only">
                            <Trans id="editor.revisions.loading_detail">Loading revision</Trans>
                        </span>
                    </div>
                ) : revision ? (
                    <article>
                        <div className="border-b border-line pb-4">
                            <p className="text-xs text-content-hint">
                                {createdDate} · {changeType}
                            </p>
                            <h3 className="mt-2 break-words text-xl font-bold text-content">{title}</h3>
                            {revision.subtitle && (
                                <p className="mt-2 break-words text-sm text-content-secondary">{revision.subtitle}</p>
                            )}
                            {revision.tags.length > 0 && (
                                <ul
                                    className="mt-3 flex flex-wrap gap-1.5"
                                    aria-label={t({
                                        id: 'editor.revisions.tags_aria_label',
                                        message: 'Revision tags'
                                    })}
                                >
                                    {revision.tags.map((tag) => (
                                        <li
                                            key={tag}
                                            className="rounded-full bg-surface-subtle px-2.5 py-1 text-xs text-content-secondary"
                                        >
                                            #{tag}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>

                        {revision.description && (
                            <section className="border-b border-line py-4">
                                <h4 className="text-xs font-semibold uppercase tracking-wide text-content-hint">
                                    <Trans id="editor.fields.description">Description</Trans>
                                </h4>
                                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-content-secondary">
                                    {revision.description}
                                </p>
                            </section>
                        )}

                        <section className="py-4">
                            <h4 className="text-xs font-semibold uppercase tracking-wide text-content-hint">
                                <Trans id="editor.fields.content">Content</Trans>
                            </h4>
                            <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-[2] text-content">
                                {revision.contentText ||
                                    t({
                                        id: 'editor.revisions.no_content',
                                        message: 'No content in this revision.'
                                    })}
                            </p>
                        </section>

                        {!revision.canRestore && (
                            <div className="flex gap-2 rounded-xl border border-line bg-surface-subtle p-3 text-sm text-content-secondary">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                                <p>
                                    <Trans id="editor.revisions.legacy_read_only">
                                        Legacy revisions are read-only because their original format cannot be verified.
                                    </Trans>
                                </p>
                            </div>
                        )}
                    </article>
                ) : null}
            </div>

            {revision && (
                <footer className="border-t border-line bg-surface-elevated p-4">
                    {hasVersionConflict && (
                        <div
                            className="mb-3 flex gap-2 rounded-xl border border-danger/30 bg-danger-surface p-3 text-sm text-danger"
                            role="alert"
                        >
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <p>
                                <Trans id="editor.revisions.version_conflict">
                                    The post changed after you opened this page. Refresh before restoring.
                                </Trans>
                            </p>
                        </div>
                    )}
                    {confirming === 'delete' && (
                        <div className="mb-3 rounded-xl border border-danger/30 bg-danger-surface p-3 text-sm leading-relaxed text-danger">
                            <strong>
                                <Trans id="editor.revisions.confirm_delete_title">
                                    Delete the revision “{title}
                                    ”?
                                </Trans>
                            </strong>
                            <p className="mt-1">
                                <Trans id="editor.revisions.confirm_delete_description">
                                    Deleted revisions cannot be recovered. The current post will not change.
                                </Trans>
                            </p>
                        </div>
                    )}
                    {confirming === 'restore' && (
                        <div className="mb-3 rounded-xl border border-line bg-surface-subtle p-3 text-sm leading-relaxed text-content-secondary">
                            <strong className="text-content">
                                <Trans id="editor.revisions.confirm_restore_title">
                                    Restore the revision “{title}
                                    ”?
                                </Trans>
                            </strong>
                            <p className="mt-1">
                                <Trans id="editor.revisions.confirm_restore_description">
                                    The title, subtitle, description, content, and tags will be restored from this
                                    revision. The current content will be saved as a revision, while the cover, series,
                                    URL, publication, visibility, and comment settings stay as they are.
                                </Trans>
                            </p>
                        </div>
                    )}
                    <div className="flex items-center justify-end gap-2">
                        {confirming === 'delete' ? (
                            <>
                                <Button
                                    variant="secondary"
                                    size="md"
                                    disabled={remove.isPending}
                                    onClick={() => setConfirming(null)}
                                >
                                    <Trans id="common.cancel">Cancel</Trans>
                                </Button>
                                <Button
                                    variant="danger-solid"
                                    size="md"
                                    isLoading={remove.isPending}
                                    leftIcon={<Trash2 className="h-4 w-4" />}
                                    onClick={() => remove.mutate()}
                                >
                                    <Trans id="common.delete">Delete</Trans>
                                </Button>
                            </>
                        ) : confirming === 'restore' ? (
                            <>
                                <Button
                                    variant="secondary"
                                    size="md"
                                    disabled={restore.isPending}
                                    onClick={() => setConfirming(null)}
                                >
                                    <Trans id="common.cancel">Cancel</Trans>
                                </Button>
                                <Button
                                    size="md"
                                    isLoading={restore.isPending}
                                    disabled={!revision.canRestore || hasVersionConflict}
                                    leftIcon={<RotateCcw className="h-4 w-4" />}
                                    onClick={() => restore.mutate()}
                                >
                                    <Trans id="editor.revisions.restore">Restore</Trans>
                                </Button>
                            </>
                        ) : (
                            <>
                                <Button
                                    variant="danger"
                                    size="md"
                                    leftIcon={<Trash2 className="h-4 w-4" />}
                                    onClick={() => setConfirming('delete')}
                                >
                                    <Trans id="common.delete">Delete</Trans>
                                </Button>
                                <Button
                                    size="md"
                                    disabled={!revision.canRestore || hasVersionConflict}
                                    leftIcon={<RotateCcw className="h-4 w-4" />}
                                    onClick={() => setConfirming('restore')}
                                >
                                    <Trans id="editor.revisions.restore_this">Restore this revision</Trans>
                                </Button>
                            </>
                        )}
                    </div>
                </footer>
            )}
        </>
    );
};

export default PostRevisionDetail;
