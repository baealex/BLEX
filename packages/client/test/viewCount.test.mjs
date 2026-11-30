import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countView, countedViewsKey, readingMs } from '../src/application/view-count.ts';

/** A page whose time, visibility, storage, and server answers the test controls. */
function fakePage({ visible = true, stored = null, accepts = true } = {}) {
    const page = {
        clock: 0,
        visible,
        timers: new Map(),
        nextTimer: 1,
        watchers: null,
        sent: [],
        store: new Map(stored ? [[countedViewsKey, JSON.stringify(stored)]] : []),
        show() {
            page.visible = true;
            page.watchers?.shown();
        },
        hide() {
            page.visible = false;
            page.watchers?.hidden();
        },
        /** Moves time forward, running a timer that comes due. */
        async wait(ms) {
            page.clock += ms;
            for (const [id, timer] of page.timers) {
                if (timer.at <= page.clock) {
                    page.timers.delete(id);
                    timer.run();
                }
            }
            await new Promise((resolve) => setImmediate(resolve));
        },
        counted(day) {
            const value = JSON.parse(page.store.get(countedViewsKey) ?? 'null');
            return value?.day === day ? value.keys : [];
        }
    };
    page.environment = {
        visible: () => page.visible,
        now: () => page.clock,
        setTimer(run, ms) {
            const id = page.nextTimer++;
            page.timers.set(id, { run, at: page.clock + ms });
            return id;
        },
        clearTimer: (id) => page.timers.delete(id),
        watch(shown, hidden) {
            page.watchers = { shown, hidden };
            return () => {
                page.watchers = null;
            };
        },
        storage: {
            getItem: (key) => page.store.get(key) ?? null,
            setItem: (key, value) => page.store.set(key, value),
            removeItem: (key) => page.store.delete(key)
        },
        async send(ticket) {
            page.sent.push(ticket);
            return accepts;
        }
    };
    return page;
}

const view = (key, day = '2026-12-01') => ({ ticket: `ticket-for-${key}`, key, day });

test('a page counts once it has been on screen long enough, and the browser remembers it for the day', async () => {
    const page = fakePage();
    countView(view('post:writer/first'), page.environment);
    await page.wait(readingMs - 1);
    assert.deepEqual(page.sent, [], 'a reader who leaves early does not count');
    await page.wait(1);
    assert.deepEqual(page.sent, ['ticket-for-post:writer/first']);
    assert.deepEqual(page.counted('2026-12-01'), ['post:writer/first']);

    const reload = fakePage({ stored: { day: '2026-12-01', keys: ['post:writer/first'] } });
    countView(view('post:writer/first'), reload.environment);
    await reload.wait(readingMs * 2);
    assert.deepEqual(reload.sent, [], 'reloading the page the same day sends nothing');

    const tomorrow = fakePage({ stored: { day: '2026-12-01', keys: ['post:writer/first'] } });
    countView(view('post:writer/first', '2026-12-02'), tomorrow.environment);
    await tomorrow.wait(readingMs);
    assert.deepEqual(tomorrow.sent, ['ticket-for-post:writer/first'], 'the next day counts again');
    assert.deepEqual(tomorrow.counted('2026-12-02'), ['post:writer/first'], "yesterday's pages are forgotten");
});

test('only the time the page is on screen adds up', async () => {
    const page = fakePage({ visible: false });
    countView(view('share:0123'), page.environment);
    await page.wait(readingMs * 3);
    assert.deepEqual(page.sent, [], 'a page opened in the background does not count while it waits there');

    page.show();
    await page.wait(4_000);
    page.hide();
    await page.wait(60_000);
    page.show();
    await page.wait(readingMs - 4_000 - 1);
    assert.deepEqual(page.sent, []);
    await page.wait(1);
    assert.deepEqual(page.sent, ['ticket-for-share:0123']);
});

test('leaving the page stops counting, and a ticket the server refused leaves the page free to count later', async () => {
    const left = fakePage();
    const stop = countView(view('post:writer/left'), left.environment);
    await left.wait(5_000);
    stop();
    await left.wait(readingMs);
    assert.deepEqual(left.sent, []);
    assert.equal(left.watchers, null, 'leaving stops watching the page');

    const refused = fakePage({ accepts: false });
    countView(view('post:writer/refused'), refused.environment);
    await refused.wait(readingMs);
    assert.deepEqual(refused.sent, ['ticket-for-post:writer/refused']);
    assert.deepEqual(refused.counted('2026-12-01'), []);

    const retry = fakePage();
    retry.store = refused.store;
    countView(view('post:writer/refused'), retry.environment);
    await retry.wait(readingMs);
    assert.deepEqual(retry.sent, ['ticket-for-post:writer/refused']);
});

test('a broken record in storage counts as nothing counted', async () => {
    const page = fakePage();
    page.store.set(countedViewsKey, '{not json');
    countView(view('post:writer/broken'), page.environment);
    await page.wait(readingMs);
    assert.deepEqual(page.sent, ['ticket-for-post:writer/broken']);
    assert.deepEqual(page.counted('2026-12-01'), ['post:writer/broken']);
});

test("an earlier day's record is dropped as soon as a page opens, even one the reader leaves at once", () => {
    const page = fakePage({ stored: { day: '2026-11-30', keys: ['post:writer/old'] } });
    const stop = countView(view('post:writer/new-day', '2026-12-01'), page.environment);
    stop();
    assert.equal(page.store.has(countedViewsKey), false);

    const yesterdayTab = fakePage({ stored: { day: '2026-12-02', keys: ['post:writer/today'] } });
    countView(view('post:writer/yesterday-tab', '2026-12-01'), yesterdayTab.environment)();
    assert.deepEqual(
        yesterdayTab.counted('2026-12-02'),
        ['post:writer/today'],
        "a tab left open since yesterday keeps today's record"
    );

    const broken = fakePage();
    broken.store.set(countedViewsKey, '{not json');
    countView(view('post:writer/broken-record'), broken.environment)();
    assert.equal(broken.store.has(countedViewsKey), false);
});
