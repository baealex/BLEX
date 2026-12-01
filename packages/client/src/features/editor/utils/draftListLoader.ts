import type { DraftSummary } from '~/lib/api/posts';

type DraftListUpdate =
    | { status: 'loading' }
    | { status: 'loaded'; drafts: DraftSummary[] }
    | { status: 'error'; error: unknown };

export function createDraftListLoader(
    readDrafts: () => Promise<DraftSummary[]>,
    update: (state: DraftListUpdate) => void
) {
    let requestId = 0;

    return {
        async load() {
            const request = ++requestId;
            update({ status: 'loading' });

            let result: DraftListUpdate;
            try {
                result = { status: 'loaded', drafts: await readDrafts() };
            } catch (error) {
                result = { status: 'error', error };
            }

            if (request === requestId) update(result);
        },
        cancel() {
            requestId += 1;
        }
    };
}
