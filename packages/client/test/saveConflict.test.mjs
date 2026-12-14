import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    classifyEditorConflict,
    editorConflictSnapshot,
    runSerializedSave,
    saveWithConflictResolution,
    snapshotAfterEditorSave
} from '../src/features/editor/utils/saveConflict.ts';
import { EditorRequestError } from '../src/features/editor/utils/requestError.ts';

const snapshot = (overrides = {}) =>
    editorConflictSnapshot({
        title: 'Title',
        subtitle: '',
        url: 'post',
        content: '<p>Body</p>',
        metaDescription: '',
        tags: ['one'],
        seriesUrl: '',
        coverImage: null,
        hide: false,
        advertise: false,
        allowComments: true,
        coverLayout: 'default',
        coverImagePosition: 'right',
        coverImageRatio: 'auto',
        reservedDate: '',
        ...overrides
    });

const copy = (updatedDate, value) => ({ updatedDate, publishedDate: null, snapshot: value });
const conflictError = () => new EditorRequestError({ status: 'ERROR', errorCode: 'error:CF' });

test('treats a CF as a lost response when the server has the attempted content', async () => {
    const attempted = snapshot({ content: '<p>Saved text</p>' });
    const events = [];
    let sends = 0;
    const result = await saveWithConflictResolution({
        expectedUpdatedDate: 'v1',
        attempted,
        lastSynced: snapshot(),
        fetchLatest: async () => copy('v2', attempted),
        send: async () => {
            sends += 1;
            throw conflictError();
        },
        onVersion: (value) => events.push(['version', value.updatedDate]),
        onSaved: (value) => events.push(['saved', value.updatedDate]),
        onConflict: () => events.push(['conflict'])
    });

    assert.equal(result, 'saved');
    assert.equal(sends, 1);
    assert.deepEqual(events, [
        ['version', 'v2'],
        ['saved', 'v2']
    ]);
});

test('retries safely when the server matches an earlier save whose response was lost', async () => {
    const lastSynced = snapshot();
    const unknownAttempt = snapshot({ content: '<p>Sent, but not confirmed</p>' });
    const history = { unknownAttempts: [] };
    const networkError = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });

    await assert.rejects(
        saveWithConflictResolution({
            expectedUpdatedDate: 'v1',
            attempted: unknownAttempt,
            lastSynced,
            saveHistory: history,
            fetchLatest: async () => copy('unused', lastSynced),
            send: async () => {
                throw networkError;
            },
            onVersion: () => undefined,
            onSaved: () => undefined,
            onConflict: () => undefined
        }),
        networkError
    );
    assert.deepEqual(history.unknownAttempts, [unknownAttempt]);

    const secondUnknownAttempt = snapshot({ content: '<p>Two saves whose results are unknown</p>' });
    await assert.rejects(
        saveWithConflictResolution({
            expectedUpdatedDate: 'v1',
            attempted: secondUnknownAttempt,
            lastSynced,
            saveHistory: history,
            fetchLatest: async () => copy('unused', lastSynced),
            send: async () => {
                throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
            },
            onVersion: () => undefined,
            onSaved: () => undefined,
            onConflict: () => undefined
        })
    );
    assert.deepEqual(history.unknownAttempts, [unknownAttempt, secondUnknownAttempt]);

    const currentAttempt = snapshot({ content: '<p>Sent, but not confirmed</p><p>Kept typing</p>' });
    const expected = [];
    const result = await saveWithConflictResolution({
        expectedUpdatedDate: 'v1',
        attempted: currentAttempt,
        lastSynced,
        saveHistory: history,
        fetchLatest: async () => copy('v2', unknownAttempt),
        send: async (version) => {
            expected.push(version);
            if (expected.length === 1) throw conflictError();
            return { updatedDate: 'v3' };
        },
        onVersion: () => undefined,
        onSaved: () => undefined,
        onConflict: () => undefined
    });

    assert.equal(result, 'saved');
    assert.deepEqual(expected, ['v1', 'v2']);
    assert.deepEqual(history.unknownAttempts, []);
});

