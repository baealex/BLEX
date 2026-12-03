import { requestLocale } from './request-locale.js';
import { siteTimeZone } from './runtime-config.js';

type StoredDate = string | Date | null | undefined;

function parseInstant(value: StoredDate): { date: Date; microseconds: string } | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.valueOf())
      ? null
      : { date: value, microseconds: `${String(value.getUTCMilliseconds()).padStart(3, '0')}000` };
  }
  const normalized = value.trim().replace(' ', 'T');
  const fraction = /\.(\d+)/.exec(normalized)?.[1] ?? '';
  const zoned = /(?:Z|[+-]\d\d:?\d\d)$/i.test(normalized) ? normalized : `${normalized}Z`;
  const date = new Date(zoned.replace(/\.\d+/, (digits) => digits.slice(0, 4)));
  return Number.isNaN(date.valueOf()) ? null : { date, microseconds: fraction.padEnd(6, '0').slice(0, 6) };
}

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: siteTimeZone(),
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const field = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: field('year'),
    month: field('month'),
    day: field('day'),
    hour: field('hour'),
    minute: field('minute'),
    second: field('second'),
  };
}

export function storedDateText(value: Date | number | bigint): string {
  const date = value instanceof Date ? value : new Date(Number(value));
  const milliseconds = date.getUTCMilliseconds();
  const seconds = date.toISOString().slice(0, 19).replace('T', ' ');
  return milliseconds === 0 ? seconds : `${seconds}.${String(milliseconds).padStart(3, '0')}000`;
}

export function isoWithOffset(value: StoredDate): string | null {
  const instant = parseInstant(value);
  if (!instant) return null;
  const fraction = instant.microseconds === '000000' ? '' : `.${instant.microseconds}`;
  return `${instant.date.toISOString().slice(0, 19)}${fraction}+00:00`;
}

export function isoPreservingOffset(value: string | Date | null): string | null {
  if (value === null) return null;
  const raw = value instanceof Date ? value.toISOString() : value;
  const match = raw.replace('T', ' ').match(/^(.+\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/);
  if (!match) return raw;

  const fraction = match[2];
  const hasMicroseconds = fraction !== undefined && /[1-9]/.test(fraction);
  const normalizedFraction = hasMicroseconds ? `.${fraction.slice(0, 6).padEnd(6, '0')}` : '';
  const offset = match[3] === 'Z' ? '+00:00' : (match[3] ?? '+00:00');
  return `${match[1].replace(' ', 'T')}${normalizedFraction}${offset}`;
}

export function isoUtcMillis(value: StoredDate): string | null {
  const instant = parseInstant(value);
  if (!instant) return null;
  const fraction = instant.microseconds === '000000' ? '' : `.${instant.microseconds.slice(0, 3)}`;
  return `${instant.date.toISOString().slice(0, 19)}${fraction}Z`;
}

export function isoLocalMillis(value: StoredDate): string | null {
  const instant = parseInstant(value);
  if (!instant) return null;
  const local = localParts(instant.date);
  const asUtc = Date.UTC(
    Number(local.year),
    Number(local.month) - 1,
    Number(local.day),
    Number(local.hour),
    Number(local.minute),
    Number(local.second),
  );
  const offset = Math.round((asUtc - Math.floor(instant.date.valueOf() / 1000) * 1000) / 60_000);
  const sign = offset < 0 ? '-' : '+';
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0');
  const minutes = String(Math.abs(offset) % 60).padStart(2, '0');
  const fraction = instant.microseconds === '000000' ? '' : `.${instant.microseconds.slice(0, 3)}`;
  const zone = offset === 0 ? 'Z' : `${sign}${hours}:${minutes}`;
  return `${local.year}-${local.month}-${local.day}T${local.hour}:${local.minute}:${local.second}${fraction}${zone}`;
}

export function localDate(value: StoredDate): string {
  const instant = parseInstant(value);
  if (!instant) return '';
  const { year, month, day } = localParts(instant.date);
  return `${year}-${month}-${day}`;
}

export function localDateTimeText(value: StoredDate): string {
  const instant = parseInstant(value);
  if (!instant) return '';
  const { year, month, day, hour, minute } = localParts(instant.date);
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

export function koreanDate(value: StoredDate): string {
  const instant = parseInstant(value);
  if (!instant) return '';
  if (requestLocale() === 'en')
    return new Intl.DateTimeFormat('en', {
      timeZone: siteTimeZone(),
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(instant.date);
  const { year, month, day } = localParts(instant.date);
  return `${year}년 ${Number(month)}월 ${Number(day)}일`;
}

export function koreanDateTime(value: StoredDate): string {
  const instant = parseInstant(value);
  if (!instant) return '';
  if (requestLocale() === 'en')
    return new Intl.DateTimeFormat('en', { timeZone: siteTimeZone(), dateStyle: 'long', timeStyle: 'short' }).format(
      instant.date,
    );
  const { hour, minute } = localParts(instant.date);
  const hours = Number(hour);
  return `${koreanDate(value)} ${hours % 12 || 12}:${minute} ${hours < 12 ? '오전' : '오후'}`;
}

export function timeSince(value: StoredDate, now = new Date()): string {
  const date = parseInstant(value)?.date;
  if (!date) return '';
  if (requestLocale() === 'en') {
    const minutes = Math.max(0, Math.floor((now.valueOf() - date.valueOf()) / 60_000));
    if (minutes > 365 * 24 * 60) return koreanDate(value);
    const format = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
    const units: Array<[number, Intl.RelativeTimeFormatUnit]> = [
      [43_200, 'month'],
      [10_080, 'week'],
      [1_440, 'day'],
      [60, 'hour'],
      [1, 'minute'],
    ];
    for (const [size, unit] of units) if (minutes >= size) return format.format(-Math.floor(minutes / size), unit);
    return format.format(-0, 'minute');
  }
  if (now.valueOf() - date.valueOf() > 365 * 24 * 60 * 60 * 1000) {
    const { year, month, day } = localParts(date);
    return `${year}년 ${Number(month)}월 ${Number(day)}일`;
  }
  const withinMonth = (moment: Date) => moment.valueOf() - Date.UTC(moment.getUTCFullYear(), moment.getUTCMonth(), 1);
  const months =
    (now.getUTCFullYear() - date.getUTCFullYear()) * 12 +
    now.getUTCMonth() -
    date.getUTCMonth() -
    (withinMonth(date) > withinMonth(now) ? 1 : 0);
  if (months >= 12) return `${Math.floor(months / 12)}년 전`;
  if (months > 0) return `${months}개월 전`;
  const minutes = Math.max(0, Math.floor((now.valueOf() - date.valueOf()) / 60_000));
  const units: Array<[number, string]> = [
    [7 * 24 * 60, '주'],
    [24 * 60, '일'],
    [60, '시간'],
  ];
  for (const [size, label] of units) {
    if (minutes >= size) return `${Math.floor(minutes / size)}${label} 전`;
  }
  return `${minutes}분 전`;
}
