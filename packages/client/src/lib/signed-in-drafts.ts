export const postEditRecoveryPrefix = 'blex:post-edit-recovery';
export const postClassificationDraftsKey = 'blex:settings-post-classification-drafts';
export const commentDraftPrefix = 'blex:comment-draft';

export function removeSignedInDrafts(): void {
    try {
        for (const key of Object.keys(localStorage)) {
            if (key.startsWith(`${postEditRecoveryPrefix}:`)) localStorage.removeItem(key);
        }
    } catch {}
    try {
        for (const key of Object.keys(sessionStorage)) {
            if (key === postClassificationDraftsKey || key.startsWith(`${commentDraftPrefix}:`)) {
                sessionStorage.removeItem(key);
            }
        }
    } catch {}
}
