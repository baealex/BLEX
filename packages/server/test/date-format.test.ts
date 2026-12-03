import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isoPreservingOffset,
  isoWithOffset,
  localDate,
  localDateTimeText,
  storedDateText,
} from '../src/platform/date-format.js';

const millis = Date.UTC(2026, 9, 31, 15, 30, 0, 123);

for (const { timeZone, day, minute } of [
  { timeZone: 'Asia/Seoul', day: '2026-11-01', minute: '00:30' },
  { timeZone: 'UTC', day: '2026-10-31', minute: '15:30' },
]) {
  test(`preserves stored date formats in ${timeZone}`, (context) => {
    const previousTimeZone = process.env.TZ;
    process.env.TZ = timeZone;
    context.after(() => {
      if (previousTimeZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimeZone;
    });

    const instant = new Date(millis);
    const stored = '2026-10-31 15:30:00.123000';
    for (const value of [instant, millis, BigInt(millis)]) {
      assert.equal(storedDateText(value), stored);
    }
    for (const value of [instant, stored, '2026-11-01T00:30:00.123000+09:00']) {
      assert.equal(isoWithOffset(value), '2026-10-31T15:30:00.123000+00:00');
      assert.equal(localDate(value), day);
      assert.equal(localDateTimeText(value), `${day} ${minute}`);
    }
    assert.equal(isoWithOffset(null), null);
    assert.equal(localDate(null), '');
    assert.equal(localDateTimeText(null), '');

    for (const [input, output] of [
      [instant, '2026-10-31T15:30:00.123000+00:00'],
      [stored, '2026-10-31T15:30:00.123000+00:00'],
      ['2026-11-01T00:30:00.1234567+09:00', '2026-11-01T00:30:00.123456+09:00'],
      ['2026-10-31T15:30:00.000000Z', '2026-10-31T15:30:00+00:00'],
      ['unparsed value', 'unparsed value'],
      [null, null],
    ] as const) {
      assert.equal(isoPreservingOffset(input), output);
    }
  });
}
