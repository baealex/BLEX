import type { LoginModel } from '@blex/contracts/views';

export interface LoginPageData {
    csrfToken: string;
    next: string;
    canSignUp: boolean;
    providers: Array<{ key: 'google' | 'github'; name: string }>;
    pendingOAuth: { username: string } | null;
}

export function createLoginPageData(model: LoginModel): LoginPageData {
    return {
        csrfToken: model.csrfToken,
        next: model.next,
        canSignUp: model.canSignUp,
        providers: model.providers.map(({ key, name }) => ({ key, name })),
        pendingOAuth: model.pendingOAuth && { username: model.pendingOAuth.username }
    };
}

export function readLoginPageData(value: unknown): LoginPageData | null {
    if (
        !isRecord(value) ||
        typeof value.csrfToken !== 'string' ||
        typeof value.next !== 'string' ||
        typeof value.canSignUp !== 'boolean' ||
        !Array.isArray(value.providers)
    ) {
        return null;
    }
    const providers = value.providers.filter(isProvider);
    if (providers.length !== value.providers.length) return null;

    let pendingOAuth: LoginPageData['pendingOAuth'] = null;
    if (value.pendingOAuth !== null) {
        if (!isRecord(value.pendingOAuth) || typeof value.pendingOAuth.username !== 'string') return null;
        pendingOAuth = { username: value.pendingOAuth.username };
    }
    return {
        csrfToken: value.csrfToken,
        next: value.next,
        canSignUp: value.canSignUp,
        providers: providers.map(({ key, name }) => ({ key, name })),
        pendingOAuth
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProvider(value: unknown): value is LoginPageData['providers'][number] {
    return isRecord(value) && (value.key === 'google' || value.key === 'github') && typeof value.name === 'string';
}
