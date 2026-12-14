import { commentDraftPrefix } from '../../../lib/signed-in-drafts.ts';

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function tabStorage(): DraftStorage | null {
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
}

export function commentDraftKey(username: string, postPath: string): string {
    return `${commentDraftPrefix}:${username}:${postPath}`;
}

export function readCommentDraft(key: string, storage = tabStorage()): string {
    try {
        return storage?.getItem(key) ?? '';
    } catch {
        return '';
    }
}

export function writeCommentDraft(key: string, text: string, storage = tabStorage()): void {
    try {
        if (text.trim()) storage?.setItem(key, text);
        else storage?.removeItem(key);
    } catch {}
}
