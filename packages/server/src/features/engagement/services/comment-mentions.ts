import type { PrismaClient } from '@prisma/client';
import { authorPath, editorProfile } from '../../authors/services/profile.js';

const mentionPattern = /(?<![\p{L}\p{N}_@.+\-`*~])@([a-z0-9]{4,15})(?![\p{L}\p{N}_+\-`*~]|\.[a-zA-Z0-9])/gu;
const htmlParts = /(<[^>]*>)/;
const skippedTags = new Set(['a', 'code', 'pre']);

export type MentionTargets = ReadonlyMap<string, string | null>;

export function mentionedUsernames(text: string): string[] {
  return [...new Set(Array.from(text.matchAll(mentionPattern), (match) => match[1]))];
}

export async function readMentionTargets(
  db: PrismaClient,
  usernames: Iterable<string>,
  known = new Map<string, string | null>(),
): Promise<Map<string, string | null>> {
  const missing = [...new Set(usernames)].filter((username) => !known.has(username));
  if (!missing.length) return known;
  const users = await db.user.findMany({
    where: { username: { in: missing }, isActive: true },
    select: { username: true, isActive: true, profile: { select: { role: true } } },
  });
  for (const user of users) known.set(user.username, editorProfile(user) ? authorPath(user.username) : null);
  return known;
}

export function linkCommentMentions(html: string, targets: MentionTargets): string {
  let skipped = 0;
  return html
    .split(htmlParts)
    .map((part) => {
      const tag = /^<(\/?)([a-z][a-z0-9]*)/i.exec(part);
      if (tag) {
        if (skippedTags.has(tag[2].toLowerCase())) skipped = Math.max(0, skipped + (tag[1] ? -1 : 1));
        return part;
      }
      if (skipped) return part;
      return part.replace(mentionPattern, (mention, username: string) => {
        if (!targets.has(username)) return mention;
        const url = targets.get(username);
        return url ? `<a class="mention" href="${url}">${mention}</a>` : `<span class="mention">${mention}</span>`;
      });
    })
    .join('');
}

export function leadingUsername(text: string): string | null {
  const [first] = text.trimStart().matchAll(mentionPattern);
  return first?.index === 0 ? first[1] : null;
}

export function leadingMention(html: string, targets: MentionTargets): string | null {
  const username = leadingUsername(html.replace(/<[^>]*>/g, ''));
  return username && targets.has(username) ? username : null;
}
