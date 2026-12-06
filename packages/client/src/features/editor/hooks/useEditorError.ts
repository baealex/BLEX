import { useCallback } from 'react';
import { useLingui } from '@lingui/react/macro';
import { readEditorRequestError } from '../utils/requestError';

export function useEditorError() {
    const { t, i18n } = useLingui();
    return useCallback(
        (error: unknown, fallback: string) => {
            const failure = readEditorRequestError(error);
            if (failure.message) return failure.message;
            switch (failure.kind) {
                case 'network':
                    return t({
                        id: 'editor.feedback.network',
                        message: 'Could not connect to the server. Check your connection and try again.'
                    });
                case 'session':
                    return t({
                        id: 'editor.feedback.session',
                        message: 'Sign in again before retrying. Your edits are still on this page.'
                    });
                case 'permission':
                    return t({
                        id: 'editor.feedback.permission',
                        message: 'The request was not allowed. Check your sign-in and permissions before retrying.'
                    });
                case 'rate-limit':
                    return t({
                        id: 'editor.feedback.rate_limit',
                        message: 'Too many requests. Wait a moment and try again.'
                    });
                case 'not-found':
                    return t({
                        id: 'editor.feedback.not_found',
                        message:
                            'The post could not be found or accessed. Check the address and your sign-in before retrying.'
                    });
                case 'server':
                    return t({
                        id: 'editor.feedback.server',
                        message: 'The server could not complete the request. Try again in a moment.'
                    });
                default:
                    return i18n._({
                        id: 'editor.feedback.unknown',
                        message: '{reason} No further details are available. Your edits are still on this page.',
                        values: { reason: fallback }
                    });
            }
        },
        [t, i18n]
    );
}
