export const telegramHintFallbackHref = '/settings/integration';

export interface TelegramConnectDetails {
    link: string;
    qrCode: string | null;
}

export function isTelegramConnectLink(value: unknown): value is string {
    if (typeof value !== 'string' || !value.startsWith('https://t.me/')) return false;
    try {
        const link = new URL(value);
        return link.protocol === 'https:' && link.hostname === 't.me' && !link.port && !link.username && !link.password;
    } catch {
        return false;
    }
}

export function parseTelegramConnectResponse(value: unknown): TelegramConnectDetails | null {
    if (!value || typeof value !== 'object') return null;
    const response = value as { status?: unknown; body?: unknown };
    if (response.status !== 'DONE' || !response.body || typeof response.body !== 'object') return null;
    const body = response.body as { token?: unknown; link?: unknown; qrCode?: unknown };
    if (typeof body.token !== 'string' || !/^[a-zA-Z0-9]{6}$/.test(body.token) || !isTelegramConnectLink(body.link))
        return null;
    return {
        link: body.link,
        qrCode: typeof body.qrCode === 'string' && body.qrCode.startsWith('data:image/png;base64,') ? body.qrCode : null
    };
}

export function telegramHintHref(link: string | null | undefined): string {
    return isTelegramConnectLink(link) ? link : telegramHintFallbackHref;
}

interface TelegramConnectionPollerOptions {
    check: () => Promise<boolean>;
    onConnected: () => void;
    schedule: (callback: () => void, delayMs: number) => unknown;
    cancel: (timer: unknown) => void;
    now: () => number;
    intervalMs?: number;
    maxVisibleMs?: number;
}

export function createTelegramConnectionPoller({
    check,
    onConnected,
    schedule,
    cancel,
    now,
    intervalMs = 3_000,
    maxVisibleMs = 120_000
}: TelegramConnectionPollerOptions) {
    let started = false;
    let stopped = false;
    let visible = false;
    let visibleSince = 0;
    let visibleElapsed = 0;
    let checking = false;
    let checkPending = false;
    let intervalTimer: unknown;
    let deadlineTimer: unknown;

    const remainingVisibleTime = () =>
        Math.max(0, maxVisibleMs - visibleElapsed - (visible ? now() - visibleSince : 0));

    const clearTimers = () => {
        if (intervalTimer !== undefined) cancel(intervalTimer);
        if (deadlineTimer !== undefined) cancel(deadlineTimer);
        intervalTimer = undefined;
        deadlineTimer = undefined;
    };

    const stop = () => {
        if (stopped) return;
        if (visible) visibleElapsed += now() - visibleSince;
        visible = false;
        stopped = true;
        clearTimers();
    };

    const scheduleNextCheck = () => {
        intervalTimer = schedule(() => {
            intervalTimer = undefined;
            if (stopped || !visible) return;
            void runCheck();
            scheduleNextCheck();
        }, intervalMs);
    };

    const scheduleDeadline = () => {
        deadlineTimer = schedule(() => {
            deadlineTimer = undefined;
            if (stopped || !visible) return;
            if (remainingVisibleTime() === 0) {
                stop();
                return;
            }
            scheduleDeadline();
        }, remainingVisibleTime());
    };

    async function runCheck() {
        if (stopped || !visible) return;
        if (checking) {
            checkPending = true;
            return;
        }
        checking = true;
        try {
            const connected = await check();
            if (stopped || !visible) return;
            if (connected) {
                stop();
                onConnected();
                return;
            }
            if (remainingVisibleTime() === 0) stop();
        } catch {
            stop();
        } finally {
            checking = false;
            if (!stopped && visible && checkPending) {
                checkPending = false;
                void runCheck();
            }
        }
    }

    const resume = () => {
        if (stopped || visible || remainingVisibleTime() === 0) {
            if (remainingVisibleTime() === 0) stop();
            return;
        }
        visible = true;
        visibleSince = now();
        void runCheck();
        scheduleNextCheck();
        scheduleDeadline();
    };

    return {
        start(initiallyVisible: boolean) {
            if (started || stopped) return;
            started = true;
            if (initiallyVisible) resume();
        },
        setVisible(nextVisible: boolean) {
            if (!started || stopped || nextVisible === visible) return;
            if (nextVisible) {
                resume();
                return;
            }
            visibleElapsed += now() - visibleSince;
            visible = false;
            checkPending = false;
            clearTimers();
            if (remainingVisibleTime() === 0) stop();
        },
        stop
    };
}
