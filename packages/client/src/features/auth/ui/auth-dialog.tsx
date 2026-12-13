import { ui } from '../../../i18n/public-ui.js';
import IconX from '@tabler/icons-react/icons/IconX';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { navigateTo } from '../../../application/navigation.js';
import type { LoginPromptAction } from '../../engagement/ui/login-prompt.js';
import type { EngagementTarget } from '../../engagement/ui/pending-engagement.js';
import type { SocialProvider } from './form-page-data.js';
import { LoginForm } from './login-form.js';
import type { AuthFrameProps } from './panel.js';
import { SignupForm } from './signup-form.js';

interface AuthOptions {
    providers: SocialProvider[];
    captchaSiteKey: string;
    passwordSignupEnabled: boolean;
    csrfToken: string;
}

interface DialogFrameContext {
    description?: string;
    close: () => void;
}

const actionDescriptions: Partial<Record<LoginPromptAction, () => string>> = {
    like: () => ui('Sign in to like this post.'),
    comment: () => ui('Sign in to leave a comment.'),
    reply: () => ui('Sign in to reply.'),
    subscribe: () => ui("Sign in to subscribe to this author's new posts.")
};

function promptTitle(action: LoginPromptAction): string | undefined {
    if (action === 'subscribe') return ui('Subscribe to new posts');
    if (action === 'like') return ui('Like this post');
}

function promptDescription(action: LoginPromptAction): string | undefined {
    if (action === 'subscribe') return ui('You will be subscribed as soon as you sign in.');
    if (action === 'like') return ui('You will like this post as soon as you sign in.');
}

function signupPromptDescription(action: LoginPromptAction): string | undefined {
    if (action === 'subscribe') return ui('You will be subscribed as soon as you sign up.');
    if (action === 'like') return ui('You will like this post as soon as you sign up.');
}

const FrameContext = createContext<DialogFrameContext>({ close: () => undefined });

function readCsrfCookie(): string {
    const cookie = document.cookie.split('; ').find((part) => part.startsWith('csrftoken='));
    return cookie ? decodeURIComponent(cookie.slice('csrftoken='.length)) : '';
}

function isProvider(value: unknown): value is SocialProvider {
    if (typeof value !== 'object' || value === null) return false;
    const provider = value as Record<string, unknown>;
    return (provider.key === 'google' || provider.key === 'github') && typeof provider.name === 'string';
}

async function loadAuthOptions(): Promise<AuthOptions | null> {
    const response = await fetch('/v1/login/options', {
        credentials: 'same-origin',
        headers: { accept: 'application/json' }
    });
    if (!response.ok) return null;
    const result = (await response.json().catch(() => null)) as { body?: Record<string, unknown> } | null;
    const body = result?.body;
    const csrfToken = readCsrfCookie();
    if (
        !body ||
        !Array.isArray(body.providers) ||
        typeof body.captchaSiteKey !== 'string' ||
        typeof body.passwordSignupEnabled !== 'boolean' ||
        !csrfToken
    )
        return null;
    return {
        providers: body.providers.filter(isProvider).map(({ key, name }) => ({ key, name })),
        captchaSiteKey: body.captchaSiteKey,
        passwordSignupEnabled: body.passwordSignupEnabled,
        csrfToken
    };
}

function continueAt(destination: string): void {
    const target = new URL(destination, window.location.href);
    if (target.pathname === window.location.pathname && target.search === window.location.search) {
        window.history.replaceState(window.history.state, '', target.href);
        window.history.scrollRestoration = 'auto';
        window.location.reload();
        return;
    }
    navigateTo(target.href);
}

function DialogFrame({ title, description, children }: AuthFrameProps) {
    const frame = useContext(FrameContext);
    const shownDescription = frame.description ?? description;
    return (
        <>
            <header className="mb-6 flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <h2 id="blex-login-prompt-title" className="text-xl font-bold tracking-tight text-content">
                        {title}
                    </h2>
                    {shownDescription && (
                        <p id="blex-login-prompt-description" className="mt-1 text-sm text-content-secondary">
                            {shownDescription}
                        </p>
                    )}
                </div>
                <button
                    type="button"
                    className="-mt-1 -mr-2 flex size-10 shrink-0 items-center justify-center rounded-lg text-content-secondary transition-colors duration-150 hover:bg-surface-subtle hover:text-content focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-action"
                    onClick={frame.close}
                    aria-label={ui('Close')}
                >
                    <IconX className="size-5" aria-hidden="true" />
                </button>
            </header>
            {children}
        </>
    );
}

