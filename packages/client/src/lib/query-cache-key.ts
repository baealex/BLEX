import type { AppLocale } from '../i18n/locale';

const cachePrefix = 'rq-cache-';
const versionPrefix = `${cachePrefix}v4-`;
const signedOutPrefix = `${versionPrefix}anonymous-`;

export const buildQueryCacheKey = (
    username: string | null | undefined,
    locale: AppLocale,
    timeZone: string | undefined
): string => {
    const viewer = username?.trim();
    const viewerPrefix = viewer ? `${versionPrefix}@${encodeURIComponent(viewer)}-` : signedOutPrefix;
    return `${viewerPrefix}${locale}-${encodeURIComponent(timeZone || '')}`;
};

export function removeSignedInCaches(): void {
    try {
        for (const key of Object.keys(sessionStorage)) {
            if (key.startsWith(cachePrefix) && !key.startsWith(signedOutPrefix)) sessionStorage.removeItem(key);
        }
    } catch {}
}
