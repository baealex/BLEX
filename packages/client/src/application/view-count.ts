import type { ViewTicket } from '@blex/contracts/visits';

export const readingMs = 10_000;
export const countedViewsKey = 'blex-counted-views';
const keptKeys = 500;

export interface ViewCountEnvironment {
    visible: () => boolean;
    now: () => number;
    setTimer: (run: () => void, ms: number) => number;
    clearTimer: (id: number) => void;
    watch: (shown: () => void, hidden: () => void) => () => void;
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
    send: (ticket: string) => Promise<boolean>;
}

const countedHere = new Set<string>();

function countedToday(storage: ViewCountEnvironment['storage'], day: string): string[] {
    try {
        const value: unknown = JSON.parse(storage?.getItem(countedViewsKey) ?? 'null');
        if (!value || typeof value !== 'object') return [];
        const record = value as { day?: unknown; keys?: unknown };
        if (record.day !== day || !Array.isArray(record.keys)) return [];
        return record.keys.filter((key): key is string => typeof key === 'string');
    } catch {
        return [];
    }
}

function forgetEarlierDays(storage: ViewCountEnvironment['storage'], day: string): void {
    try {
        const stored = storage?.getItem(countedViewsKey);
        if (stored === null || stored === undefined) return;
        let recordDay: unknown;
        try {
            recordDay = (JSON.parse(stored) as { day?: unknown } | null)?.day;
        } catch {
            recordDay = undefined;
        }
        if (typeof recordDay !== 'string' || recordDay < day) storage?.removeItem(countedViewsKey);
    } catch {}
}

function rememberCounted(storage: ViewCountEnvironment['storage'], day: string, key: string): void {
    try {
        const keys = [...countedToday(storage, day), key].slice(-keptKeys);
        storage?.setItem(countedViewsKey, JSON.stringify({ day, keys }));
    } catch {}
}

function browserEnvironment(): ViewCountEnvironment {
    let storage: Storage | null = null;
    try {
        storage = window.localStorage;
    } catch {}
    return {
        visible: () => document.visibilityState === 'visible',
        now: () => performance.now(),
        setTimer: (run, ms) => window.setTimeout(run, ms),
        clearTimer: (id) => window.clearTimeout(id),
        watch(shown, hidden) {
            const changed = () => (document.visibilityState === 'visible' ? shown() : hidden());
            document.addEventListener('visibilitychange', changed);
            window.addEventListener('pagehide', hidden);
            window.addEventListener('pageshow', changed);
            return () => {
                document.removeEventListener('visibilitychange', changed);
                window.removeEventListener('pagehide', hidden);
                window.removeEventListener('pageshow', changed);
            };
        },
        storage,
        async send(ticket) {
            try {
                const response = await fetch('/v1/views', {
                    method: 'POST',
                    body: ticket,
                    headers: { 'Content-Type': 'text/plain' },
                    credentials: 'same-origin',
                    keepalive: true
                });
                return response.ok;
            } catch {
                return false;
            }
        }
    };
}

export function countView(view: ViewTicket, environment: ViewCountEnvironment = browserEnvironment()): () => void {
    const { storage } = environment;
    const here = `${view.day}|${view.key}`;
    forgetEarlierDays(storage, view.day);
    if (countedHere.has(here) || countedToday(storage, view.day).includes(view.key)) return () => undefined;

    let shownFor = 0;
    let shownSince: number | null = null;
    let timer: number | null = null;
    let stopped = false;
    let unwatch: (() => void) | null = null;

    const hidden = () => {
        if (shownSince !== null) shownFor += environment.now() - shownSince;
        shownSince = null;
        if (timer !== null) environment.clearTimer(timer);
        timer = null;
    };
    const stop = () => {
        stopped = true;
        hidden();
        unwatch?.();
    };
    const counted = () => {
        stop();
        if (countedHere.has(here) || countedToday(storage, view.day).includes(view.key)) return;
        void environment.send(view.ticket).then((accepted) => {
            if (!accepted) return;
            countedHere.add(here);
            rememberCounted(storage, view.day, view.key);
        });
    };
    const shown = () => {
        if (stopped || shownSince !== null || !environment.visible()) return;
        shownSince = environment.now();
        timer = environment.setTimer(counted, Math.max(0, readingMs - shownFor));
    };

    unwatch = environment.watch(shown, hidden);
    shown();
    return stop;
}
