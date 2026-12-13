export const pendingEngagementStorageKey = 'blex:pending-engagement';
export const pendingEngagementLifetime = 30 * 60 * 1000;

export type EngagementTarget = { kind: 'author'; username: string } | { kind: 'post'; username: string; slug: string };

export type PendingEngagement =
    | {
          action: 'subscribe';
          target: { kind: 'author'; username: string };
          returnTo: string;
          createdAt: number;
      }
    | {
          action: 'like';
          target: { kind: 'post'; username: string; slug: string };
          returnTo: string;
          createdAt: number;
      };

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PendingEngagementPage {
    viewerUsername: string;
    currentUrl: string;
    target: EngagementTarget | null;
    alreadyDone: boolean | null;
}

export type PendingEngagementDisposition = 'wait' | 'discard' | 'perform';
export type PendingEngagementSubmission = 'none' | PendingEngagementDisposition | 'submitted';

export interface PendingEngagementFormLike {
    dataset: {
        blexEngagementAction?: string;
        blexEngagementUsername?: string;
        blexEngagementSlug?: string;
    };
    querySelector(selector: string): { getAttribute(name: string): string | null } | null;
    requestSubmit(): void;
}

function getStorage(storage?: StorageLike | null): StorageLike | null {
    if (storage !== undefined) return storage;
    try {
        return typeof window === 'undefined' ? null : window.sessionStorage;
    } catch {
        return null;
    }
}

function isLocalPath(value: unknown): value is string {
    return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.includes('\\');
}

function isTarget(value: unknown): value is EngagementTarget {
    if (typeof value !== 'object' || value === null) return false;
    const target = value as Record<string, unknown>;
    if (typeof target.username !== 'string' || !target.username) return false;
    if (target.kind === 'author') return true;
    return target.kind === 'post' && typeof target.slug === 'string' && Boolean(target.slug);
}

function parseIntent(value: unknown): PendingEngagement | null {
    if (typeof value !== 'object' || value === null) return null;
    const intent = value as Record<string, unknown>;
    if (!isLocalPath(intent.returnTo) || !Number.isSafeInteger(intent.createdAt) || !isTarget(intent.target))
        return null;
    if (intent.action === 'subscribe' && intent.target.kind === 'author') {
        return {
            action: 'subscribe',
            target: { kind: 'author', username: intent.target.username },
            returnTo: intent.returnTo,
            createdAt: intent.createdAt as number
        };
    }
    if (intent.action === 'like' && intent.target.kind === 'post') {
        return {
            action: 'like',
            target: { kind: 'post', username: intent.target.username, slug: intent.target.slug },
            returnTo: intent.returnTo,
            createdAt: intent.createdAt as number
        };
    }
    return null;
}

export function savePendingEngagement(
    intent: Omit<PendingEngagement, 'createdAt'>,
    now = Date.now(),
    storage?: StorageLike | null
): boolean {
    const resolvedStorage = getStorage(storage);
    if (!resolvedStorage) return false;
    const parsed = parseIntent({ ...intent, createdAt: now });
    if (!parsed) {
        clearPendingEngagement(resolvedStorage);
        return false;
    }
    try {
        resolvedStorage.setItem(pendingEngagementStorageKey, JSON.stringify(parsed));
        return true;
    } catch {
        clearPendingEngagement(resolvedStorage);
        return false;
    }
}

export function clearPendingEngagement(storage?: StorageLike | null): boolean {
    const resolvedStorage = getStorage(storage);
    if (!resolvedStorage) return true;
    try {
        resolvedStorage.removeItem(pendingEngagementStorageKey);
        return true;
    } catch {
        return false;
    }
}

export function readPendingEngagement(now = Date.now(), storage?: StorageLike | null): PendingEngagement | null {
    const resolvedStorage = getStorage(storage);
    if (!resolvedStorage) return null;
    let value: string | null;
    try {
        value = resolvedStorage.getItem(pendingEngagementStorageKey);
    } catch {
        return null;
    }
    if (!value) return null;
    let intent: PendingEngagement | null = null;
    try {
        intent = parseIntent(JSON.parse(value));
    } catch {
        intent = null;
    }
    if (!intent || now < intent.createdAt || now - intent.createdAt >= pendingEngagementLifetime) {
        clearPendingEngagement(resolvedStorage);
        return null;
    }
    return intent;
}

