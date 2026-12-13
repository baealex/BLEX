import type { PrismaClient } from '@prisma/client';
import type { UiLocale } from '../../platform/locale.js';
import { systemMessage } from '../../platform/messages.js';
import { plainText } from '../posts/services/post-content.js';
import { notificationText } from './model.js';

const previewLength = 200;
const wordJoiner = String.fromCodePoint(0x2060);
const commentKeys = new Set(['post.commented', 'comment.mentioned', 'comment.liked', 'comment.replied']);
const postKeys = new Set(['post.liked', 'post.published']);

function headline(key: string, actor: string | null, locale: UiLocale, params: Record<string, unknown>): string | null {
  if (key === 'subscriber.new') return notificationText(key, params, '', locale);
  if (actor === null) return null;
  const values = { actor };
  switch (key) {
    case 'post.commented':
      return systemMessage('{actor} commented on your post.', values, undefined, locale);
    case 'comment.mentioned':
      return systemMessage('{actor} mentioned you in a comment.', values, undefined, locale);
    case 'comment.liked':
      return systemMessage('{actor} liked your comment.', values, undefined, locale);
    case 'comment.replied':
      return systemMessage('{actor} replied to your comment.', values, undefined, locale);
    case 'post.liked':
      return systemMessage('{actor} liked your post.', values, undefined, locale);
    case 'post.published':
      return systemMessage('{actor} published a new post.', values, undefined, locale);
    default:
      return null;
  }
}

function linkLabel(key: string, locale: UiLocale): string {
  if (commentKeys.has(key)) return systemMessage('View comment', {}, undefined, locale);
  if (postKeys.has(key)) return systemMessage('View post', {}, undefined, locale);
  return systemMessage('Open', {}, undefined, locale);
}

function excerpt(text: string): string {
  const characters = Array.from(text);
  const shortened =
    characters.length > previewLength
      ? `${characters
          .slice(0, previewLength - 1)
          .join('')
          .trimEnd()}…`
      : text;
  return shortened.replace(/@(?=[a-z0-9_])/gi, `@${wordJoiner}`);
}

export async function liveComment(db: PrismaClient, commentId: number): Promise<{ preview: string | null } | null> {
  const comment = await db.comment.findFirst({
    where: { id: commentId, deletedAt: null, authorId: { not: null } },
    select: { html: true },
  });
  if (!comment) return null;
  const text = plainText(comment.html);
  return { preview: text ? excerpt(text) : null };
}

export function telegramNotificationText(input: {
  key: string;
  params: Record<string, unknown>;
  fallback: string;
  link: string;
  preview: string | null;
  locale: UiLocale;
}): string {
  const { key, params, link, locale } = input;
  const { actor, post_title: title } = params;
  const lead = headline(key, typeof actor === 'string' ? actor : null, locale, params);
  const blocks = lead
    ? key === 'subscriber.new'
      ? [lead]
      : typeof title === 'string'
        ? [
            `${lead}\n${systemMessage('"{title}"', { title }, undefined, locale)}`,
            ...(input.preview ? [input.preview] : []),
          ]
        : [notificationText(key, params, input.fallback, locale)]
    : [notificationText(key, params, input.fallback, locale)];
  if (link) blocks.push(`${linkLabel(key, locale)}: ${link}`);
  return blocks.filter(Boolean).join('\n\n');
}
