import assert from 'node:assert/strict';
import test from 'node:test';
import { visitSource, visitStatsFor, visitWindowStart } from '../src/platform/share-visits.js';

const day = (label: string) => new Date(`${label}T00:00:00.000Z`);

test('a visit keeps only the host it came from, up to a daily limit of hosts per link', () => {
  const none = new Set<string>();
  assert.equal(visitSource('https://www.News.example.com/item?id=1', none), 'news.example.com');
  assert.equal(visitSource('android-app://com.google.android.gm/', none), 'com.google.android.gm');
  assert.equal(visitSource(undefined, none), '');
  assert.equal(visitSource('not a url', none), '');
  assert.equal(visitSource('file:///home/reader/notes.html', none), '');
  assert.equal(visitSource('http://[::1]:8080/', none), '');
  assert.equal(visitSource(`https://${'a'.repeat(120)}.example.com/`, none), '');

  const hosts = (count: number) => new Set(Array.from({ length: count }, (_, index) => `forged${index}.example`));
  assert.equal(visitSource('https://forged.example/', hosts(49)), 'forged.example');
  assert.equal(visitSource('https://forged.example/', hosts(50)), '', 'forged referrers cannot add rows without end');
  assert.equal(
    visitSource('https://forged7.example/', hosts(50)),
    'forged7.example',
    'a host already counted keeps counting',
  );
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
      ...['a', 'b', 'c', 'd', 'e'].map((name) => ({ id: 2, source: `${name}.example.net`, count: 1 })),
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
  assert.deepEqual([busy.total, busy.last7Days, busy.last30Days], [27, 5, 11]);
  assert.deepEqual(
    [busy.daily.length, busy.daily[0], busy.daily.at(-1)],
    [30, { day: '2026-11-01', count: 1 }, { day: '2026-11-30', count: 2 }],
  );
  assert.deepEqual(busy.sources, [
    { source: 'blog.example.org', count: 9 },
    { source: 'example.com', count: 9 },
    { source: 'a.example.net', count: 1 },
    { source: 'b.example.net', count: 1 },
    { source: 'c.example.net', count: 1 },
  ]);
  assert.deepEqual(busy.otherSources, { sites: 2, count: 2 }, 'only the top five sites are sent, the rest summed');
  assert.equal(busy.direct, 4);
  assert.deepEqual([quiet.total, quiet.sources, quiet.direct], [0, [], 0]);
  assert.ok(quiet.daily.every(({ count }) => count === 0));
});
