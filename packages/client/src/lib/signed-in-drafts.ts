export const postEditRecoveryPrefix = 'blex:post-edit-recovery';
export const postClassificationDraftsKey = 'blex:settings-post-classification-drafts';

export function removeSignedInDrafts(): void {
    try {
        for (const key of Object.keys(localStorage)) {
            if (key.startsWith(`${postEditRecoveryPrefix}:`)) localStorage.removeItem(key);
        }
    } catch {}
    try {
        sessionStorage.removeItem(postClassificationDraftsKey);
    } catch {}
}
