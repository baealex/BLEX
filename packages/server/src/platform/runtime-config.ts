export function trustedProxiesFromEnv(env: Record<string, string | undefined>): string[] | undefined {
  const proxies = (env.BLEX_TRUSTED_PROXIES ?? env.TRUSTED_PROXY_IPS)
    ?.split(',')
    .map((proxy) => proxy.trim())
    .filter(Boolean);
  return proxies?.length ? proxies : undefined;
}

export function siteTimeZone(): string {
  return process.env.TZ || 'Asia/Seoul';
}

export function configuredResourceUrl(): string {
  return process.env.RESOURCE_URL?.trim() ?? '';
}

const renamedStorageSettings = {
  BLEX_DB_PATH: 'BLEX_V4_DB_PATH',
  BLEX_MEDIA_PATH: 'BLEX_V4_MEDIA_PATH',
  BLEX_READ_ONLY: 'BLEX_V4_READ_ONLY',
} as const;

export interface StorageSettings {
  databasePath: string | undefined;
  mediaPath: string | undefined;
  readOnly: boolean;
}

export function storageSettingsFromEnv(
  env: Record<string, string | undefined>,
  warn: (message: string) => void = console.warn,
): StorageSettings {
  const read = (name: keyof typeof renamedStorageSettings) => {
    const previousName = renamedStorageSettings[name];
    const previous = env[previousName];
    if (previous === undefined) return env[name];
    warn(`${previousName} is deprecated. Rename it to ${name}.`);
    return previous;
  };
  return {
    databasePath: read('BLEX_DB_PATH'),
    mediaPath: read('BLEX_MEDIA_PATH'),
    readOnly: read('BLEX_READ_ONLY') === '1',
  };
}
