import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildPublishPayload, submitPublish } from '../src/features/editor/utils/publishSubmission.ts';
import { buildDraftPayload } from '../src/features/editor/utils/draftSubmission.ts';
import { DEFAULT_POST_FIELDS } from '../src/features/editor/utils/postFields.ts';
import { resolveRecoveredSeries } from '../src/features/editor/utils/postEditRecovery.ts';
import { EditorRequestError, readEditorRequestError } from '../src/features/editor/utils/requestError.ts';
import { editorConflictSnapshot } from '../src/features/editor/utils/saveConflict.ts';

const fields = {
    title: 'Title',
    subtitle: 'Subtitle',
    url: 'title',
    content: '<p>Body the author wrote</p>',
    metaDescription: 'Description',
    hide: true,
    advertise: true,
    allowComments: false,
    tags: ['one', 'two'],
    seriesId: '7',
    coverLayout: 'split',
    coverImagePosition: 'left',
    coverImageRatio: '4:3',
    reservedDate: '2099-01-02T03:04:05.000Z'
};

const run = async (send, overrides = {}) => {
    const events = {
        published: [],
        rejected: []
    };
    await submitPublish({
        readForm: () => new FormData(),
        fields,
        settleDraft: async () => undefined,
        send,
        fallbackError: 'Could not save the post.',
        onPublished: (url) => events.published.push(url),
        onRejected: (message) => events.rejected.push(message),
        ...overrides
    });
    return events;
};

describe('restoring an edit recovery', () => {
    const current = {
        id: '1',
        url: 'current'
    };
    const other = {
        id: '2',
        url: 'other'
    };
    const none = {
        id: '',
        url: ''
    };

    test('clears the series only when the saved edit had cleared it', () => {
        assert.equal(resolveRecoveredSeries('other', [current, other], current, none), other);
        assert.equal(resolveRecoveredSeries('', [current, other], current, none), none);
        assert.equal(resolveRecoveredSeries('deleted-series', [current, other], current, none), current);
    });
});

