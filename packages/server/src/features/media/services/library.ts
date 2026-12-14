import type { Prisma, PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { lstat, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type {
  MediaDeletion,
  MediaLibrary,
  MediaLibraryItem,
  MediaUsage,
  MediaUsageState,
  MediaUsageType,
} from '@blex/contracts/media-library';
import { isoWithOffset } from '../../../platform/date-format.js';
import { logError } from '../../../platform/error-log.js';
import { systemMessage } from '../../../platform/messages.js';
import { publicPostPath } from '../../posts/public-post.js';
import type { ApiResult } from '../../site-admin/shared.js';
import {
  isMissing,
  isRealDirectory,
  type MediaGroup,
  mediaRootPath,
  mediaUrl,
  parseMediaPath,
  resolveMediaGroup,
  scanMediaGroups,
} from './library-files.js';
import { collectMediaUses, findUsedMediaKeys, mediaCategories, type MediaUse } from './library-references.js';

export type MediaFilter = 'all' | 'used' | 'unused';

interface MediaIndex {
  checkedAt: Date;
  groups: MediaGroup[];
  uses: Map<string, MediaUse[]>;
}

interface ClaimedGroup {
  requested: string;
  group: MediaGroup;
  claim: string;
}

const maxDeletePaths = 100;
export const recentProtectionHours = 24;
const recentProtectionMs = recentProtectionHours * 60 * 60 * 1000;
const pageSize = 20;
const indexLifetimeMs = 5 * 60 * 1000;
const usagePreviewLimit = 3;
const deleteBatchSize = 25;
const categoryDirectoryDepth = 2;
const claimName = /^\.media-delete-[a-f0-9]{24}-([^.].*)$/;
const imageExtensions = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico']);
const videoExtensions = new Set(['mp4', 'webm', 'mov', 'm4v']);

const storageUnavailable = () => ({
  ok: false as const,
  code: 'RJ',
  message: systemMessage('Media storage is unavailable.'),
});

function isRecent(modifiedAt: number, now: number): boolean {
  return now - modifiedAt < recentProtectionMs;
}

function mediaKind(name: string): MediaLibraryItem['kind'] {
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  if (imageExtensions.has(extension)) return 'image';
  if (videoExtensions.has(extension)) return 'video';
  return 'file';
}

function byNewest(left: MediaGroup, right: MediaGroup): number {
  return (
    (right.uploadedOn ?? '').localeCompare(left.uploadedOn ?? '') ||
    right.modifiedAt - left.modifiedAt ||
    left.path.localeCompare(right.path)
  );
}

function pageOf(requested: number, total: number): MediaLibrary['pagination'] {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(requested, 1), totalPages);
  return { page, pageSize, total, totalPages, hasNext: page < totalPages, hasPrevious: page > 1 };
}

interface PostState {
  title: string;
  slug: string;
  publishedAt: Date | null;
  deletedAt: Date | null;
  isHidden: boolean;
  author: { username: string };
}

function postState(post: PostState, now: Date): MediaUsageState {
  if (post.deletedAt) return 'trash';
  if (!post.publishedAt) return 'draft';
  if (post.publishedAt > now) return 'scheduled';
  return post.isHidden ? 'hidden' : null;
}

function postUsage(type: MediaUsageType, post: PostState, now: Date): MediaUsage {
  const state = postState(post, now);
  return {
    type,
    label: post.title,
    url: state === null ? publicPostPath(post.author.username, post.slug) : null,
    state,
  };
}

const postStateSelect = {
  title: true,
  slug: true,
  publishedAt: true,
  deletedAt: true,
  isHidden: true,
  author: { select: { username: true } },
} satisfies Prisma.PostSelect;

async function describeUses(db: PrismaClient, uses: MediaUse[]): Promise<Map<string, MediaUsage>> {
  const ids = (...types: MediaUsageType[]) => [
    ...new Set(uses.filter((use) => types.includes(use.type)).map((use) => use.id)),
  ];
  const now = new Date();
  const [posts, comments, users, series, pages, forms, notices, banners] = await Promise.all([
    db.post.findMany({ where: { id: { in: ids('post', 'postHistory') } }, select: { id: true, ...postStateSelect } }),
    db.comment.findMany({
      where: { id: { in: ids('comment') } },
      select: { id: true, post: { select: postStateSelect } },
    }),
    db.user.findMany({ where: { id: { in: ids('profile') } }, select: { id: true, username: true } }),
    db.series.findMany({
      where: { id: { in: ids('series') } },
      select: { id: true, name: true, slug: true, isHidden: true, owner: { select: { username: true } } },
    }),
    db.staticPage.findMany({
      where: { id: { in: ids('staticPage') } },
      select: { id: true, title: true, slug: true, isPublished: true },
    }),
    db.formTemplate.findMany({ where: { id: { in: ids('formTemplate') } }, select: { id: true, title: true } }),
    db.siteNotice.findMany({ where: { id: { in: ids('notice') } }, select: { id: true, title: true } }),
    db.siteBanner.findMany({ where: { id: { in: ids('banner') } }, select: { id: true, title: true } }),
  ]);
  const described = new Map<string, MediaUsage>();
  const set = (type: MediaUsageType, id: number, usage: Omit<MediaUsage, 'type'>) =>
    described.set(`${type}:${id}`, { type, ...usage });
  for (const post of posts) {
    described.set(`post:${post.id}`, postUsage('post', post, now));
    described.set(`postHistory:${post.id}`, postUsage('postHistory', post, now));
  }
  for (const comment of comments) described.set(`comment:${comment.id}`, postUsage('comment', comment.post, now));
  for (const user of users) {
    set('profile', user.id, { label: user.username, url: `/@${encodeURIComponent(user.username)}`, state: null });
  }
  for (const row of series) {
    set('series', row.id, {
      label: row.name,
      url: row.isHidden ? null : `/@${encodeURIComponent(row.owner.username)}/series/${encodeURIComponent(row.slug)}`,
      state: row.isHidden ? 'hidden' : null,
    });
  }
  for (const page of pages) {
    set('staticPage', page.id, {
      label: page.title,
      url: page.isPublished ? `/static/${encodeURIComponent(page.slug)}` : null,
      state: page.isPublished ? null : 'hidden',
    });
  }
  for (const form of forms) set('formTemplate', form.id, { label: form.title, url: null, state: null });
  for (const notice of notices) set('notice', notice.id, { label: notice.title, url: null, state: null });
  for (const banner of banners) set('banner', banner.id, { label: banner.title, url: null, state: null });
  return described;
}

async function describeUploaders(db: PrismaClient, groups: MediaGroup[]): Promise<Map<string, string>> {
  const uploaders = new Map<string, string>();
  const rows = await db.uploadedImage.findMany({
    where: { path: { in: groups.flatMap((group) => group.files.map((file) => file.path)) } },
    select: { path: true, user: { select: { username: true } } },
  });
  const owners = new Map(rows.map((row) => [row.path, row.user?.username]));
  const avatarOwners = new Map<string, string>();
  for (const group of groups) {
    const owner = group.files.map((file) => owners.get(file.path)).find(Boolean);
    if (owner) uploaders.set(group.path, owner);
    else if (group.category === 'avatar') {
      const username = parseMediaPath(group.path)?.parts[3];
      if (username && group.path.split('/').length > 4) avatarOwners.set(group.path, username);
    }
  }
  if (avatarOwners.size) {
    const known = await db.user.findMany({
      where: { username: { in: [...new Set(avatarOwners.values())] } },
      select: { username: true },
    });
    const usernames = new Set(known.map((user) => user.username));
    for (const [path, username] of avatarOwners) if (usernames.has(username)) uploaders.set(path, username);
  }
  return uploaders;
}

async function claimGroup(root: string, group: MediaGroup): Promise<string | null> {
  const primary = resolve(root, ...group.path.split('/'));
  const claim = resolve(dirname(primary), `.media-delete-${randomBytes(12).toString('hex')}-${group.name}`);
  try {
    await rename(primary, claim);
    return claim;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function restoreGroup(root: string, claimed: ClaimedGroup): Promise<void> {
  await rename(claimed.claim, resolve(root, ...claimed.group.path.split('/'))).catch((error) =>
    logError('BLEX could not put back a media file.', error),
  );
}

export async function restoreInterruptedDeletions(mediaRoot: string): Promise<number> {
  const root = await mediaRootPath(mediaRoot);
  if (!root) return 0;
  let restored = 0;
  for (const category of mediaCategories) {
    const directory = resolve(root, 'images', category);
    if (!(await isRealDirectory(directory))) continue;
    for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
      const name = claimName.exec(entry.name)?.[1];
      if (!name || !entry.isFile()) continue;
      const claim = resolve(entry.parentPath, entry.name);
      const original = resolve(entry.parentPath, name);
      try {
        if (await lstat(original).catch(() => null)) await unlink(claim);
        else {
          await rename(claim, original);
          restored += 1;
        }
      } catch (error) {
        if (!isMissing(error)) logError('BLEX could not put back a media file.', error);
      }
    }
  }
  return restored;
}

async function removeEmptyDirectories(root: string, paths: string[]): Promise<void> {
  const directories = new Set(paths.map((path) => path.split('/').slice(0, -1).join('/')));
  for (const directory of directories) {
    const parts = directory.split('/');
    while (parts.length > categoryDirectoryDepth) {
      const removed = await rmdir(resolve(root, ...parts)).then(
        () => true,
        () => false,
      );
      if (!removed) break;
      parts.pop();
    }
  }
}

export function createMediaLibrary(db: PrismaClient, mediaRoot: string | undefined) {
  let cached: { index: MediaIndex; expiresAt: number } | null = null;
  let building: Promise<MediaIndex> | null = null;
  let generation = 0;

  const readIndex = (root: string, refresh: boolean): Promise<MediaIndex> => {
    if (!refresh && cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.index);
    if (building) return building;
    const startedGeneration = generation;
    building = (async () => {
      const checkedAt = new Date();
      const groups = (await scanMediaGroups(root)).sort(byNewest);
      const uses = await collectMediaUses(db);
      const index = { checkedAt, groups, uses };
      if (startedGeneration === generation) cached = { index, expiresAt: Date.now() + indexLifetimeMs };
      return index;
    })().finally(() => {
      building = null;
    });
    return building;
  };

  const forget = (deleted: ReadonlySet<string>, stale: boolean) => {
    generation += 1;
    if (stale) cached = null;
    else if (cached && deleted.size) {
      cached.index.groups = cached.index.groups.filter((group) => !deleted.has(group.path));
    }
  };

  async function list(input: {
    filter: MediaFilter;
    page: number;
    refresh: boolean;
  }): Promise<ApiResult<MediaLibrary>> {
    const root = await mediaRootPath(mediaRoot);
    if (!root) return storageUnavailable();
    const index = await readIndex(root, input.refresh);
    const now = Date.now();
    const entries = index.groups.map((group) => ({ group, uses: index.uses.get(group.key) ?? [] }));
    const unused = entries.filter((entry) => !entry.uses.length);
    const filtered =
      input.filter === 'used'
        ? entries.filter((entry) => entry.uses.length)
        : input.filter === 'unused'
          ? unused
          : entries;
    const pagination = pageOf(input.page, filtered.length);
    const visible = filtered.slice((pagination.page - 1) * pageSize, pagination.page * pageSize);
    const preview = visible.flatMap((entry) => entry.uses.slice(0, usagePreviewLimit));
    const [usages, uploaders] = await Promise.all([
      describeUses(db, preview),
      describeUploaders(
        db,
        visible.map((entry) => entry.group),
      ),
    ]);
    return {
      ok: true,
      body: {
        items: visible.map(({ group, uses }) => ({
          path: group.path,
          name: group.name,
          url: mediaUrl(group.path),
          kind: mediaKind(group.name),
          size: group.size,
          uploader: uploaders.get(group.path) ?? null,
          uploadedDate: group.uploadedOn,
          isUsed: uses.length > 0,
          isRecent: isRecent(group.modifiedAt, now),
          usageCount: uses.length,
          usages: uses
            .slice(0, usagePreviewLimit)
            .map((use) => usages.get(`${use.type}:${use.id}`) ?? { type: use.type, label: '', url: null, state: null }),
        })),
        pagination,
        summary: {
          total: entries.length,
          totalSize: entries.reduce((total, entry) => total + entry.group.size, 0),
          used: entries.length - unused.length,
          unused: unused.length,
          unusedSize: unused.reduce((total, entry) => total + entry.group.size, 0),
        },
        checkedDate: isoWithOffset(index.checkedAt) ?? '',
        protectionHours: recentProtectionHours,
      },
    };
  }

  async function removeBatch(
    root: string,
    actorId: number,
    targets: Array<{ requested: string; group: MediaGroup }>,
    result: MediaDeletion,
    removed: Set<string>,
  ): Promise<void> {
    const claimed: ClaimedGroup[] = [];
    for (const target of targets) {
      const claim = await claimGroup(root, target.group).catch(async (error) => {
        for (const entry of claimed) await restoreGroup(root, entry);
        throw error;
      });
      if (!claim) {
        result.kept.push({ path: target.requested, reason: 'missing' });
        continue;
      }
      const entry = { ...target, claim };
      const info = await lstat(claim).catch(() => null);
      if (!info || isRecent(info.mtimeMs, Date.now())) {
        await restoreGroup(root, entry);
        result.kept.push({ path: target.requested, reason: 'recent' });
        continue;
      }
      claimed.push(entry);
    }
    if (!claimed.length) return;
    let used: Set<string>;
    try {
      used = await db.$transaction(
        async (tx) => {
          const inUse = await findUsedMediaKeys(tx, new Set(claimed.map((entry) => entry.group.key)));
          const removable = claimed.filter((entry) => !inUse.has(entry.group.key));
          if (removable.length) {
            await tx.uploadedImage.deleteMany({
              where: { path: { in: removable.flatMap((entry) => entry.group.files.map((file) => file.path)) } },
            });
            await tx.adminLog.createMany({
              data: removable.map((entry) => ({
                userId: actorId,
                target: 'media',
                objectName: entry.group.path.slice(0, 200),
                action: 3,
                message: 'Deleted unused media file',
              })),
            });
          }
          return inUse;
        },
        { timeout: 15_000 },
      );
    } catch (error) {
      for (const entry of claimed) await restoreGroup(root, entry);
      throw error;
    }
    const deleted: string[] = [];
    for (const entry of claimed) {
      if (used.has(entry.group.key)) {
        await restoreGroup(root, entry);
        result.kept.push({ path: entry.requested, reason: 'inUse' });
        continue;
      }
      await unlink(entry.claim).catch(() => undefined);
      for (const file of entry.group.files.slice(1)) {
        await unlink(resolve(root, ...file.path.split('/'))).catch(() => undefined);
      }
      result.deleted.push(entry.requested);
      result.deletedSize += entry.group.size;
      removed.add(entry.group.path);
      deleted.push(entry.group.path);
    }
    await removeEmptyDirectories(root, deleted);
  }

  async function remove(actorId: number, paths: string[]): Promise<ApiResult<MediaDeletion>> {
    const root = await mediaRootPath(mediaRoot);
    if (!root) return storageUnavailable();
    const result: MediaDeletion = { deleted: [], deletedSize: 0, kept: [] };
    const targets: Array<{ requested: string; group: MediaGroup }> = [];
    const seen = new Set<string>();
    const removed = new Set<string>();
    const now = Date.now();
    for (const requested of paths) {
      const group = await resolveMediaGroup(root, requested);
      if (!group) {
        result.kept.push({ path: requested, reason: 'missing' });
        continue;
      }
      if (seen.has(group.path)) continue;
      seen.add(group.path);
      if (isRecent(group.modifiedAt, now)) {
        result.kept.push({ path: requested, reason: 'recent' });
        continue;
      }
      targets.push({ requested, group });
    }
    try {
      for (let start = 0; start < targets.length; start += deleteBatchSize) {
        await removeBatch(root, actorId, targets.slice(start, start + deleteBatchSize), result, removed);
      }
    } finally {
      forget(removed, result.kept.length > 0);
    }
    return { ok: true, body: result };
  }

  return { list, remove };
}

export function parseMediaFilter(value: string | null): MediaFilter {
  return value === 'used' || value === 'unused' ? value : 'all';
}

export function parseDeletePaths(body: unknown): ApiResult<string[]> {
  const invalid = (message: string) => ({ ok: false as const, code: 'VA', message });
  const paths = body && typeof body === 'object' && 'paths' in body ? body.paths : undefined;
  if (!Array.isArray(paths)) return invalid(systemMessage('Send the media files to delete as a list of paths.'));
  if (paths.length === 0) return invalid(systemMessage('Choose at least one media file to delete.'));
  if (paths.length > maxDeletePaths) {
    return invalid(systemMessage('Choose up to {value0} media files to delete.', { value0: maxDeletePaths }));
  }
  const valid = paths.filter((path): path is string => parseMediaPath(path) !== null);
  if (valid.length !== paths.length) {
    return invalid(systemMessage('Media paths must be files in images/content, images/title, or images/avatar.'));
  }
  return { ok: true, body: [...new Set(valid)] };
}
