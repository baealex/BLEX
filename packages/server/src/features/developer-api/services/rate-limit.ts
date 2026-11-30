export type DeveloperRequestKind = 'read' | 'write';

export interface DeveloperRateLimit {
  read: number;
  write: number;
  windowMs: number;
  maxTrackedWindows: number;
  now: () => number;
}

const defaultRateLimit: DeveloperRateLimit = {
  read: 120,
  write: 30,
  windowMs: 60_000,
  maxTrackedWindows: 5_000,
  now: () => performance.now(),
};

export function developerRequestKind(method: string): DeveloperRequestKind {
  return method === 'GET' || method === 'HEAD' ? 'read' : 'write';
}

export function createDeveloperRateLimiter(overrides: Partial<DeveloperRateLimit> = {}) {
  const limits = { ...defaultRateLimit, ...overrides };
  const windows = new Map<string, { resetAt: number; count: number }>();

  return function take(tokenId: number, kind: DeveloperRequestKind): number | null {
    const now = limits.now();
    const key = `${tokenId}:${kind}`;
    const current = windows.get(key);
    if (current && now < current.resetAt) {
      if (current.count >= limits[kind]) return Math.max(1, Math.ceil((current.resetAt - now) / 1_000));
      current.count += 1;
      return null;
    }

    windows.delete(key);
    for (const [oldestKey, oldest] of windows) {
      if (now < oldest.resetAt && windows.size < limits.maxTrackedWindows) break;
      windows.delete(oldestKey);
    }
    windows.set(key, { resetAt: now + limits.windowMs, count: 1 });
    return null;
  };
}