export interface AuthDialogProps {
    action: LoginPromptAction;
    next: string;
    intentTarget: EngagementTarget | null;
    onClose: () => void;
}

export function AuthDialog({ action, next, intentTarget, onClose }: AuthDialogProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const [mode, setMode] = useState<'login' | 'signup'>('login');
    const [options, setOptions] = useState<AuthOptions | null>(null);
    const [failed, setFailed] = useState(false);
    const close = () => dialog.current?.close();
    const needsActionCopy =
        (action === 'subscribe' && intentTarget?.kind === 'author') ||
        (action === 'like' && intentTarget?.kind === 'post');
    const title = needsActionCopy ? promptTitle(action) : undefined;
    const description = needsActionCopy
        ? mode === 'signup'
            ? signupPromptDescription(action)
            : promptDescription(action)
        : undefined;

    useLayoutEffect(() => {
        dialog.current?.showModal();
    }, []);

    useEffect(() => {
        let active = true;
        loadAuthOptions().then(
            (loaded) => {
                if (!active) return;
                if (loaded) setOptions(loaded);
                else setFailed(true);
            },
            () => {
                if (active) setFailed(true);
            }
        );
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (!options) return;
        const field = content.current?.querySelector<HTMLInputElement>('form input:not([type="hidden"])');
        const socialLink = content.current?.querySelector<HTMLAnchorElement>('nav a');
        if (mode === 'login' && needsActionCopy && options.providers.length > 0) socialLink?.focus();
        else (field ?? socialLink)?.focus();
    }, [options, mode, needsActionCopy]);

    const pagePath = `${mode === 'signup' ? '/sign' : '/login'}?${new URLSearchParams({ next })}`;

    return (
        <dialog
            ref={dialog}
            id="blex-login-prompt"
            aria-labelledby="blex-login-prompt-title"
            className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-surface p-0 text-content backdrop:bg-black/50 sm:m-auto sm:h-fit sm:max-h-[calc(100dvh-32px)] sm:max-w-md sm:rounded-2xl sm:border sm:border-line sm:shadow-xl"
            onClose={onClose}
            onClick={(event) => {
                if (event.target === event.currentTarget) close();
            }}
        >
            <div ref={content} className="p-6 sm:p-8">
                <FrameContext.Provider value={{ description: description ?? actionDescriptions[action]?.(), close }}>
                    {options ? (
                        mode === 'login' ? (
                            <LoginForm
                                model={{
                                    csrfToken: options.csrfToken,
                                    next,
                                    providers: options.providers,
                                    canSignUp: options.passwordSignupEnabled || options.providers.length > 0,
                                    pendingOAuth: null
                                }}
                                Frame={DialogFrame}
                                promptTitle={title}
                                promptDescription={mode === 'login' ? description : undefined}
                                collapsePasswordForm={needsActionCopy && options.providers.length > 0}
                                onSignup={() => setMode('signup')}
                                onSignedIn={continueAt}
                            />
                        ) : (
                            <SignupForm
                                csrfToken={options.csrfToken}
                                next={next}
                                providers={options.providers}
                                captchaSiteKey={options.captchaSiteKey}
                                showPasswordForm={options.passwordSignupEnabled}
                                Frame={DialogFrame}
                                rendersCaptcha
                                onLogin={() => setMode('login')}
                                onSignedUp={continueAt}
                            />
                        )
                    ) : (
                        <DialogFrame
                            title={mode === 'signup' ? ui('Sign up') : (title ?? ui('Sign in'))}
                            description={description}
                        >
                            {failed ? (
                                <p className="text-sm text-content-secondary">
                                    {ui('The form could not be loaded here.')}{' '}
                                    <a className="font-bold text-content underline" href={pagePath} data-no-spa="">
                                        {ui('Open it on its own page')}
                                    </a>
                                </p>
                            ) : (
                                <p className="py-8 text-center text-sm text-content-secondary" role="status">
                                    {ui('Loading…')}
                                </p>
                            )}
                        </DialogFrame>
                    )}
                </FrameContext.Provider>
            </div>
        </dialog>
    );
}
