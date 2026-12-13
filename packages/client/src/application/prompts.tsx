import { type ComponentType, useEffect, useSyncExternalStore } from 'react';
import type { AuthDialogProps } from '../features/auth/ui/auth-dialog.js';
import { isLoginPromptAction, type LoginPromptAction } from '../features/engagement/ui/login-prompt.js';
import {
    clearPendingEngagement,
    savePendingEngagement,
    type EngagementTarget
} from '../features/engagement/ui/pending-engagement.js';
import type { TelegramHintProps } from '../features/engagement/ui/telegram-hint.js';
import type { SubscriptionConfirmationProps } from '../features/engagement/ui/subscription-confirmation.js';
import { readToaster, subscribeToaster } from './toaster.js';

interface OpenPrompts {
    login: {
        Dialog: ComponentType<AuthDialogProps>;
        action: LoginPromptAction;
        next: string;
        intentTarget: EngagementTarget | null;
    } | null;
    hint: { Hint: ComponentType<TelegramHintProps>; raised: boolean } | null;
    confirmation: {
        Confirmation: ComponentType<SubscriptionConfirmationProps>;
        username: string;
        raised: boolean;
    } | null;
}

const closed: OpenPrompts = { login: null, hint: null, confirmation: null };
const listeners = new Set<() => void>();
let open = closed;
let loginRequest = 0;
let hintRequest = 0;
let confirmationRequest = 0;

function update(next: Partial<OpenPrompts>): void {
    open = { ...open, ...next };
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

const closeLogin = () => {
    clearPendingEngagement();
    update({ login: null });
};
const closeHint = () => update({ hint: null });
const closeConfirmation = () => update({ confirmation: null });

function closePrompts(): void {
    loginRequest += 1;
    hintRequest += 1;
    confirmationRequest += 1;
    update(closed);
}

export function openLoginPromptFrom(anchor: HTMLAnchorElement, trustedActivation: boolean): boolean {
    const action = anchor.getAttribute('data-blex-login-prompt');
    const next = anchor.getAttribute('data-blex-login-next');
    if (!next || !action || !isLoginPromptAction(action)) return false;
    const targetKind = anchor.getAttribute('data-blex-login-target-kind');
    const username = anchor.getAttribute('data-blex-login-target-username');
    const slug = anchor.getAttribute('data-blex-login-target-slug');
    let intentTarget: EngagementTarget | null = null;
    if (action === 'subscribe' && targetKind === 'author' && username) {
        intentTarget = { kind: 'author', username };
    } else if (action === 'like' && targetKind === 'post' && username && slug) {
        intentTarget = { kind: 'post', username, slug };
    }
    if (trustedActivation && action === 'subscribe' && intentTarget?.kind === 'author') {
        savePendingEngagement({ action, target: intentTarget, returnTo: next });
    } else if (trustedActivation && action === 'like' && intentTarget?.kind === 'post') {
        savePendingEngagement({ action, target: intentTarget, returnTo: next });
    } else {
        clearPendingEngagement();
    }
    const request = ++loginRequest;
    const menu = anchor.closest('dialog');
    if (menu?.open) menu.close();
    void import('../features/auth/ui/auth-dialog.js').then(
        ({ AuthDialog }) => {
            if (request === loginRequest) update({ login: { Dialog: AuthDialog, action, next, intentTarget } });
        },
        () => {
            if (request === loginRequest) window.location.assign(anchor.href);
        }
    );
    return true;
}

export async function offerTelegramHint(): Promise<boolean> {
    if (!/(?:^|; )blex_telegram_hint=/.test(document.cookie)) return false;
    const request = ++hintRequest;
    try {
        const { TelegramHint, claimTelegramHint } = await import('../features/engagement/ui/telegram-hint.js');
        if (request !== hintRequest || !claimTelegramHint()) return false;
        update({ hint: { Hint: TelegramHint, raised: document.querySelector('.post-action-dock') !== null } });
        return true;
    } catch {
        return false;
    }
}

export function offerSubscriptionConfirmation(username: string, raised: boolean): void {
    const request = ++confirmationRequest;
    void import('../features/engagement/ui/subscription-confirmation.js').then(
        ({ SubscriptionConfirmation }) => {
            if (request === confirmationRequest)
                update({ confirmation: { Confirmation: SubscriptionConfirmation, username, raised } });
        },
        () => undefined
    );
}

export function ApplicationPrompts() {
    const { login, hint, confirmation } = useSyncExternalStore(
        subscribe,
        () => open,
        () => closed
    );
    const toaster = useSyncExternalStore(subscribeToaster, readToaster, () => null);

    useEffect(() => {
        document.addEventListener('blex:before-page-change', closePrompts);
        return () => document.removeEventListener('blex:before-page-change', closePrompts);
    }, []);

    return (
        <>
            {login && (
                <login.Dialog
                    key={`${login.action}:${login.next}:${login.intentTarget?.kind}:${login.intentTarget?.username}:${login.intentTarget?.kind === 'post' ? login.intentTarget.slug : ''}`}
                    action={login.action}
                    next={login.next}
                    intentTarget={login.intentTarget}
                    onClose={closeLogin}
                />
            )}
            {hint && <hint.Hint raised={hint.raised} onClose={closeHint} />}
            {confirmation && (
                <confirmation.Confirmation
                    username={confirmation.username}
                    raised={confirmation.raised}
                    onClose={closeConfirmation}
                />
            )}
            {toaster}
        </>
    );
}
