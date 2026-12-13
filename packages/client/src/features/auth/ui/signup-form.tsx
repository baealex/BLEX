import { getBrowserTimeZone } from '../../../i18n/locale.js';
import { ui } from '../../../i18n/public-ui.js';
import IconCheck from '@tabler/icons-react/icons/IconCheck';
import IconCircle from '@tabler/icons-react/icons/IconCircle';
import IconEye from '@tabler/icons-react/icons/IconEye';
import IconEyeOff from '@tabler/icons-react/icons/IconEyeOff';
import { type ChangeEvent, type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { navigateTo } from '../../../application/navigation.js';
import type { SocialProvider } from './form-page-data.js';
import { loadHcaptcha } from './hcaptcha.js';
import {
    type AuthFrame,
    AuthSwitch,
    authError,
    authField,
    authHint,
    authInput,
    authSubmit,
    authTextButton
} from './panel.js';
import { checkPasswordRules, usernamePattern } from './password-rules.js';
import { SocialButtons } from './social-buttons.js';

type UsernameStatus = 'idle' | 'checking' | 'available' | 'taken';

interface PasswordSignupFormProps {
    csrfToken: string;
    next: string;
    providers: SocialProvider[];
    captchaSiteKey: string;
    Frame: AuthFrame;
    siteName?: string;
    invite?: string;
    error?: string;
    rendersCaptcha?: boolean;
    onLogin?: () => void;
    onSignedUp?: (destination: string) => void;
}

const captchaFrame = { __html: '' };

function readUsernameAvailability(username: string, signal: AbortSignal): Promise<boolean | null> {
    return fetch(`/v1/sign?${new URLSearchParams({ username })}`, {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
        signal
    })
        .then((response) => (response.ok ? (response.json() as Promise<{ body?: { isAvailable?: unknown } }>) : null))
        .then((result) => (typeof result?.body?.isAvailable === 'boolean' ? result.body.isAvailable : null));
}

function formFields(form: HTMLFormElement): URLSearchParams {
    const fields = new URLSearchParams();
    for (const [name, value] of new FormData(form)) {
        if (typeof value === 'string') fields.append(name, value);
    }
    return fields;
}

function Rule({ met, children }: { met: boolean; children: string }) {
    return (
        <li className={`flex items-center gap-1.5 ${met ? 'text-success' : 'text-content-hint'}`}>
            {met ? (
                <IconCheck className="size-3.5 shrink-0" aria-hidden="true" />
            ) : (
                <IconCircle className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
                {children}
                <span className="sr-only"> {met ? ui('Met') : ui('Not met')}</span>
            </span>
        </li>
    );
}

export function SignupForm({ showPasswordForm, ...props }: PasswordSignupFormProps & { showPasswordForm: boolean }) {
    if (showPasswordForm) return <PasswordSignupForm {...props} />;

    const { Frame, providers, next, onLogin, error } = props;
    const message =
        providers.length === 2
            ? ui('Sign up with Google or GitHub.')
            : providers[0]
              ? ui('Sign up with {value0}.', { value0: providers[0].name })
              : ui('Signups are closed.');
    return (
        <Frame title={ui('Sign up')}>
            {error && (
                <p role="alert" className={`${authError} mb-4`}>
                    {error}
                </p>
            )}
            <p className="mb-4 text-sm text-content-secondary">{message}</p>
            <SocialButtons providers={providers} next={next} signupOnly />
            <SignupLoginLink next={next} onLogin={onLogin} />
        </Frame>
    );
}

function SignupLoginLink({ next, onLogin }: Pick<PasswordSignupFormProps, 'next' | 'onLogin'>) {
    const query = next === '/' ? '' : `?${new URLSearchParams({ next })}`;
    return (
        <AuthSwitch question={ui('Already have an account?')}>
            {onLogin ? (
                <button className={authTextButton} type="button" onClick={onLogin}>
                    {ui('Sign in')}
                </button>
            ) : (
                <a className={authTextButton} href={`/login${query}`}>
                    {ui('Sign in')}
                </a>
            )}
        </AuthSwitch>
    );
}

function PasswordSignupForm({
    csrfToken,
    next,
    providers,
    captchaSiteKey,
    Frame,
    siteName,
    invite,
    error: initialError = '',
    rendersCaptcha = false,
    onLogin,
    onSignedUp = navigateTo
}: PasswordSignupFormProps) {
    const captchaContainer = useRef<HTMLDivElement>(null);
    const usernameInput = useRef<HTMLInputElement>(null);
    const emailInput = useRef<HTMLInputElement>(null);
    const passwordInput = useRef<HTMLInputElement>(null);
    const [username, setUsername] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [usernameStatus, setUsernameStatus] = useState<UsernameStatus>('idle');
    const [usernameTouched, setUsernameTouched] = useState(false);
    const [timeZone, setTimeZone] = useState('');
    const [error, setError] = useState(initialError);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const isAuthorInvite = invite !== undefined && invite !== '';
    const query = next === '/' ? '' : `?${new URLSearchParams({ next })}`;
    const rules = checkPasswordRules(password, [username, email]);
    const usernameFormatValid = usernamePattern.test(username);

    useLayoutEffect(() => {
        if (usernameInput.current) setUsername(usernameInput.current.value.toLowerCase());
        if (emailInput.current) setEmail(emailInput.current.value);
        if (passwordInput.current) setPassword(passwordInput.current.value);
    }, []);

    useEffect(() => {
        setTimeZone(getBrowserTimeZone() || '');
    }, []);

    useEffect(() => {
        if (!usernamePattern.test(username)) {
            setUsernameStatus('idle');
            return;
        }
        setUsernameStatus('checking');
        const controller = new AbortController();
        const timer = window.setTimeout(() => {
            readUsernameAvailability(username, controller.signal).then(
                (available) => {
                    if (!controller.signal.aborted)
                        setUsernameStatus(available === null ? 'idle' : available ? 'available' : 'taken');
                },
                () => {
                    if (!controller.signal.aborted) setUsernameStatus('idle');
                }
            );
        }, 400);
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [username]);

    useEffect(() => {
        const container = captchaContainer.current;
        if (!rendersCaptcha || !captchaSiteKey || !container) return;
        let active = true;
        let api: Awaited<ReturnType<typeof loadHcaptcha>> | null = null;
        loadHcaptcha().then(
            (loaded) => {
                if (!active || container.dataset.hcaptchaWidgetId) return;
                api = loaded;
                try {
                    container.dataset.hcaptchaWidgetId = loaded.render(container, { sitekey: captchaSiteKey });
                } catch (cause) {
                    console.error('The hCaptcha widget could not be rendered.', cause);
                }
            },
            (cause: unknown) => console.error('The hCaptcha widget could not be initialized.', cause)
        );
        return () => {
            active = false;
            const widgetId = container.dataset.hcaptchaWidgetId;
            if (api && widgetId) {
                try {
                    api.remove(widgetId);
                } catch {}
            }
            delete container.dataset.hcaptchaWidgetId;
        };
    }, [rendersCaptcha, captchaSiteKey]);

    function resetCaptcha(): void {
        const widgetId = captchaContainer.current?.dataset.hcaptchaWidgetId;
        if (!widgetId) return;
        try {
            window.hcaptcha?.reset?.(widgetId);
        } catch {}
    }

    function handleUsernameChange(event: ChangeEvent<HTMLInputElement>): void {
        setUsername(event.currentTarget.value.toLowerCase());
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
        event.preventDefault();
        if (isSubmitting) return;
        const form = event.currentTarget;
        setUsernameTouched(true);
        if (!usernameFormatValid || usernameStatus === 'taken') {
            usernameInput.current?.focus();
            return;
        }
        if (!rules.longEnough || !rules.notOnlyNumbers) {
            setError(ui('Choose a password that meets every rule below the password field.'));
            return;
        }
        const fields = formFields(form);
        if (captchaSiteKey && !fields.get('h-captcha-response')) {
            setError(ui('Complete the security check.'));
            return;
        }

        setIsSubmitting(true);
        setError('');
        try {
            const response = await fetch(`/v1/sign${query}`, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'X-CSRFToken': csrfToken
                },
                body: fields
            });
            const result = (await response.json().catch(() => null)) as {
                status?: unknown;
                errorMessage?: unknown;
                redirectTo?: unknown;
            } | null;
            if (response.ok && result?.status === 'DONE') {
                onSignedUp(typeof result.redirectTo === 'string' ? result.redirectTo : next);
                return;
            }
            setError(
                typeof result?.errorMessage === 'string' && result.errorMessage.trim()
                    ? result.errorMessage
                    : ui('Could not create your account. Try again.')
            );
            resetCaptcha();
        } catch {
            setError(ui('Could not create your account. Check your network connection.'));
            resetCaptcha();
        } finally {
            setIsSubmitting(false);
        }
    }

    const usernameMessage =
        usernameStatus === 'taken'
            ? { tone: 'text-danger', text: ui('This username is taken.') }
            : usernameStatus === 'available'
              ? { tone: 'text-success', text: ui('This username is available.') }
              : usernameTouched && username && !usernameFormatValid
                ? { tone: 'text-danger', text: ui('Use 4–15 lowercase letters or numbers.') }
                : { tone: 'text-content-secondary', text: ui('4–15 lowercase letters or numbers') };

    return (
        <Frame
            title={isAuthorInvite ? ui('Sign up as an author') : ui('Sign up')}
            description={
                isAuthorInvite
                    ? ui('Create your invited author account')
                    : siteName
                      ? ui('Create an account on {value0}', { value0: siteName })
                      : undefined
            }
        >
            {!isAuthorInvite && <SocialButtons providers={providers} next={next} />}
            {error && (
                <p role="alert" className={`${authError} mb-4`}>
                    {error}
                </p>
            )}
            <form action={`/sign${query}`} method="post" className="space-y-4" onSubmit={handleSubmit}>
                <input type="hidden" name="csrfmiddlewaretoken" value={csrfToken} />
                <input type="hidden" name="timeZone" value={timeZone} />
                <div>
                    <label className={authField} htmlFor="blex-signup-username">
                        {ui('Username')}
                    </label>
                    <input
                        ref={usernameInput}
                        id="blex-signup-username"
                        className={authInput}
                        name="username"
                        value={username}
                        onChange={handleUsernameChange}
                        onBlur={() => setUsernameTouched(true)}
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        pattern="[a-z0-9]{4,15}"
                        maxLength={15}
                        aria-describedby="blex-signup-username-help"
                        aria-invalid={usernameStatus === 'taken' || (usernameTouched && !usernameFormatValid)}
                        required
                        disabled={isSubmitting}
                    />
                    <p
                        className={`${authHint} ${usernameMessage.tone}`}
                        id="blex-signup-username-help"
                        aria-live="polite"
                    >
                        {usernameMessage.text}
                    </p>
                </div>
                <div>
                    <label className={authField} htmlFor="blex-signup-email">
                        {ui('Email')}
                    </label>
                    <input
                        ref={emailInput}
                        id="blex-signup-email"
                        className={authInput}
                        name="email"
                        type="email"
                        value={email}
                        onChange={(event) => setEmail(event.currentTarget.value)}
                        autoComplete="email"
                        maxLength={254}
                        aria-describedby="blex-signup-email-help"
                        required
                        disabled={isSubmitting}
                    />
                    <p className={authHint} id="blex-signup-email-help">
                        {ui('You can also sign in with this email.')}
                    </p>
                </div>
                <div>
                    <label className={authField} htmlFor="blex-signup-password">
                        {ui('Password')}
                    </label>
                    <div className="relative">
                        <input
                            ref={passwordInput}
                            id="blex-signup-password"
                            className={`${authInput} pr-12`}
                            name="password"
                            type={showPassword ? 'text' : 'password'}
                            value={password}
                            onChange={(event) => setPassword(event.currentTarget.value)}
                            autoComplete="new-password"
                            minLength={8}
                            aria-describedby="blex-signup-password-rules"
                            required
                            disabled={isSubmitting}
                        />
                        <button
                            type="button"
                            className="absolute right-1 bottom-1 flex size-10 items-center justify-center rounded-lg text-content-secondary transition-colors duration-150 hover:bg-surface-subtle hover:text-content focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-action"
                            onClick={() => setShowPassword((shown) => !shown)}
                            aria-label={showPassword ? ui('Hide password') : ui('Show password')}
                            aria-pressed={showPassword}
                            aria-controls="blex-signup-password"
                        >
                            {showPassword ? (
                                <IconEyeOff className="size-4" aria-hidden="true" />
                            ) : (
                                <IconEye className="size-4" aria-hidden="true" />
                            )}
                        </button>
                    </div>
                    <ul className="mt-2 space-y-1 text-xs" id="blex-signup-password-rules">
                        <Rule met={rules.longEnough}>{ui('At least 8 characters')}</Rule>
                        <Rule met={rules.notOnlyNumbers}>{ui('Not only numbers')}</Rule>
                        <Rule met={rules.unlikePersonalDetails}>{ui('Different from your username and email')}</Rule>
                    </ul>
                </div>
                {invite !== undefined && (
                    <details open={isAuthorInvite} suppressHydrationWarning>
                        <summary className="cursor-pointer text-xs font-semibold text-content-secondary">
                            {ui('Have an invite code?')}
                        </summary>
                        <input
                            className={authInput}
                            name="inviteCode"
                            aria-label={ui('Invite code')}
                            defaultValue={invite}
                            maxLength={64}
                            disabled={isSubmitting}
                        />
                    </details>
                )}
                {captchaSiteKey &&
                    (rendersCaptcha ? (
                        <div ref={captchaContainer} />
                    ) : (
                        <div
                            ref={captchaContainer}
                            data-sitekey={captchaSiteKey}
                            data-blex-hcaptcha-widget=""
                            dangerouslySetInnerHTML={captchaFrame}
                            suppressHydrationWarning
                        />
                    ))}
                <button className={`${authSubmit} mt-2`} type="submit" disabled={isSubmitting}>
                    {isSubmitting ? ui('Creating your account…') : ui('Create account')}
                </button>
            </form>
            <SignupLoginLink next={next} onLogin={onLogin} />
        </Frame>
    );
}
