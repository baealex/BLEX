import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const privateDirectory = '_work_logs';
const missingFileCodes = ['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG'];

function isPublicPath(parts: string[]): boolean {
  return (
    parts.length > 0 &&
    parts[0] !== privateDirectory &&
    parts.every((part) => part.length > 0 && !part.startsWith('.') && !/[\\\u0000]/.test(part))
  );
}

export async function findPublicFile(root: string, path: string): Promise<string | null> {
  const requested = path.split('/');
  if (!isPublicPath(requested)) return null;
  try {
    const file = await realpath(resolve(root, ...requested));
    const stored = relative(root, file);
    return !isAbsolute(stored) && isPublicPath(stored.split(sep)) && (await stat(file)).isFile() ? stored : null;
  } catch (error) {
    if (error instanceof Error && 'code' in error && missingFileCodes.includes(String(error.code))) return null;
    throw error;
  }
}