describe('publish submission', () => {
    test('publishes a reused cover URL or the file selected in the image dialog', () => {
        const source = new FormData();
        source.set('image', new Blob(['stale']), 'stale.png');
        const coverImageUrl = '/resources/media/images/content/reused.jpg';
        const reused = buildPublishPayload(source, { ...fields, coverImageUrl });
        assert.equal(reused.get('coverImageUrl'), coverImageUrl);
        assert.equal(reused.has('image'), false);
        const imageFile = new File(['new'], 'new.png', { type: 'image/png' });
        const uploaded = buildPublishPayload(new FormData(), { ...fields, imageFile });
        assert.equal(uploaded.get('image').name, 'new.png');
        const removed = buildPublishPayload(reused, { ...fields, imageDeleted: true });
        assert.equal(removed.has('coverImageUrl'), false);
        assert.equal(removed.get('imageDelete'), 'true');
    });
    test('leaves out an untouched series and sends an empty one to clear it', () => {
        const stale = new FormData();
        stale.set('series', '9');
        assert.equal(
            buildPublishPayload(stale, {
                ...fields,
                seriesId: undefined
            }).has('series'),
            false
        );
        const cleared = buildPublishPayload(new FormData(), {
            ...fields,
            seriesId: '',
            tags: []
        });
        assert.equal(cleared.get('series'), '');
        assert.equal(cleared.get('tag'), '');
    });

    test('sends every editor field and the draft being published', () => {
        const source = new FormData();
        source.set('image', new Blob(['cover']), 'cover.png');
        const payload = buildPublishPayload(source, fields, 'saved-draft');
        assert.deepEqual(Object.fromEntries([...payload.entries()].filter(([name]) => name !== 'image')), {
            title: 'Title',
            subtitle: 'Subtitle',
            url: 'title',
            contentHtml: '<p>Body the author wrote</p>',
            metaDescription: 'Description',
            hide: 'true',
            advertise: 'true',
            blockComment: 'true',
            tag: 'one,two',
            series: '7',
            coverLayout: 'split',
            coverImagePosition: 'left',
            coverImageRatio: '4:3',
            reservedDate: '2099-01-02T03:04:05.000Z',
            draftUrl: 'saved-draft'
        });
        assert.ok(payload.get('image') instanceof File);
    });

    test('drops the cover file when the author removed the image', () => {
        const source = new FormData();
        source.set('image', new Blob(['cover']), 'cover.png');
        const payload = buildPublishPayload(source, {
            ...fields,
            imageDeleted: true,
            reservedDate: ''
        });
        assert.equal(payload.has('image'), false);
        assert.equal(payload.get('imageDelete'), 'true');
        assert.equal(payload.has('reservedDate'), false);
        assert.equal(payload.has('draftUrl'), false);
    });

    test('stays in the editor and reports the server error when publishing is rejected', async () => {
        const events = await run(async () => ({
            data: {
                status: 'ERROR',
                errorMessage: 'The scheduled time must be in the future.'
            }
        }));
        assert.deepEqual(events, {
            published: [],
            rejected: ['The scheduled time must be in the future.']
        });
    });

    test('reports a guard rejection and falls back for a missing draft', async () => {
        const busy = await run(async () => {
            throw {
                response: {
                    status: 429,
                    data: 'Other uploads are in progress. Try again in a moment.'
                }
            };
        });
        assert.deepEqual(busy.rejected, ['Other uploads are in progress. Try again in a moment.']);

        const missing = await run(async () => {
            throw {
                response: {
                    status: 404,
                    data: 'Not found'
                }
            };
        });
        assert.deepEqual(missing.rejected, ['Could not save the post.']);
    });

    test('publishes the draft an in-flight autosave just created', async () => {
        let sent;
        const events = await run(
            async (payload) => {
                sent = payload.get('draftUrl');
                return {
                    data: {
                        status: 'DONE',
                        body: { url: 'published-post' }
                    }
                };
            },
            { settleDraft: async () => 'autosaved-draft' }
        );
        assert.equal(sent, 'autosaved-draft');
        assert.deepEqual(events, {
            published: ['published-post'],
            rejected: []
        });
    });

    test('remembers a draft publish whose request failed without a server response', async () => {
        const history = { unknownAttempts: [] };
        const attempted = editorConflictSnapshot({
            title: fields.title,
            subtitle: fields.subtitle,
            url: fields.url,
            content: fields.content,
            metaDescription: fields.metaDescription,
            hide: fields.hide,
            advertise: fields.advertise,
            allowComments: fields.allowComments,
            tags: fields.tags,
            seriesUrl: '',
            coverImage: null,
            coverLayout: fields.coverLayout,
            coverImagePosition: fields.coverImagePosition,
            coverImageRatio: fields.coverImageRatio,
            reservedDate: fields.reservedDate
        });
        const events = await run(
            async () => {
                throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' });
            },
            {
                settleDraft: async () => 'saved-draft',
                saveHistory: history,
                getConflictSnapshot: () => attempted
            }
        );

        assert.deepEqual(history.unknownAttempts, [attempted]);
        assert.deepEqual(events.published, []);
    });

    test('preserves a JSON rejection reason from a failing HTTP response', async () => {
        const events = await run(async () => {
            throw {
                response: {
                    status: 503,
                    data: { status: 'ERROR', errorMessage: 'The publication service is temporarily unavailable.' }
                }
            };
        });
        assert.deepEqual(events.rejected, ['The publication service is temporarily unavailable.']);
    });

    test('keeps proxy HTML and unexpected client exceptions out of the failure reason', async () => {
        for (const error of [
            { response: { status: 502, data: '<html><body>Proxy failure</body></html>' } },
            new TypeError('Cannot read internal state')
        ]) {
            const events = await run(async () => {
                throw error;
            });
            assert.deepEqual(events.rejected, ['Could not save the post.']);
        }
    });

    test('distinguishes connectivity, session, permission, and server failures without inventing a reason', () => {
        for (const [error, kind] of [
            [{ code: 'ERR_NETWORK' }, 'network'],
            [{ code: 'ECONNABORTED' }, 'network'],
            [new EditorRequestError({ status: 'ERROR', errorCode: 'error:NL', errorMessage: '' }), 'session'],
            [new EditorRequestError({ status: 'ERROR', errorCode: 'error:AT', errorMessage: '' }), 'permission'],
            [{ response: { status: 404, data: 'Not found' } }, 'not-found'],
            [{ response: { status: 429 } }, 'rate-limit'],
            [{ response: { status: 500 } }, 'server']
        ])
            assert.deepEqual(readEditorRequestError(error), { kind, message: '' });
    });
});

