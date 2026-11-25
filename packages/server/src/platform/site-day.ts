function siteTimeZone(): string {
  return process.env.TZ || 'Asia/Seoul';
}

/** The site's calendar day, such as `2026-11-25`. */
export function siteDayLabel(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: siteTimeZone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Daily counts are keyed by the site's calendar day, stored as midnight UTC of that label. */
export function storedDay(label: string): Date {
  return new Date(`${label}T00:00:00.000Z`);
}
