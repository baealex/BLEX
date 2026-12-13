export interface EditorConflictSnapshot {
    title: string;
    subtitle: string;
    url: string;
    content: string;
    description: string;
    tags: string[];
    seriesUrl: string;
    coverImage: string | null;
    pendingCover: string;
    hide: boolean;
    advertise: boolean;
    allowComments: boolean;
    coverLayout: string;
    coverImagePosition: string;
    coverImageRatio: string;
    reservedDate: string;
}

export interface VersionedEditorCopy {
    url: string;
    updatedDate: string;
    publishedDate: string | null;
    image?: string | null;
    snapshot: EditorConflictSnapshot;
}

export interface EditorSaveHistory {
    unknownAttempts: EditorConflictSnapshot[];
}

export const clearUnknownSaveAttempts = (history?: EditorSaveHistory) => {
    if (history) history.unknownAttempts.length = 0;
};

export const isUnknownSaveOutcome = (error: unknown) => {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as {
        code?: unknown;
        message?: unknown;
        name?: unknown;
        request?: unknown;
        response?: unknown;
    };
    if (candidate.response) return false;
    if (candidate.request) return true;
    if (['ERR_NETWORK', 'ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE'].includes(String(candidate.code))) {
        return true;
    }
    return (
        candidate.name === 'TypeError' &&
        typeof candidate.message === 'string' &&
        /failed to fetch|network/i.test(candidate.message)
    );
};

export async function sendEditorSave<T>(
    history: EditorSaveHistory | undefined,
    attempted: EditorConflictSnapshot | undefined,
    send: () => Promise<T>
): Promise<T> {
    try {
        const result = await send();
        clearUnknownSaveAttempts(history);
        return result;
    } catch (error) {
        if (history && attempted && isUnknownSaveOutcome(error)) history.unknownAttempts.push(attempted);
        throw error;
    }
}

interface SnapshotFields extends Omit<EditorConflictSnapshot, 'tags' | 'reservedDate' | 'coverImage' | 'pendingCover'> {
    tags: string[] | string;
    reservedDate?: string | null;
    coverImage?: string | null;
    pendingCover?: string;
    imageDeleted?: boolean;
}

export const editorConflictSnapshot = (fields: SnapshotFields): EditorConflictSnapshot => ({
    title: fields.title,
    subtitle: fields.subtitle,
    url: fields.url,
    content: fields.content,
    description: fields.description,
    tags: (Array.isArray(fields.tags) ? fields.tags : fields.tags.split(','))
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean)
        .sort(),
    seriesUrl: fields.seriesUrl,
    coverImage: fields.imageDeleted ? null : (fields.coverImage ?? null),
    pendingCover: fields.pendingCover ?? '',
    hide: fields.hide,
    advertise: fields.advertise,
    allowComments: fields.allowComments,
    coverLayout: fields.coverLayout,
    coverImagePosition: fields.coverImagePosition,
    coverImageRatio: fields.coverImageRatio,
    reservedDate: normalizeDate(fields.reservedDate ?? '')
});

export const sameEditorSnapshot = (left: EditorConflictSnapshot, right: EditorConflictSnapshot) =>
    JSON.stringify({ ...left, content: normalizeEditorHtml(left.content) }) ===
    JSON.stringify({ ...right, content: normalizeEditorHtml(right.content) });

export const snapshotAfterEditorSave = (
    snapshot: EditorConflictSnapshot,
    saved: { url?: string; image?: string | null }
): EditorConflictSnapshot => ({
    ...snapshot,
    url: saved.url || snapshot.url,
    coverImage: saved.image === undefined ? snapshot.coverImage : saved.image,
    pendingCover: ''
});

export const isConflictError = (error: unknown) => {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as { errorCode?: unknown; response?: { data?: unknown } };
    const body = candidate.response?.data;
    return (
        candidate.errorCode === 'error:CF' ||
        (typeof body === 'object' && body !== null && 'errorCode' in body && body.errorCode === 'error:CF')
    );
};

