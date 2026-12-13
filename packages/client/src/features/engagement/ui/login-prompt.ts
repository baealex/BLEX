import type { EngagementTarget } from './pending-engagement.js';

const loginPromptActions = ['login', 'like', 'comment', 'reply', 'subscribe'] as const;

export type LoginPromptAction = (typeof loginPromptActions)[number];

export function isLoginPromptAction(value: string): value is LoginPromptAction {
    return (loginPromptActions as readonly string[]).includes(value);
}

export function loginPromptProps(returnTo: string, action: LoginPromptAction, intentTarget?: EngagementTarget) {
    const url = new URL(returnTo, 'https://blex.invalid');
    const next = `${url.pathname}${url.search}${url.hash}`;
    return {
        href: `/login?next=${encodeURIComponent(next)}`,
        'data-blex-login-prompt': action,
        'data-blex-login-next': next,
        'data-blex-login-target-kind': intentTarget?.kind,
        'data-blex-login-target-username': intentTarget?.username,
        'data-blex-login-target-slug': intentTarget?.kind === 'post' ? intentTarget.slug : undefined
    };
}
