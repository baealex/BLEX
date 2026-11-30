import assert from 'node:assert/strict';
import test from 'node:test';
import type { FastifyRequest } from 'fastify';
import { visitSource, visitStatsFor, visitWindowStart } from '../src/platform/share-visits.js';

const withReferrer = (referer?: string) => ({ headers: referer === undefined ? {} : { referer } }) as FastifyRequest;
const day = (label: string) => new Date(`${label}T00:00:00.000Z`);

test('a visit keeps only the host it came from', () => {
  assert.equal(visitSource(withReferrer('https://www.News.example.com/item?id=1')), 'news.example.com');
  assert.equal(visitSource(withReferrer('android-app://com.google.android.gm/')), 'com.google.android.gm');
  assert.equal(visitSource(withReferrer()), '');
  assert.equal(visitSource(withReferrer('not a url')), '');
  assert.equal(visitSource(withReferrer('file:///home/reader/notes.html')), '');
  assert.equal(visitSource(withReferrer('http://[::1]:8080/')), '');
  assert.equal(visitSource(withReferrer(`https://${'a'.repeat(120)}.example.com/`)), '');
});

test('visits are summed by period and source for each link, in the order asked', () => {
  const today = '2026-11-30';
  assert.equal(visitWindowStart(today).toISOString(), '2026-11-01T00:00:00.000Z');
  const [busy, quiet] = visitStatsFor(
    [2, 3],
    [
      { id: 2, source: '', count: 4 },
      { id: 2, source: 'example.com', count: 9 },
      { id: 2, source: 'blog.example.org', count: 9 },
      { id: 9, source: 'elsewhere.example', count: 50 },
    ],
    [
      { id: 2, day: day('2026-11-30'), count: 2 },
      { id: 2, day: day('2026-11-24'), count: 3 },
      { id: 2, day: day('2026-11-23'), count: 5 },
      { id: 2, day: day('2026-11-01'), count: 1 },
      { id: 2, day: day('2026-10-31'), count: 7 },
    ],
    today,
  );
  assert.deepEqual([busy.total, busy.last7Days, busy.last30Days], [22, 5, 11]);
  assert.deepEqual(
    [busy.daily.length, busy.daily[0], busy.daily.at(-1)],
    [30, { day: '2026-11-01', count: 1 }, { day: '2026-11-30', count: 2 }],
  );
  assert.deepEqual(busy.sources, [
    { source: 'blog.example.org', count: 9 },
    { source: 'example.com', count: 9 },
    { source: '', count: 4 },
  ]);
  assert.deepEqual([quiet.total, quiet.sources, quiet.daily.every(({ count }) => count === 0)], [0, [], true]);
});
