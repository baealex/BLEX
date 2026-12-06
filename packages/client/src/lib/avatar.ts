export function defaultAvatarUrl(username?: string | null): string {
    return `/resources/avatars/${encodeURIComponent(username?.trim() || 'BLEX')}.svg`;
}