export function takePendingEngagement(now = Date.now(), storage?: StorageLike | null): PendingEngagement | null {
    const resolvedStorage = getStorage(storage);
    const intent = readPendingEngagement(now, resolvedStorage);
    if (!intent || !resolvedStorage) return null;
    try {
        resolvedStorage.removeItem(pendingEngagementStorageKey);
        return intent;
    } catch {
        return null;
    }
}

function submitIntentForPage(
    intent: PendingEngagement,
    page: PendingEngagementPage,
    submit: (intent: PendingEngagement) => void,
    now: number,
    storage?: StorageLike | null
): PendingEngagementSubmission {
    const disposition = pendingEngagementDisposition(intent, page);
    if (disposition === 'wait') return disposition;
    if (disposition === 'discard') {
        clearPendingEngagement(storage);
        return disposition;
    }
    const claimed = takePendingEngagement(now, storage);
    if (!claimed) return 'none';
    submit(claimed);
    return 'submitted';
}

export function submitPendingEngagementFormForPage(
    forms: Iterable<PendingEngagementFormLike>,
    viewerUsername: string,
    currentUrl: string,
    onSubmitting: (intent: PendingEngagement) => void,
    now = Date.now(),
    storage?: StorageLike | null
): PendingEngagementSubmission {
    const intent = readPendingEngagement(now, storage);
    if (!intent) return 'none';
    let matchedForm: PendingEngagementFormLike | null = null;
    for (const form of forms) {
        if (form.dataset.blexEngagementAction !== intent.action) continue;
        if (form.dataset.blexEngagementUsername !== intent.target.username) continue;
        if (intent.action === 'like' && form.dataset.blexEngagementSlug !== intent.target.slug) continue;
        matchedForm = form;
        break;
    }
    const username = matchedForm?.dataset.blexEngagementUsername;
    const slug = matchedForm?.dataset.blexEngagementSlug;
    const target: EngagementTarget | null = !username
        ? null
        : intent.action === 'subscribe'
          ? { kind: 'author', username }
          : slug
            ? { kind: 'post', username, slug }
            : null;
    const pressed = matchedForm?.querySelector('button[aria-pressed]')?.getAttribute('aria-pressed');
    const alreadyDone = pressed === 'true' ? true : pressed === 'false' ? false : null;
    return submitIntentForPage(
        intent,
        { viewerUsername, currentUrl, target, alreadyDone },
        (claimed) => {
            if (!matchedForm) return;
            onSubmitting(claimed);
            matchedForm.requestSubmit();
        },
        now,
        storage
    );
}

function matchesReturnPath(returnTo: string, currentUrl: string): boolean {
    try {
        const expected = new URL(returnTo, 'https://blex.invalid');
        const current = new URL(currentUrl, 'https://blex.invalid');
        return expected.pathname === current.pathname && expected.search === current.search;
    } catch {
        return false;
    }
}

function matchesTarget(intent: PendingEngagement, target: EngagementTarget): boolean {
    if (intent.action !== 'subscribe' && intent.action !== 'like') return false;
    if (intent.target.kind !== target.kind || intent.target.username !== target.username) return false;
    return intent.target.kind === 'author' || (target.kind === 'post' && intent.target.slug === target.slug);
}

export function pendingEngagementDisposition(
    intent: PendingEngagement,
    page: PendingEngagementPage
): PendingEngagementDisposition {
    if (intent.target.username === page.viewerUsername) return 'discard';
    if (
        !matchesReturnPath(intent.returnTo, page.currentUrl) ||
        !page.target ||
        !matchesTarget(intent, page.target) ||
        page.alreadyDone === null
    )
        return 'wait';
    return page.alreadyDone ? 'discard' : 'perform';
}
