import type { PageProps } from '@blex/contracts/pages';

export interface SocialProvider {
    key: 'google' | 'github';
    name: string;
}

export interface SignupPageData {
    page: 'sign';
    siteName: string;
    csrfToken: string;
    query: string;
    providers: SocialProvider[];
    captchaSiteKey: string;
    showPasswordForm: boolean;
    invite: string;
    error: string;
}

export interface SetupPageData {
    page: 'setup';
    csrfToken: string;
    error: string;
}

export interface ReauthenticatePageData {
    page: 'reauthenticate';
    csrfToken: string;
    next: string;
    showForm: boolean;
    pendingFactor: boolean;
    hasSecondFactor: boolean;
    providers: SocialProvider[];
    error: string;
}

export type PasswordResetPageData = { page: 'password-reset' } & (
    | { state: 'form'; username: string; csrfToken: string; error: string }
    | { state: 'done' }
    | { state: 'invalid' }
);

export type AuthFormPageData = SignupPageData | SetupPageData | ReauthenticatePageData | PasswordResetPageData;

export function createSignupPageData({
    brand,
    siteKey,
    showPasswordForm,
    social,
    params,
    error,
    csrf,
    invite
}: PageProps['sign']): SignupPageData {
    return {
        page: 'sign',
        siteName: brand.siteName,
        csrfToken: csrf,
        query: params,
        providers: social.map(({ key, name }) => ({ key, name })),
        captchaSiteKey: siteKey,
        showPasswordForm,
        invite,
        error
    };
}

export function createSetupPageData({ csrf, error }: PageProps['setup']): SetupPageData {
    return { page: 'setup', csrfToken: csrf, error };
}

export function createReauthenticatePageData({
    account,
    csrf,
    error,
    showForm,
    next,
    pendingFactor,
    visibleProviders
}: PageProps['reauthenticate']): ReauthenticatePageData {
    return {
        page: 'reauthenticate',
        csrfToken: csrf,
        next,
        showForm,
        pendingFactor,
        hasSecondFactor: account.hasSecondFactor,
        providers: visibleProviders.map(({ key, name }) => ({ key, name })),
        error
    };
}

export function createPasswordResetPageData({ view }: PageProps['password-reset/$token']): PasswordResetPageData {
    if (view.state !== 'form') return { page: 'password-reset', state: view.state };
    return {
        page: 'password-reset',
        state: 'form',
        username: view.username,
        csrfToken: view.csrf,
        error: view.error ?? ''
    };
}

export function readSignupPageData(value: unknown): SignupPageData | null {
    if (
        !isRecord(value) ||
        value.page !== 'sign' ||
        !hasStrings(value, ['siteName', 'csrfToken', 'query', 'captchaSiteKey', 'invite', 'error']) ||
        typeof value.showPasswordForm !== 'boolean' ||
        !Array.isArray(value.providers)
    )
        return null;
    const providers = value.providers.filter(isProvider);
    if (providers.length !== value.providers.length) return null;
    return {
        page: 'sign',
        siteName: value.siteName,
        csrfToken: value.csrfToken,
        query: value.query,
        providers: providers.map(({ key, name }) => ({ key, name })),
        captchaSiteKey: value.captchaSiteKey,
        showPasswordForm: value.showPasswordForm,
        invite: value.invite,
        error: value.error
    };
}

export function readSetupPageData(value: unknown): SetupPageData | null {
    if (!isRecord(value) || value.page !== 'setup' || !hasStrings(value, ['csrfToken', 'error'])) return null;
    return { page: 'setup', csrfToken: value.csrfToken, error: value.error };
}

export function readReauthenticatePageData(value: unknown): ReauthenticatePageData | null {
    if (
        !isRecord(value) ||
        value.page !== 'reauthenticate' ||
        !hasStrings(value, ['csrfToken', 'next', 'error']) ||
        typeof value.showForm !== 'boolean' ||
        typeof value.pendingFactor !== 'boolean' ||
        typeof value.hasSecondFactor !== 'boolean' ||
        !Array.isArray(value.providers)
    )
        return null;
    const providers = value.providers.filter(isProvider);
    if (providers.length !== value.providers.length) return null;
    return {
        page: 'reauthenticate',
        csrfToken: value.csrfToken,
        next: value.next,
        showForm: value.showForm,
        pendingFactor: value.pendingFactor,
        hasSecondFactor: value.hasSecondFactor,
        providers: providers.map(({ key, name }) => ({ key, name })),
        error: value.error
    };
}

export function readPasswordResetPageData(value: unknown): PasswordResetPageData | null {
    if (!isRecord(value) || value.page !== 'password-reset') return null;
    if (value.state === 'done' || value.state === 'invalid') return { page: 'password-reset', state: value.state };
    if (value.state !== 'form' || !hasStrings(value, ['username', 'csrfToken', 'error'])) return null;
    return {
        page: 'password-reset',
        state: 'form',
        username: value.username,
        csrfToken: value.csrfToken,
        error: value.error
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasStrings<Key extends string>(
    value: Record<string, unknown>,
    keys: Key[]
): value is Record<string, unknown> & Record<Key, string> {
    return keys.every((key) => typeof value[key] === 'string');
}

function isProvider(value: unknown): value is SocialProvider {
    return isRecord(value) && (value.key === 'google' || value.key === 'github') && typeof value.name === 'string';
}