test('keeps a genuine different server copy in conflict after a lost response', async () => {
    const lastSynced = snapshot();
    const unknownAttempt = snapshot({ content: '<p>This tab sent before disconnecting</p>' });
    const history = { unknownAttempts: [] };
    await assert.rejects(
        saveWithConflictResolution({
            expectedUpdatedDate: 'v1',
            attempted: unknownAttempt,
            lastSynced,
            saveHistory: history,
            fetchLatest: async () => copy('unused', lastSynced),
            send: async () => {
                throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
            },
            onVersion: () => undefined,
            onSaved: () => undefined,
            onConflict: () => undefined
        })
    );

    const remote = copy('v2', snapshot({ content: '<p>Other tab changed this text</p>' }));
    let conflicts = 0;
    const result = await saveWithConflictResolution({
        expectedUpdatedDate: 'v1',
        attempted: snapshot({ content: '<p>This tab continued typing</p>' }),
        lastSynced,
        saveHistory: history,
        fetchLatest: async () => remote,
        send: async () => {
            throw conflictError();
        },
        onVersion: () => undefined,
        onSaved: () => undefined,
        onConflict: (value) => {
            conflicts += 1;
            assert.equal(value.updatedDate, 'v2');
        }
    });

    assert.equal(result, 'conflict');
    assert.equal(conflicts, 1);
});

test('does not remember a save rejected with an answered validation error', async () => {
    const history = { unknownAttempts: [] };
    const error = new EditorRequestError({ status: 'ERROR', errorCode: 'error:VF' });
    await assert.rejects(
        saveWithConflictResolution({
            expectedUpdatedDate: 'v1',
            attempted: snapshot({ title: 'Rejected title' }),
            lastSynced: snapshot(),
            saveHistory: history,
            fetchLatest: async () => copy('unused', snapshot()),
            send: async () => {
                throw error;
            },
            onVersion: () => undefined,
            onSaved: () => undefined,
            onConflict: () => undefined
        }),
        error
    );
    assert.deepEqual(history.unknownAttempts, []);
});

test('clears old unknown attempts before a deliberate overwrite', async () => {
    const history = { unknownAttempts: [snapshot({ content: '<p>Old uncertain content</p>' })] };
    const result = await saveWithConflictResolution({
        expectedUpdatedDate: 'v2',
        attempted: snapshot({ content: '<p>Chosen screen content</p>' }),
        lastSynced: snapshot(),
        saveHistory: history,
        overwrite: true,
        fetchLatest: async () => copy('v3', snapshot({ content: '<p>Newer remote content</p>' })),
        send: async () => {
            throw conflictError();
        },
        onVersion: () => undefined,
        onSaved: () => undefined,
        onConflict: () => undefined
    });

    assert.equal(result, 'conflict');
    assert.deepEqual(history.unknownAttempts, []);
});

test('compares ordinary editor HTML across server link and image sanitization without hiding text edits', () => {
    const sentHtml =
        '<h2>Heading</h2><p style="text-align: center"><a href="https://example.com/path?a=1&amp;b=2" target="_blank" rel="nofollow">Link</a></p><ul><li>One</li><li>Two</li></ul><pre><code class="language-js">const x = 1;</code></pre><figure style="display: flex; justify-content: center; gap: 1rem"><img src="https://example.com/image.png" data-size="large" alt="Image" style="aspect-ratio: 16 / 9; object-fit: cover"></figure>';
    const storedHtml =
        '<h2>Heading</h2><p style="text-align:center"><a href="https://example.com/path?a=1&amp;b=2" rel="noopener noreferrer" target="_blank">Link</a></p><ul><li>One</li><li>Two</li></ul><pre><code class="language-js">const x = 1;</code></pre><figure style="display:flex;justify-content:center;gap:1rem"><img src="https://example.com/image.png" data-size="large" alt="Image" style="aspect-ratio:16 / 9;object-fit:cover" /></figure>';
    const attempted = snapshot({ content: sentHtml });
    const previous = snapshot({ content: '<p>Older text</p>' });

    assert.equal(classifyEditorConflict(attempted, previous, snapshot({ content: storedHtml })), 'already-saved');
    assert.equal(
        classifyEditorConflict(attempted, previous, snapshot({ content: storedHtml.replace('Heading', 'Changed') })),
        'conflict'
    );
});