describe('draft submission', () => {
    test('keeps the JSON and form request bodies for filled and empty settings', () => {
        const filled = {
            title: 'Draft title',
            subtitle: 'Subtitle',
            url: 'custom-url',
            content: '<p>Draft body</p>',
            metaDescription: 'Description',
            hide: true,
            advertise: true,
            allowComments: false,
            tags: ['one', 'two'],
            seriesUrl: 'series-url',
            coverLayout: 'split',
            coverImagePosition: 'left',
            coverImageRatio: '4:3',
            reservedDate: '2099-01-02T03:04:05.000Z',
            coverImageUrl: '/resources/media/cover.png'
        };
        const empty = {
            ...DEFAULT_POST_FIELDS,
            tags: [],
            coverLayout: '',
            coverImagePosition: '',
            coverImageRatio: ''
        };

        assert.deepEqual(JSON.parse(JSON.stringify(buildDraftPayload(filled, false, 'Untitled'))), {
            title: 'Draft title',
            content: '<p>Draft body</p>',
            tags: 'one,two',
            subtitle: 'Subtitle',
            description: 'Description',
            seriesUrl: 'series-url',
            customUrl: 'custom-url',
            coverLayout: 'split',
            coverImagePosition: 'left',
            coverImageRatio: '4:3',
            isHide: true,
            isAdvertise: true,
            blockComment: true,
            reservedDate: '2099-01-02T03:04:05.000Z',
            coverImageUrl: '/resources/media/cover.png'
        });
        assert.deepEqual(
            [...buildDraftPayload(filled, true, 'Untitled').entries()],
            [
                ['title', 'Draft title'],
                ['content', '<p>Draft body</p>'],
                ['tags', 'one,two'],
                ['subtitle', 'Subtitle'],
                ['description', 'Description'],
                ['seriesUrl', 'series-url'],
                ['customUrl', 'custom-url'],
                ['coverLayout', 'split'],
                ['coverImagePosition', 'left'],
                ['coverImageRatio', '4:3'],
                ['isHide', 'true'],
                ['isAdvertise', 'true'],
                ['blockComment', 'true'],
                ['reservedDate', '2099-01-02T03:04:05.000Z'],
                ['coverImageUrl', '/resources/media/cover.png']
            ]
        );
        assert.deepEqual(JSON.parse(JSON.stringify(buildDraftPayload(empty, false, 'Untitled'))), {
            title: 'Untitled',
            content: '',
            tags: '',
            subtitle: '',
            description: '',
            coverLayout: '',
            coverImagePosition: '',
            coverImageRatio: '',
            isHide: false,
            isAdvertise: false,
            blockComment: false,
            reservedDate: ''
        });
        assert.deepEqual(
            [...buildDraftPayload(empty, true, 'Untitled').entries()],
            [
                ['title', 'Untitled'],
                ['content', ''],
                ['tags', ''],
                ['isHide', 'false'],
                ['isAdvertise', 'false'],
                ['blockComment', 'false'],
                ['reservedDate', '']
            ]
        );
    });
});
