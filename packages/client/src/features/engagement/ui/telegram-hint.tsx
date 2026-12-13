import { ui } from '../../../i18n/public-ui.js';
import IconBrandTelegram from '@tabler/icons-react/icons/IconBrandTelegram';
import IconX from '@tabler/icons-react/icons/IconX';
import { useEffect, useState } from 'react';
import { ENTRANCE_DURATION, INTERACTION_DURATION } from '../../../ui/lib/designTokens';
import {
    createTelegramConnectionPoller,
    parseTelegramConnectResponse,
    telegramHintHref,
    type TelegramConnectDetails
} from './telegram-hint-state.js';

const cookieName = 'blex_telegram_hint';
const storagePrefix = 'blex:subscription-telegram-hint-shown:';
const telegramBlue = '#007dbb';
const pressable = `transition-colors ${INTERACTION_DURATION} active:scale-95`;

function takeHintUsername(): string {
    const entry = document.cookie.split('; ').find((item) => item.startsWith(`${cookieName}=`));
    if (!entry) return '';
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${cookieName}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    try {
        return decodeURIComponent(entry.slice(cookieName.length + 1));
    } catch {
        return '';
    }
}

function claimShowing(username: string): boolean {
    if (!username) return false;
    const key = `${storagePrefix}${username}`;
    try {
        if (localStorage.getItem(key)) return false;
        localStorage.setItem(key, new Date().toISOString());
        return true;
    } catch {
        return false;
    }
}

export interface TelegramHintProps {
    raised: boolean;
    onClose: () => void;
}

export function claimTelegramHint(): boolean {
    return claimShowing(takeHintUsername());
}

function csrfToken(): string {
    const cookie = document.cookie.split(';').find((item) => item.trim().startsWith('csrftoken='));
    if (!cookie) return '';
    try {
        return decodeURIComponent(cookie.trim().slice('csrftoken='.length));
    } catch {
        return '';
    }
}

async function requestTelegramConnection(): Promise<boolean> {
    const response = await fetch('/v1/setting/integration-telegram', {
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { accept: 'application/json' }
    });
    const result = (await response.json().catch(() => null)) as {
        status?: unknown;
        body?: { isConnected?: unknown };
    } | null;
    if (!response.ok || result?.status !== 'DONE' || typeof result.body?.isConnected !== 'boolean') {
        throw new Error('Could not read Telegram connection status.');
    }
    return result.body.isConnected;
}

export function TelegramHint({ raised, onClose }: TelegramHintProps) {
    const [connect, setConnect] = useState<TelegramConnectDetails | null>(null);
    const [connected, setConnected] = useState(false);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [onClose]);

    useEffect(() => {
        let active = true;
        void fetch('/v1/telegram/makeToken', {
            method: 'POST',
            cache: 'no-store',
            credentials: 'same-origin',
            headers: { accept: 'application/json', 'X-CSRFToken': csrfToken() }
        })
            .then(async (response) => {
                if (!response.ok) return null;
                return parseTelegramConnectResponse(await response.json().catch(() => null));
            })
            .then((result) => {
                if (active && result) setConnect(result);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (!connect || connected) return;
        const poller = createTelegramConnectionPoller({
            check: requestTelegramConnection,
            onConnected: () => setConnected(true),
            schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
            cancel: (timer) => window.clearTimeout(timer as number),
            now: () => performance.now()
        });
        const updateVisibility = () => poller.setVisible(document.visibilityState === 'visible');
        document.addEventListener('visibilitychange', updateVisibility);
        poller.start(document.visibilityState === 'visible');
        return () => {
            document.removeEventListener('visibilitychange', updateVisibility);
            poller.stop();
        };
    }, [connect, connected]);

    useEffect(() => {
        if (!connected) return;
        const timer = window.setTimeout(onClose, 5_000);
        return () => window.clearTimeout(timer);
    }, [connected, onClose]);

    return (
        <div
            id="blex-subscription-telegram-hint-root"
            className="pointer-events-none fixed inset-x-0 z-40 flex justify-end px-4 sm:px-6"
            style={{ bottom: `calc(${raised ? '112px' : '24px'} + env(safe-area-inset-bottom))` }}
        >
            <aside
                role="status"
                aria-live="polite"
                aria-label={ui('Telegram connection reminder')}
                className={`pointer-events-auto relative w-full max-w-[352px] rounded-2xl border border-line bg-surface-elevated p-4 text-content shadow-floating animate-in fade-in-0 sm:max-w-[420px] ${ENTRANCE_DURATION}`}
            >
                <button
                    type="button"
                    aria-label={ui('Close')}
                    onClick={onClose}
                    className={`absolute right-1.5 top-1.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-content-hint hover:bg-surface-subtle hover:text-content ${pressable} [@media(pointer:fine)]:min-h-8 [@media(pointer:fine)]:min-w-8`}
                >
                    <IconX className="h-4 w-4" aria-hidden="true" />
                </button>
                {connected ? (
                    <p className="pr-10 text-sm font-medium text-content">{ui('New posts will arrive on Telegram.')}</p>
                ) : (
                    <div className="sm:flex sm:items-stretch sm:gap-4">
                        <div className="hidden size-28 shrink-0 overflow-hidden rounded-lg bg-surface-subtle sm:block">
                            {connect?.qrCode && (
                                <img
                                    src={connect.qrCode}
                                    alt={ui('QR code that opens the Telegram bot')}
                                    className="size-28"
                                    width={112}
                                    height={112}
                                />
                            )}
                        </div>
                        <div className="min-w-0 flex-1 sm:flex sm:flex-col sm:justify-between">
                            <div className="flex items-center gap-3 pr-8">
                                <span
                                    className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-subtle"
                                    style={{ color: telegramBlue }}
                                >
                                    <IconBrandTelegram className="h-4 w-4" aria-hidden="true" />
                                </span>
                                <div className="min-w-0">
                                    <p className="text-sm font-semibold text-content">{ui('Subscribed')}</p>
                                    <p className="mt-0.5 text-sm text-content-secondary">
                                        {ui('Get new posts on Telegram')}
                                    </p>
                                </div>
                            </div>
                            <div className="mt-3 flex items-center justify-end gap-1 sm:mt-0">
                                <p className="mr-auto hidden text-xs text-content-hint sm:block">
                                    {connect?.qrCode && ui('Scan with your phone')}
                                </p>
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className={`inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-medium text-content-secondary hover:bg-surface-subtle hover:text-content ${pressable} [@media(pointer:fine)]:min-h-9`}
                                >
                                    {ui('Later')}
                                </button>
                                <a
                                    href={telegramHintHref(connect?.link)}
                                    {...(connect ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                                    aria-label={ui('Connect Telegram')}
                                    className={`inline-flex min-h-11 items-center justify-center rounded-lg bg-action px-3.5 text-sm font-semibold text-content-inverted hover:bg-action-hover ${pressable} [@media(pointer:fine)]:min-h-9`}
                                >
                                    {ui('Connect')}
                                </a>
                            </div>
                        </div>
                    </div>
                )}
            </aside>
        </div>
    );
}
