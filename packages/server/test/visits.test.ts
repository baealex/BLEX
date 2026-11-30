import assert from 'node:assert/strict';
import test from 'node:test';
import { createViewTickets, readingMs } from '../src/platform/view-tickets.js';
import { siteSource, visitSource, visitStatsFor, visitWindowStart } from '../src/platform/visits.js';

const day = (label: string) => new Date(`${label}T00:00:00.000Z`);
const siteUrl = new URL('https://blog.example.net');

test('a visit keeps only the host it came from, up to a daily limit of hosts per target', () => {
  const none = new Set<string>();
  const source = (referer: string | undefined, today = none) => visitSource(referer, today, siteUrl);
  assert.equal(source('https://www.News.example.com/item?id=1'), 'news.example.com');
  assert.equal(source('android-app://com.google.android.gm/'), 'com.google.android.gm');
  assert.equal(source(undefined), '');
  assert.equal(source('not a url'), '');
  assert.equal(source('file:///home/reader/notes.html'), '');
  assert.equal(source('http://[::1]:8080/'), '');
  assert.equal(source(`https://${'a'.repeat(120)}.example.com/`), '');
  assert.equal(
    source('https://blog.example.net/@writer/other-post'),
    siteSource,
    "the site's own pages are one source",
  );
  assert.equal(source('http://www.blog.example.net/'), siteSource);

  const hosts = (count: number) => new Set(Array.from({ length: count }, (_, index) => `forged${index}.example`));
  assert.equal(source('https://forged.example/', hosts(49)), 'forged.example');
  assert.equal(source('https://forged.example/', hosts(50)), '', 'forged referrers cannot add rows without end');
  assert.equal(
    source('https://forged7.example/', hosts(50)),
    'forged7.example',
    'a host already counted keeps counting',
  );
  assert.equal(
    source('https://blog.example.net/', hosts(50)),
    siteSource,
    'the limit never hides readers from the site',
  );
});

test('a view ticket counts once, only after the reader could have stayed, and cannot be changed', (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 1, 3) });
  const tickets = createViewTickets('ticket-secret', siteUrl);
  const issued = tickets.issue({ kind: 'post', username: 'writer', slug: 'first-post' }, 'https://news.example.com/x');
  assert.deepEqual([issued.key, issued.day], ['post:writer/first-post', '2026-12-01']);

  context.mock.timers.setTime(Date.UTC(2026, 11, 1, 3) + readingMs - 1);
  assert.equal(tickets.redeem(issued.ticket), null, 'a ticket sent before the reader could have stayed is refused');
  context.mock.timers.setTime(Date.UTC(2026, 11, 1, 3) + readingMs);
  assert.deepEqual(tickets.redeem(issued.ticket), {
    target: { kind: 'post', username: 'writer', slug: 'first-post' },
    source: 'news.example.com',
    day: '2026-12-01',
  });
  assert.equal(tickets.redeem(issued.ticket), 'spent', 'a ticket counts once');

  const [payload, signature] = issued.ticket.split('.');
  const changed = Buffer.from(
    Buffer.from(payload, 'base64url').toString().replace('news.example.com', 'search.example.com'),
  ).toString('base64url');
  assert.equal(tickets.redeem(`${changed}.${signature}`), null, 'a changed ticket no longer matches its signature');
  assert.equal(createViewTickets('other-secret', siteUrl).redeem(issued.ticket), null);
  for (const forged of [undefined, {}, '', 'a.b', 'a.b.c', 'x'.repeat(5_000)])
    assert.equal(tickets.redeem(forged), null);

  const late = tickets.issue({ kind: 'share', token: '0123456789abcdef0123456789abcdef' }, undefined);
  context.mock.timers.setTime(Date.UTC(2026, 11, 1, 15) + readingMs + 1);
  assert.equal(tickets.redeem(late.ticket), null, 'a ticket expires twelve hours after its page was opened');
});

test('visits are summed by period and source for each target, in the order asked', () => {
  const today = '2026-11-30';
  assert.equal(visitWindowStart(today).toISOString(), '2026-11-01T00:00:00.000Z');
  const [busy, quiet] = visitStatsFor(
    [2, 3],
    [
      { id: 2, source: '', count: 4 },
      { id: 2, source: siteSource, count: 3 },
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
  assert.deepEqual([busy.total, busy.last7Days, busy.last30Days], [30, 5, 11]);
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
  assert.equal(busy.internal, 3, "readers from the site's own pages are counted apart from other sites");
  assert.deepEqual([quiet.total, quiet.sources, quiet.direct], [0, [], 0]);
  assert.ok(quiet.daily.every(({ count }) => count === 0));
});
