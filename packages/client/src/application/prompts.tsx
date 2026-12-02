import { type ComponentType, useEffect, useSyncExternalStore } from 'react';
import type { AuthDialogProps } from '../features/auth/ui/auth-dialog.js';
import { isLoginPromptAction, type LoginPromptAction } from '../features/engagement/ui/login-prompt.js';
import type { TelegramHintProps } from '../features/engagement/ui/telegram-hint.js';
import { readToaster, subscribeToaster } from './toaster.js';

interface OpenPrompts {
    login: { Dialog: ComponentType<AuthDialogProps>; action: LoginPromptAction; next: string } | null;
    hint: { Hint: ComponentType<TelegramHintProps>; raised: boolean } | null;
}

const closed: OpenPrompts = { login: null, hint: null };
const listeners = new Set<() => void>();
let open = closed;
let loginRequest = 0;
let hintRequest = 0;

function update(next: Partial<OpenPrompts>): void {
    open = { ...open, ...next };
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

const closeLogin = () => update({ login: null });
const closeHint = () => update({ hint: null });

function closePrompts(): void {
    loginRequest += 1;
    hintRequest += 1;
    update(closed);
}

export function openLoginPromptFrom(anchor: HTMLAnchorElement): boolean {
    const action = anchor.getAttribute('data-blex-login-prompt');
    const next = anchor.getAttribute('data-blex-login-next');
    if (!next || !action || !isLoginPromptAction(action)) return false;
    const request = ++loginRequest;
    const menu = anchor.closest('dialog');
    if (menu?.open) menu.close();
    void import('../features/auth/ui/auth-dialog.js').then(
        ({ AuthDialog }) => {
            if (request === loginRequest) update({ login: { Dialog: AuthDialog, action, next } });
        },
        () => {
            if (request === loginRequest) window.location.assign(anchor.href);
        }
    );
    return true;
}

export function offerTelegramHint(): void {
    if (!/(?:^|; )blex_telegram_hint=/.test(document.cookie)) return;
    const request = ++hintRequest;
    void import('../features/engagement/ui/telegram-hint.js').then(
        ({ TelegramHint, claimTelegramHint }) => {
            if (request === hintRequest && claimTelegramHint())
                update({ hint: { Hint: TelegramHint, raised: document.querySelector('.post-action-dock') !== null } });
        },
        () => undefined
    );
}

export function ApplicationPrompts() {
    const { login, hint } = useSyncExternalStore(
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
                    key={`${login.action}:${login.next}`}
                    action={login.action}
                    next={login.next}
                    onClose={closeLogin}
                />
            )}
            {hint && <hint.Hint raised={hint.raised} onClose={closeHint} />}
            {toaster}
        </>
    );
}