test('retries once when the server still matches the last synced copy', async () => {
    const lastSynced = snapshot();
    const attempted = snapshot({ title: 'Updated title' });
    const expected = [];
    const events = [];
    const result = await saveWithConflictResolution({
        expectedUpdatedDate: 'v1',
        attempted,
        lastSynced,
        fetchLatest: async () => copy('v2', lastSynced),
        send: async (version) => {
            expected.push(version);
            if (expected.length === 1) throw conflictError();
            return { updatedDate: 'v3' };
        },
        onVersion: (value) => events.push(['version', value.updatedDate]),
        onSaved: (value) => events.push(['saved', value.updatedDate]),
        onConflict: () => events.push(['conflict'])
    });

    assert.equal(result, 'saved');
    assert.deepEqual(expected, ['v1', 'v2']);
    assert.deepEqual(events, [
        ['version', 'v2'],
        ['saved', 'v3']
    ]);
});

test('opens a real conflict without retrying when the server editorial fields changed', async () => {
    const attempted = snapshot({ content: '<p>This screen</p>' });
    const remote = copy('v2', snapshot({ content: '<p>Saved version</p>' }));
    const expected = [];
    const events = [];
    const result = await saveWithConflictResolution({
        expectedUpdatedDate: 'v1',
        attempted,
        lastSynced: snapshot(),
        fetchLatest: async () => remote,
        send: async (version) => {
            expected.push(version);
            throw conflictError();
        },
        onVersion: (value) => events.push(['version', value.updatedDate]),
        onSaved: () => events.push(['saved']),
        onConflict: (value) => events.push(['conflict', value.updatedDate])
    });

    assert.equal(result, 'conflict');
    assert.deepEqual(expected, ['v1']);
    assert.deepEqual(events, [
        ['version', 'v2'],
        ['conflict', 'v2']
    ]);
    assert.equal(classifyEditorConflict(attempted, snapshot(), remote.snapshot), 'conflict');
});

test('published-post edits use the same conflict resolution and retain the saved publication version', async () => {
    const attempted = snapshot({ title: 'This screen title', content: '<p>This screen</p>' });
    const published = copy('v2', snapshot({ title: 'Saved title', content: '<p>Saved version</p>' }));
    published.publishedDate = '2026-12-13T10:00:00.000Z';
    let savedCopy;
    let sends = 0;

    const result = await saveWithConflictResolution({
        expectedUpdatedDate: 'v1',
        attempted,
        lastSynced: snapshot(),
        fetchLatest: async () => published,
        send: async () => {
            sends += 1;
            throw conflictError();
        },
        onVersion: () => undefined,
        onSaved: () => undefined,
        onConflict: (value) => {
            savedCopy = value;
        }
    });

    assert.equal(result, 'conflict');
    assert.equal(sends, 1);
    assert.equal(savedCopy.publishedDate, '2026-12-13T10:00:00.000Z');
    assert.equal(savedCopy.updatedDate, 'v2');
});

test('uses a newly created draft URL in the synced snapshot', () => {
    const firstSave = snapshotAfterEditorSave(snapshot({ url: '' }), { url: 'new-draft' });
    const nextAttempt = snapshot({ url: 'new-draft', content: '<p>Next autosave</p>' });

    assert.equal(classifyEditorConflict(nextAttempt, firstSave, firstSave), 'safe-retry');
});

test('serializes saves in one tab and reads the newest version when each request starts', async () => {
    const queue = { current: Promise.resolve() };
    let latestText = 'first';
    let version = 'v1';
    let active = 0;
    let maximumActive = 0;
    const sent = [];
    let markFirstStarted;
    const firstStarted = new Promise((resolve) => {
        markFirstStarted = resolve;
    });
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
        releaseFirst = resolve;
    });
    const save = async () => {
        const text = latestText;
        const expectedUpdatedDate = version;
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        sent.push({ text, expectedUpdatedDate });
        if (sent.length === 1) {
            markFirstStarted();
            await firstGate;
        }
        version = `v${sent.length + 1}`;
        active -= 1;
        return version;
    };

    const first = runSerializedSave(queue, save);
    await firstStarted;
    latestText = 'second';
    const second = runSerializedSave(queue, save);
    releaseFirst();
    await Promise.all([first, second]);

    assert.equal(maximumActive, 1);
    assert.deepEqual(sent, [
        { text: 'first', expectedUpdatedDate: 'v1' },
        { text: 'second', expectedUpdatedDate: 'v2' }
    ]);
});
