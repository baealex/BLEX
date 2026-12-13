import { getBrowserTimeZone } from '../../../i18n/locale.js';
import { ui } from '../../../i18n/public-ui.js';
import IconBrandGithub from '@tabler/icons-react/icons/IconBrandGithub';
import { useEffect, useState } from 'react';
import type { SocialProvider } from './form-page-data.js';

function GoogleMark() {
    return (
        <svg aria-hidden="true" className="size-5" viewBox="0 0 24 24">
            <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
        </svg>
    );
}

export function SocialButtons({
    providers,
    next,
    signupOnly = false
}: {
    providers: SocialProvider[];
    next: string;
    signupOnly?: boolean;
}) {
    const [timeZone, setTimeZone] = useState('');

    useEffect(() => {
        setTimeZone(getBrowserTimeZone() || '');
    }, []);

    if (providers.length === 0) return null;
    const query = new URLSearchParams({ next, ...(timeZone ? { timeZone } : {}) });

    return (
        <div className="mb-6">
            <nav
                className="grid gap-2"
                aria-label={signupOnly ? ui('Sign up with a social account') : ui('Sign in with a social account')}
            >
                {providers.map((provider) => (
                    <a
                        key={provider.key}
                        href={`/login/start/${encodeURIComponent(provider.key)}?${query}`}
                        data-no-spa=""
                        className="flex min-h-12 items-center justify-center gap-3 rounded-lg border border-line bg-surface px-4 text-sm font-semibold text-content transition-colors duration-150 hover:bg-surface-subtle focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-action active:scale-[0.98]"
                    >
                        {provider.key === 'google' ? (
                            <GoogleMark />
                        ) : (
                            <IconBrandGithub className="size-5" aria-hidden="true" />
                        )}
                        {ui('Continue with {value0}', { value0: provider.name })}
                    </a>
                ))}
            </nav>
            {!signupOnly && (
                <>
                    <p className="mt-2 text-center text-xs text-content-hint">
                        {ui('Your first social sign-in creates an account.')}
                    </p>
                    <div className="mt-6 flex items-center gap-3 text-xs text-content-hint" aria-hidden="true">
                        <span className="h-px flex-1 bg-line" />
                        {ui('or')}
                        <span className="h-px flex-1 bg-line" />
                    </div>
                </>
            )}
        </div>
    );
}
