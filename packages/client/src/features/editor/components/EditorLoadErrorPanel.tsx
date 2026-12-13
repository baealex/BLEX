import { Trans } from '@lingui/react/macro';
import { Button } from '~/components/shared';

export type EditorLoadFailureReason = 'temporary' | 'session' | 'not-found';

interface EditorLoadErrorPanelProps {
    editor: 'draft' | 'post';
    reason: EditorLoadFailureReason;
    onRetry: () => void;
}

const signIn = () => {
    const { pathname, search } = window.location;
    window.location.assign(`/login?next=${encodeURIComponent(`${pathname}${search}`)}`);
};

const EditorLoadErrorPanel = ({ editor, reason, onRetry }: EditorLoadErrorPanelProps) => {
    const title =
        reason === 'not-found' ? (
            editor === 'draft' ? (
                <Trans id="editor.load_error.draft.not_found_title">This draft can't be found</Trans>
            ) : (
                <Trans id="editor.load_error.post.not_found_title">This post can't be found</Trans>
            )
        ) : reason === 'session' ? (
            <Trans id="editor.load_error.session_title">Your session has expired</Trans>
        ) : editor === 'draft' ? (
            <Trans id="editor.load_error.draft.title">Could not load the draft</Trans>
        ) : (
            <Trans id="editor.load_error.post.title">Could not load the post</Trans>
        );

    const description =
        reason === 'not-found' ? (
            editor === 'draft' ? (
                <Trans id="editor.load_error.draft.not_found_description">
                    It may have been deleted or already published.
                </Trans>
            ) : (
                <Trans id="editor.load_error.post.not_found_description">
                    It may have been deleted or moved to another URL.
                </Trans>
            )
        ) : reason === 'session' ? (
            <Trans id="editor.load_error.session_description">
                Your saved content is still safe. Sign in again to come back to this page.
            </Trans>
        ) : (
            <Trans id="editor.load_error.temporary_description">
                Your saved content is still safe. Check your connection and try again.
            </Trans>
        );

    return (
        <div className="flex items-center justify-center py-32">
            <div role="alert" className="w-full max-w-md space-y-4 text-center">
                <div className="space-y-2">
                    <h2 className="text-lg font-semibold text-content">{title}</h2>
                    <p className="text-balance break-keep text-sm leading-relaxed text-content-secondary">
                        {description}
                    </p>
                </div>
                <div className="flex flex-col items-center justify-center gap-2 sm:flex-row">
                    {reason === 'session' && (
                        <Button onClick={signIn} density="compact" className="w-full sm:w-auto">
                            <Trans id="editor.load_error.sign_in">Sign in</Trans>
                        </Button>
                    )}
                    {reason === 'temporary' && (
                        <Button onClick={onRetry} density="compact" className="w-full sm:w-auto">
                            <Trans id="editor.load_error.retry">Load again</Trans>
                        </Button>
                    )}
                    <a
                        href={editor === 'draft' ? '/settings/posts?tab=drafts' : '/settings/posts'}
                        className="inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-medium text-content-secondary transition-colors duration-150 hover:bg-surface-subtle hover:text-content"
                    >
                        {editor === 'draft' ? (
                            <Trans id="editor.load_error.draft_list">View drafts</Trans>
                        ) : (
                            <Trans id="editor.load_error.post_list">View posts</Trans>
                        )}
                    </a>
                </div>
            </div>
        </div>
    );
};

export default EditorLoadErrorPanel;
