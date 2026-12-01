import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDraftListLoader } from '../src/features/editor/utils/draftListLoader.ts';

const earlierDrafts = [{ url: 'earlier-draft', title: 'Earlier draft' }];
const latestDrafts = [{ url: 'latest-draft', title: 'Latest draft' }];

test('reopening the draft list keeps the latest drafts when an earlier response arrives last', async () => {
    const earlier = Promise.withResolvers();
    const latest = Promise.withResolvers();
    const requests = [earlier.promise, latest.promise];
    const updates = [];
    const loader = createDraftListLoader(
        () => requests.shift(),
        (state) => updates.push(state)
    );

    const firstLoad = loader.load();
    loader.cancel();
    const secondLoad = loader.load();
    latest.resolve(latestDrafts);
    await secondLoad;
    earlier.resolve(earlierDrafts);
    await firstLoad;

    assert.deepEqual(updates, [
        { status: 'loading' },
        { status: 'loading' },
        { status: 'loaded', drafts: latestDrafts }
    ]);
});

test('a superseded failure leaves the current draft request loading until it finishes', async () => {
    const earlier = Promise.withResolvers();
    const latest = Promise.withResolvers();
    const requests = [earlier.promise, latest.promise];
    const updates = [];
    const loader = createDraftListLoader(
        () => requests.shift(),
        (state) => updates.push(state)
    );

    const firstLoad = loader.load();
    const secondLoad = loader.load();
    earlier.reject(new Error('Earlier request failed'));
    await firstLoad;

    const error = new Error('Latest request failed');
    latest.reject(error);
    await secondLoad;

    assert.deepEqual(updates, [{ status: 'loading' }, { status: 'loading' }, { status: 'error', error }]);
});

test('closing the draft list discards a response even without reopening it', async () => {
    const request = Promise.withResolvers();
    const updates = [];
    const loader = createDraftListLoader(
        () => request.promise,
        (state) => updates.push(state)
    );

    const load = loader.load();
    loader.cancel();
    request.resolve(earlierDrafts);
    await load;

    assert.deepEqual(updates, [{ status: 'loading' }]);
});