export const classifyEditorConflict = (
    attempted: EditorConflictSnapshot,
    lastSynced: EditorConflictSnapshot,
    server: EditorConflictSnapshot,
    unknownAttempts: readonly EditorConflictSnapshot[] = []
): 'already-saved' | 'safe-retry' | 'conflict' => {
    if (sameEditorSnapshot(attempted, server)) return 'already-saved';
    if (
        sameEditorSnapshot(lastSynced, server) ||
        unknownAttempts.some((snapshot) => sameEditorSnapshot(snapshot, server))
    ) {
        return 'safe-retry';
    }
    return 'conflict';
};

export interface ConflictResolutionOptions<T extends VersionedEditorCopy> {
    attempted: EditorConflictSnapshot;
    lastSynced: EditorConflictSnapshot;
    fetchLatest: () => Promise<T>;
    send: (
        expectedUpdatedDate: string | undefined,
        forceDraftRevision: boolean
    ) => Promise<{ updatedDate: string; image?: string | null }>;
    onVersion: (copy: T) => void;
    onSaved: (copy: T | { updatedDate: string; image?: string | null }, snapshot: EditorConflictSnapshot) => void;
    onConflict: (copy: T, snapshot: EditorConflictSnapshot) => void;
    overwrite?: boolean;
    saveHistory?: EditorSaveHistory;
}

export async function resolveObservedEditorConflict<T extends VersionedEditorCopy>({
    attempted,
    lastSynced,
    fetchLatest,
    send,
    onVersion,
    onSaved,
    onConflict,
    overwrite = false,
    saveHistory
}: ConflictResolutionOptions<T>): Promise<'saved' | 'conflict'> {
    if (overwrite) clearUnknownSaveAttempts(saveHistory);
    const latest = await fetchLatest();
    onVersion(latest);
    if (overwrite) {
        onConflict(latest, attempted);
        return 'conflict';
    }

    const resolution = classifyEditorConflict(attempted, lastSynced, latest.snapshot, saveHistory?.unknownAttempts);
    if (resolution === 'already-saved') {
        clearUnknownSaveAttempts(saveHistory);
        onSaved(latest, attempted);
        return 'saved';
    }
    if (resolution === 'conflict') {
        onConflict(latest, attempted);
        return 'conflict';
    }

    try {
        const result = await sendEditorSave(saveHistory, attempted, () => send(latest.updatedDate, false));
        onSaved(result, attempted);
        return 'saved';
    } catch (error) {
        if (!isConflictError(error)) throw error;
    }

    const newer = await fetchLatest();
    onVersion(newer);
    if (sameEditorSnapshot(attempted, newer.snapshot)) {
        clearUnknownSaveAttempts(saveHistory);
        onSaved(newer, attempted);
        return 'saved';
    }
    onConflict(newer, attempted);
    return 'conflict';
}

export async function saveWithConflictResolution<T extends VersionedEditorCopy>({
    expectedUpdatedDate,
    ...options
}: ConflictResolutionOptions<T> & { expectedUpdatedDate?: string }): Promise<'saved' | 'conflict'> {
    if (options.overwrite) clearUnknownSaveAttempts(options.saveHistory);
    try {
        const result = await sendEditorSave(options.saveHistory, options.attempted, () =>
            options.send(expectedUpdatedDate, options.overwrite ?? false)
        );
        options.onSaved(result, options.attempted);
        return 'saved';
    } catch (error) {
        if (!isConflictError(error)) throw error;
    }
    return resolveObservedEditorConflict(options);
}

export interface SaveQueue {
    current: Promise<unknown>;
}

export function runSerializedSave<T>(queue: SaveQueue, save: () => Promise<T>): Promise<T> {
    const result = queue.current.catch(() => undefined).then(save);
    queue.current = result.then(
        () => undefined,
        () => undefined
    );
    return result;
}

export const plainTextFromHtml = (html: string) =>
    decodeEntities(
        html
            .replace(/<\/(?:p|div|li|h[1-6]|blockquote|pre|tr)>/gi, '\n')
            .replace(/<br\s*\/?\s*>/gi, '\n')
            .replace(/<[^>]*>/g, '')
    )
        .replace(/\n{3,}/g, '\n\n')
        .trim();

