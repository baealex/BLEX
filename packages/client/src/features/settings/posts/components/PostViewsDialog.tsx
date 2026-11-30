import { Trans, useLingui } from '@lingui/react/macro';
import { useQuery } from '@tanstack/react-query';
import { VisitStatsPanel } from '~/features/posts/visit-stats';
import { Button, Modal } from '~/components/shared';
import { getPostViews } from '~/lib/api/posts';

interface PostViewsDialogProps {
    username: string;
    postUrl: string;
    postTitle: string;
    onClose: () => void;
}

/** A post's views. It opens from the post's own card, so its title is there only for screen readers. */
export const PostViewsDialog = ({ username, postUrl, postTitle, onClose }: PostViewsDialogProps) => {
    const { t } = useLingui();
    const views = useQuery({
        queryKey: ['post-views', username, postUrl],
        queryFn: async ({ signal }) => {
            const { data } = await getPostViews(username, postUrl, signal);
            if (data.status === 'ERROR') {
                throw new Error(data.errorMessage);
            }
            return data.body.visits;
        }
    });

    return (
        <Modal
            isOpen
            onClose={onClose}
            title={t({
                id: 'settings.posts.views.title',
                message: 'View stats'
            })}
            maxWidth="lg"
        >
            <Modal.Body>
                <p className="sr-only">{postTitle}</p>
                {views.isPending && (
                    <p role="status" className="text-sm text-content-secondary">
                        <Trans id="common.loading">Loading</Trans>
                    </p>
                )}
                {views.isError && (
                    <div className="space-y-2">
                        <p role="alert" className="text-sm text-danger">
                            <Trans id="settings.posts.views.load_failed">Could not load views.</Trans>
                        </p>
                        <Button density="compact" size="sm" variant="secondary" onClick={() => void views.refetch()}>
                            <Trans id="common.retry">Try again</Trans>
                        </Button>
                    </div>
                )}
                {views.data && (
                    <VisitStatsPanel
                        visits={views.data}
                        emptyText={t({
                            id: 'settings.posts.views.empty',
                            message: 'No views yet.'
                        })}
                    />
                )}
            </Modal.Body>
        </Modal>
    );
};
