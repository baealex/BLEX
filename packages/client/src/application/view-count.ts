import type { ViewTicket } from '@blex/contracts/visits';

/** How long a page must be on screen, in total, before it counts. The server holds the ticket to the same time. */
export const readingMs = 10_000;
/** The only thing kept in the browser: which pages counted today, dropped once a page opens on a later day. */
export const countedViewsKey = 'blex-counted-views';
const keptKeys = 500;

/** What counting needs from the browser, so it can be followed without one. */
export interface ViewCountEnvironment {
    visible: () => boolean;
    now: () => number;
    setTimer: (run: () => void, ms: number) => number;
    clearTimer: (id: number) => void;
    /** Calls `shown` and `hidden` as the page comes on and off screen, until the returned function is called. */
    watch: (shown: () => void, hidden: () => void) => () => void;
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
    /** Whether the server took the ticket. */
    send: (ticket: string) => Promise<boolean>;
}

// Pages counted since this tab loaded the site, for when the browser keeps nothing.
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

/** Drops an earlier day's record, or one this code cannot read, as soon as a page opens on a later day. */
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
        // A tab left open since yesterday keeps today's record.
        if (typeof recordDay !== 'string' || recordDay < day) storage?.removeItem(countedViewsKey);
    } catch {
        // Blocked storage keeps nothing to drop.
    }
}

function rememberCounted(storage: ViewCountEnvironment['storage'], day: string, key: string): void {
    try {
        const keys = [...countedToday(storage, day), key].slice(-keptKeys);
        storage?.setItem(countedViewsKey, JSON.stringify({ day, keys }));
    } catch {
        // A full or blocked storage only means this browser may count the page again today.
    }
}

function browserEnvironment(): ViewCountEnvironment {
    let storage: Storage | null = null;
    try {
        storage = window.localStorage;
    } catch {
        // Storage can be blocked, and then only this tab remembers what counted.
    }
    return {
        visible: () => document.visibilityState === 'visible',
        now: () => performance.now(),
        setTimer: (run, ms) => window.setTimeout(run, ms),
        clearTimer: (id) => window.clearTimeout(id),
        watch(shown, hidden) {
            const changed = () => (document.visibilityState === 'visible' ? shown() : hidden());
            // A page leaving for the back-forward cache stops before it turns hidden, and resumes when restored.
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

/**
 * Counts a page once it has been on screen for `readingMs`, adding up the time it was shown, unless this browser
 * counted it already that day. The page is remembered only after the server took its ticket, so a failed send
 * leaves the next visit free to count. Returns a function that stops counting when the reader leaves.
 */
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
        // Another tab may have counted the same page meanwhile.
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