export const conflictTextPreview = (
    saved: EditorConflictSnapshot,
    screen: EditorConflictSnapshot
): { kind: 'body' | 'title' | 'settings'; saved: string; screen: string } => {
    const savedBody = plainTextFromHtml(saved.content);
    const screenBody = plainTextFromHtml(screen.content);
    const difference = firstDifference(savedBody, screenBody);
    if (difference >= 0) {
        return {
            kind: 'body',
            saved: aroundDifference(savedBody, difference),
            screen: aroundDifference(screenBody, difference)
        };
    }
    if (saved.title !== screen.title) {
        return { kind: 'title', saved: saved.title, screen: screen.title };
    }
    return { kind: 'settings', saved: '', screen: '' };
};

const normalizeEditorHtml = (html: string) => {
    const tokens: string[] = [];
    const voidTags = new Set([
        'area',
        'base',
        'br',
        'col',
        'embed',
        'hr',
        'img',
        'input',
        'link',
        'meta',
        'param',
        'source',
        'track',
        'wbr'
    ]);
    const parts = html.match(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>|[^<]+|</gi) ?? [];
    for (const part of parts) {
        if (part.startsWith('<!--') || /^<!|^<\?/.test(part)) continue;
        if (!part.startsWith('<')) {
            tokens.push(`text:${JSON.stringify(decodeEntities(part))}`);
            continue;
        }

        const tag = part.match(/^<\s*(\/?)\s*([\w:-]+)([\s\S]*?)>$/);
        if (!tag) {
            tokens.push(part);
            continue;
        }
        const name = tag[2].toLowerCase();
        if (tag[1]) {
            if (!voidTags.has(name)) tokens.push(`</${name}>`);
            continue;
        }

        const attributes: Record<string, string> = {};
        const source = tag[3].replace(/\/\s*$/, '');
        const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
        for (const match of source.matchAll(pattern)) {
            const key = match[1].toLowerCase();
            const value = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
            attributes[key] = key === 'style' ? value.replace(/\s*:\s*/g, ':').replace(/\s*;\s*/g, ';') : value;
        }

        if (name === 'a' && attributes.target === '_blank') attributes.rel = 'noopener noreferrer';
        if (name === 'img') {
            const lazySource = attributes['data-src'];
            if (lazySource && isSafeMediaSource(lazySource)) {
                attributes.src = lazySource;
                attributes.loading ??= 'lazy';
            }
            delete attributes['data-src'];
        }

        const serialized = Object.entries(attributes)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
            .join(' ');
        tokens.push(`<${name}${serialized ? ` ${serialized}` : ''}>`);
    }
    return tokens.join('');
};

const isSafeMediaSource = (value: string) => {
    const input = value.trim();
    if (!input || /^[/\\]{2}/.test(input) || /[\\\u0000-\u001f\u007f]/.test(input)) return false;
    try {
        const url = new URL(input, 'https://blex.invalid');
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
};

const normalizeDate = (value: string) => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isFinite(date.valueOf()) ? date.toISOString() : value;
};

const decodeEntities = (text: string) =>
    text.replace(/&(#(?:x[\da-f]+|\d+)|amp|lt|gt|quot|apos|nbsp);/gi, (entity, code: string) => {
        const lower = code.toLowerCase();
        if (lower === 'amp') return '&';
        if (lower === 'lt') return '<';
        if (lower === 'gt') return '>';
        if (lower === 'quot') return '"';
        if (lower === 'apos') return "'";
        if (lower === 'nbsp') return '\u00a0';
        const numeric = lower.startsWith('#x')
            ? Number.parseInt(lower.slice(2), 16)
            : Number.parseInt(lower.slice(1), 10);
        return Number.isInteger(numeric) && numeric >= 0 && numeric <= 0x10ffff
            ? String.fromCodePoint(numeric)
            : entity;
    });

const firstDifference = (left: string, right: string) => {
    const length = Math.min(left.length, right.length);
    for (let index = 0; index < length; index += 1) {
        if (left[index] !== right[index]) return index;
    }
    return left.length === right.length ? -1 : length;
};

const aroundDifference = (text: string, index: number) => {
    const start = Math.max(0, index - 60);
    const end = Math.min(text.length, index + 60);
    return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
};
