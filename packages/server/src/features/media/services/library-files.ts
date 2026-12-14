import { lstat, readdir, realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { localDate } from '../../../platform/date-format.js';
import { cleanMediaName, type MediaCategory, mediaCategories, mediaKey } from './library-references.js';

export interface MediaFile {
  path: string;
  size: number;
  modifiedAt: number;
}

export interface MediaGroup {
  path: string;
  category: MediaCategory;
  name: string;
  key: string;
  files: MediaFile[];
  size: number;
  modifiedAt: number;
  uploadedOn: string | null;
}

const maxPathLength = 1024;

function isMediaCategory(value: string | undefined): value is MediaCategory {
  return mediaCategories.some((category) => category === value);
}

function isVisibleName(name: string): boolean {
  return name.length > 0 && !name.startsWith('.') && !/[\\\u0000]/.test(name);
}

export function parseMediaPath(value: unknown): { category: MediaCategory; parts: string[] } | null {
  if (typeof value !== 'string' || value.length > maxPathLength) return null;
  const parts = value.split('/');
  const category = parts[1];
  if (parts.length < 3 || parts[0] !== 'images' || !isMediaCategory(category) || !parts.every(isVisibleName)) {
    return null;
  }
  return { category, parts };
}

export function mediaUrl(path: string): string {
  return `/resources/media/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export async function mediaRootPath(mediaRoot: string | undefined): Promise<string | null> {
  if (!mediaRoot) return null;
  try {
    const root = await realpath(mediaRoot);
    return (await stat(root)).isDirectory() ? root : null;
  } catch {
    return null;
  }
}

function uploadedOn(parts: string[], modifiedAt: number): string | null {
  const [year, month, day] = parts.slice(2, 5).map(Number);
  if (
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    year >= 2000 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= 31
  ) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return localDate(new Date(modifiedAt)) || null;
}

export function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(String(error.code));
}

export async function isRealDirectory(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    return info.isDirectory() && !info.isSymbolicLink();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function readDirectory(
  root: string,
  parts: string[],
  category: MediaCategory,
): Promise<{ groups: MediaGroup[]; directories: string[] }> {
  const entries = await readdir(resolve(root, ...parts), { withFileTypes: true });
  const directories: string[] = [];
  const files: Array<{ name: string; file: MediaFile }> = [];
  await Promise.all(
    entries.map(async (entry) => {
      if (!isVisibleName(entry.name) || entry.isSymbolicLink()) return;
      if (entry.isDirectory()) {
        directories.push(entry.name);
        return;
      }
      if (!entry.isFile()) return;
      try {
        const info = await lstat(resolve(root, ...parts, entry.name));
        if (!info.isFile() || info.isSymbolicLink()) return;
        files.push({
          name: entry.name,
          file: { path: [...parts, entry.name].join('/'), size: info.size, modifiedAt: info.mtimeMs },
        });
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }),
  );
  const byName = new Map<string, Array<{ name: string; file: MediaFile }>>();
  for (const entry of files.sort((left, right) => left.name.localeCompare(right.name))) {
    const cleaned = cleanMediaName(entry.name);
    byName.set(cleaned, [...(byName.get(cleaned) ?? []), entry]);
  }
  const groups: MediaGroup[] = [];
  for (const [cleaned, members] of byName) {
    const primaryIndex = Math.max(
      0,
      members.findIndex((member) => member.name === cleaned),
    );
    const primary = members[primaryIndex];
    if (!primary) continue;
    const ordered = [primary, ...members.filter((_, index) => index !== primaryIndex)];
    groups.push({
      path: primary.file.path,
      category,
      name: primary.name,
      key: mediaKey(category, cleaned),
      files: ordered.map((member) => member.file),
      size: ordered.reduce((total, member) => total + member.file.size, 0),
      modifiedAt: primary.file.modifiedAt,
      uploadedOn: uploadedOn(parts, primary.file.modifiedAt),
    });
  }
  return { groups, directories };
}

export async function scanMediaGroups(root: string): Promise<MediaGroup[]> {
  const groups: MediaGroup[] = [];
  if (!(await isRealDirectory(resolve(root, 'images')))) return groups;
  for (const category of mediaCategories) {
    const queue = [['images', category]];
    if (!(await isRealDirectory(resolve(root, 'images', category)))) continue;
    while (queue.length) {
      const parts = queue.pop();
      if (!parts) continue;
      try {
        const found = await readDirectory(root, parts, category);
        groups.push(...found.groups);
        for (const directory of found.directories) queue.push([...parts, directory]);
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
  }
  return groups;
}

export async function resolveMediaGroup(root: string, path: string): Promise<MediaGroup | null> {
  const parsed = parseMediaPath(path);
  if (!parsed) return null;
  const directory = parsed.parts.slice(0, -1);
  for (let depth = 1; depth <= directory.length; depth += 1) {
    if (!(await isRealDirectory(resolve(root, ...directory.slice(0, depth))))) return null;
  }
  try {
    const { groups } = await readDirectory(root, directory, parsed.category);
    return groups.find((group) => group.files.some((file) => file.path === path)) ?? null;
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}
