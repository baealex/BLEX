const avatarColors = ['#2563eb', '#7c3aed', '#0f766e', '#b45309', '#be123c', '#0369a1', '#4338ca', '#4d7c0f'];

export function defaultAvatarPath(username: string | null | undefined): string {
  return `/resources/avatars/${encodeURIComponent(username?.trim() || 'BLEX')}.svg`;
}

export function renderDefaultAvatar(username: string): string {
  const name = username.trim().normalize('NFC') || 'BLEX';
  const normalized = name.toLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = Math.imul(hash ^ normalized.charCodeAt(index), 16777619) >>> 0;
  }
  const color = avatarColors[hash % avatarColors.length];
  const initial = (Array.from(name.toUpperCase())[0] ?? 'B').replace(
    /[&<>"']/g,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character] ?? character,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" rx="64" fill="${color}"/><text x="64" y="64" dy=".35em" text-anchor="middle" fill="#fff" font-family="system-ui, sans-serif" font-size="56" font-weight="600">${initial}</text></svg>`;
}
