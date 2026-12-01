import type { PrismaClient } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isoWithOffset } from '../../platform/date-format.js';
import { decodeHtmlEntities } from '../../platform/html-entities.js';
import { failure as failed } from '../../platform/response.js';

export interface AuthoringUser {
  id: number;
  username: string;
  isStaff?: boolean;
  notifyCount?: number;
  hasConnectedTelegram?: boolean;
}

export interface AuthoringOptions {
  currentUser: (req: FastifyRequest) => Promise<AuthoringUser | null>;
  validateCsrf: (req: FastifyRequest) => boolean;
  siteUrl: URL;
  mediaRoot?: string;
}

export type DbDate = string | Date | null;

export interface UserRow extends AuthoringUser {
  isActive: boolean;
  role: string | null;
}

export interface StoredPost {
  id: number;
  title: string;
  subtitle: string;
  url: string;
  image: string;
  description: string;
  createdDate: Date;
  updatedDate: Date;
  publishedDate: Date | null;
  deletedDate: Date | null;
  authorId: number;
  authorUsername: string;
  authorActive: boolean;
  authorAvatar: string | null;
  readTime: number;
  seriesId: number | null;
  seriesName: string | null;
  seriesUrl: string | null;
  seriesHidden: boolean;
  contentHtml: string;
  hide: boolean;
  advertise: boolean;
  blockComment: boolean;
  coverLayout: string;
  coverImagePosition: string;
  coverImageRatio: string;
}

export interface TrashedPostRow {
  id: number;
  url: string;
  title: string;
  image: string;
  publishedDate: Date | null;
  updatedDate: Date;
  deletedDate: Date;
  hide: boolean;
}

export interface AuthoringPostInput {
  title: string;
  subtitle: string;
  text: string;
  contentType: string;
  description: string;
  url: string;
  tags: string;
  series: string;
  hide: boolean;
  advertise: boolean;
  blockComment: boolean;
  coverLayout: string;
  coverImagePosition: string;
  coverImageRatio: string;
  coverImage?: string;
  removeCoverImage: boolean;
  reservedDate: string;
}

export const POST_TITLE_MAX = 65;

export const POST_SUBTITLE_MAX = 120;

export const POST_DESCRIPTION_MAX = 250;

export function readableDescription(stored: string): string {
  return decodeHtmlEntities(stored);
}

export function limitDescription(value: string): string {
  const characters = Array.from(value);
  if (characters.length <= POST_DESCRIPTION_MAX) return value;
  return `${characters
    .slice(0, POST_DESCRIPTION_MAX - 1)
    .join('')
    .trimEnd()}…`;
}

export function editableDescription(stored: string): string {
  return limitDescription(readableDescription(stored));
}

export const POST_URL_MAX = 65;

export const TAG_MAX = 50;

export const RESERVED_URLS = new Set(['about', 'posts', 'series']);

export const COVER_LAYOUTS = new Set(['default', 'split', 'overlay', 'none']);

export const COVER_POSITIONS = new Set(['left', 'right']);

export const COVER_RATIOS = new Set(['auto', '16:9', '4:3', '1:1', '3:4']);

export function field(value: unknown): string {
  if (Array.isArray(value)) return field(value.at(-1));
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : String(value);
}

export function inputField(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = field(body[key]);
    if (value) return value;
  }
  return '';
}

export function booleanField(value: unknown): boolean {
  if (Array.isArray(value)) return booleanField(value.at(-1));
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'on'].includes(field(value).toLowerCase());
}

export function bodyObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return {};
  return body as Record<string, unknown>;
}

export function queryObject(request: FastifyRequest): Record<string, unknown> {
  return request.query && typeof request.query === 'object' ? (request.query as Record<string, unknown>) : {};
}

export function dateAsIso(value: DbDate): string | null {
  return isoWithOffset(value);
}

export function localDateTime(value: DbDate): string {
  const iso = dateAsIso(value);
  if (!iso) return '';
  const date = new Date(iso);
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(date)
    .replace(' ', 'T');
}

export function cookieValue(request: FastifyRequest, name: string): string {
  const cookie = request.headers.cookie;
  if (!cookie) return '';
  for (const part of cookie.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return '';
}

export function notFound(reply: FastifyReply): null {
  reply.code(404).type('text/plain; charset=utf-8').send('Not found');
  return null;
}

export function forbidden(reply: FastifyReply): null {
  reply.code(403).type('text/plain; charset=utf-8').send('Forbidden');
  return null;
}

function editorRedirect(reply: FastifyReply, loggedIn: boolean): null {
  reply.redirect(loggedIn ? '/' : '/login', 302);
  return null;
}

export async function currentAccount(
  request: FastifyRequest,
  db: PrismaClient,
  options: AuthoringOptions,
): Promise<UserRow | null> {
  const user = await options.currentUser(request);
  if (!user || !Number.isSafeInteger(user.id) || user.id < 1) return null;
  const account = await db.user.findFirst({
    where: { id: user.id, username: user.username },
    select: { id: true, username: true, isActive: true, profile: { select: { role: true } } },
  });
  return account?.isActive
    ? {
        id: account.id,
        username: account.username,
        isActive: true,
        role: account.profile?.role ?? null,
        isStaff: user.isStaff,
        notifyCount: user.notifyCount,
        hasConnectedTelegram: user.hasConnectedTelegram,
      }
    : null;
}

export async function editorAccount(
  request: FastifyRequest,
  reply: FastifyReply,
  db: PrismaClient,
  options: AuthoringOptions,
  api: boolean,
  hideAnonymous = false,
): Promise<UserRow | null> {
  const account = await currentAccount(request, db, options);
  if (!account) {
    if (api && !hideAnonymous) reply.send(failed('NL', 'Login required.'));
    else if (api && hideAnonymous) notFound(reply);
    else editorRedirect(reply, false);
    return null;
  }
  if (account.role !== 'EDITOR') {
    if (api) reply.send(failed('RJ', 'Author access is required.'));
    else editorRedirect(reply, true);
    return null;
  }
  return account;
}
