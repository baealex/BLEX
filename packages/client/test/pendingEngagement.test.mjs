import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    clearPendingEngagement,
    pendingEngagementDisposition,
    pendingEngagementLifetime,
    pendingEngagementStorageKey,
    readPendingEngagement,
    savePendingEngagement,
    submitPendingEngagementFormForPage,
    takePendingEngagement
} from '../src/features/engagement/ui/pending-engagement.ts';

function createStorage() {
    const values = new Map();
    return {
        getItem(key) {
            return values.get(key) ?? null;
        },
        setItem(key, value) {
            values.set(key, value);
        },
        removeItem(key) {
            values.delete(key);
        }
    };
}

const subscribeIntent = {
    action: 'subscribe',
    target: { kind: 'author', username: 'writer' },
    returnTo: '/@writer'
};

test('a pending action survives a fresh page read with its exact target and return path', () => {
    const storage = createStorage();
    assert.equal(savePendingEngagement(subscribeIntent, 100, storage), true);

    assert.deepEqual(readPendingEngagement(200, storage), {
        ...subscribeIntent,
        createdAt: 100
    });
});

test('a new prompt replaces the previous pending action', () => {
    const storage = createStorage();
    savePendingEngagement(
        {
            action: 'like',
            target: { kind: 'post', username: 'writer', slug: 'first-post' },
            returnTo: '/@writer/first-post'
        },
        100,
        storage
    );
    savePendingEngagement(subscribeIntent, 200, storage);

    assert.deepEqual(readPendingEngagement(300, storage), { ...subscribeIntent, createdAt: 200 });
});

test('an intent expires after thirty minutes and is removed', () => {
    const storage = createStorage();
    savePendingEngagement(subscribeIntent, 100, storage);

    assert.equal(readPendingEngagement(100 + pendingEngagementLifetime, storage), null);
    assert.equal(storage.getItem(pendingEngagementStorageKey), null);
});

test('an intent is removed before it can be sent and cannot be taken twice', async () => {
    const storage = createStorage();
    savePendingEngagement(subscribeIntent, 100, storage);
    const sent = [];
    const intent = takePendingEngagement(200, storage);
    assert.equal(storage.getItem(pendingEngagementStorageKey), null);
    await Promise.resolve().then(() => sent.push(intent));

    assert.equal(sent.length, 1);
    assert.equal(takePendingEngagement(200, storage), null);
});

test('a matching engagement form is submitted once after consuming its intent', () => {
    const storage = createStorage();
    savePendingEngagement(subscribeIntent, 100, storage);
    const submissions = [0, 0];
    const forms = submissions.map((_, index) => ({
        dataset: {
            blexEngagementAction: 'subscribe',
            blexEngagementUsername: 'writer'
        },
        querySelector() {
            return { getAttribute: () => 'false' };
        },
        requestSubmit() {
            assert.equal(storage.getItem(pendingEngagementStorageKey), null);
            submissions[index] += 1;
        }
    }));
    const submit = () =>
        submitPendingEngagementFormForPage(forms, 'reader', 'https://blex.invalid/@writer', () => {}, 200, storage);

    assert.equal(submit(), 'submitted');
    assert.deepEqual(submissions, [1, 0]);
    assert.equal(submit(), 'none');
    assert.deepEqual(submissions, [1, 0]);
});

test('already-pressed forms are discarded and nonmatching forms wait', () => {
    const storage = createStorage();
    savePendingEngagement(subscribeIntent, 100, storage);
    let submissions = 0;
    const form = {
        dataset: {
            blexEngagementAction: 'subscribe',
            blexEngagementUsername: 'writer'
        },
        querySelector() {
            return { getAttribute: () => 'true' };
        },
        requestSubmit() {
            submissions += 1;
        }
    };

    assert.equal(
        submitPendingEngagementFormForPage([form], 'reader', 'https://blex.invalid/@writer', () => {}, 200, storage),
        'discard'
    );
    assert.equal(submissions, 0);
    assert.equal(storage.getItem(pendingEngagementStorageKey), null);

    savePendingEngagement(subscribeIntent, 300, storage);
    assert.equal(
        submitPendingEngagementFormForPage(
            [{ ...form, dataset: { ...form.dataset, blexEngagementUsername: 'someone-else' } }],
            'reader',
            'https://blex.invalid/@writer',
            () => {},
            400,
            storage
        ),
        'wait'
    );
    assert.equal(submissions, 0);
    assert.notEqual(storage.getItem(pendingEngagementStorageKey), null);
});

test('closing the prompt or signing out clears the pending action', () => {
    const storage = createStorage();
    savePendingEngagement(subscribeIntent, 100, storage);

    assert.equal(clearPendingEngagement(storage), true);
    assert.equal(readPendingEngagement(200, storage), null);
});

test('a matching page performs only a new action, while mismatches, own targets, and existing state are discarded or held', () => {
    const likeIntent = {
        action: 'like',
        target: { kind: 'post', username: 'writer', slug: 'first-post' },
        returnTo: '/@writer/first-post'
    };
    const base = {
        viewerUsername: 'reader',
        currentUrl: 'https://blex.invalid/@writer/first-post',
        target: likeIntent.target,
        alreadyDone: false
    };
    const intent = { ...likeIntent, createdAt: 100 };

    assert.equal(pendingEngagementDisposition(intent, base), 'perform');
    assert.equal(
        pendingEngagementDisposition(intent, { ...base, target: { ...likeIntent.target, slug: 'another-post' } }),
        'wait'
    );
    assert.equal(pendingEngagementDisposition(intent, { ...base, currentUrl: 'https://blex.invalid/' }), 'wait');
    assert.equal(pendingEngagementDisposition(intent, { ...base, alreadyDone: true }), 'discard');
    assert.equal(pendingEngagementDisposition(intent, { ...base, viewerUsername: 'writer' }), 'discard');
});

test('unavailable or throwing session storage leaves the action flow without a pending intent', () => {
    const storage = {
        getItem() {
            throw new Error('blocked');
        },
        setItem() {
            throw new Error('blocked');
        },
        removeItem() {
            throw new Error('blocked');
        }
    };

    assert.equal(savePendingEngagement(subscribeIntent, 100, storage), false);
    assert.equal(readPendingEngagement(100, storage), null);
    assert.equal(takePendingEngagement(100, storage), null);
    assert.equal(clearPendingEngagement(storage), false);
    assert.equal(savePendingEngagement(subscribeIntent, 100, null), false);
});

test('a URL return path alone does not create an intent', () => {
    assert.equal(readPendingEngagement(100, createStorage()), null);
});
