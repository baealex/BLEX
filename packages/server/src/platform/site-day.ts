function siteTimeZone(): string {
  return process.env.TZ || 'Asia/Seoul';
}

export function siteDayLabel(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: siteTimeZone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function storedDay(label: string): Date {
  return new Date(`${label}T00:00:00.000Z`);
}
