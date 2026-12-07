import type { Prisma, PrismaClient } from '@prisma/client';
import type { PostImageLibrary } from '@blex/contracts/post-images';
import { postImageMigrationId } from '../../../startup/data-migrations.js';

export class PostImageIndexPreparingError extends Error {}

async function requireIndex(db: PrismaClient) {
  const ready = await db.dataMigration.findUnique({
    where: { id: postImageMigrationId },
    select: { completedAt: true },
  });
  if (!ready?.completedAt) throw new PostImageIndexPreparingError('The post image library is being prepared.');
}

export async function listPostImages(
  db: PrismaClient,
  authorId: number,
  params: URLSearchParams,
): Promise<PostImageLibrary> {
  await requireIndex(db);
  const size = 24;
  const requested = Number(params.get('page') ?? 1);
  const page =
    Number.isSafeInteger(requested) && requested > 0 && requested <= Math.floor(2_147_483_647 / size) ? requested : 1;
  const kind = params.get('kind');
  const where: Prisma.PostImageReferenceWhereInput = {
    post: { authorId, deletedAt: null, title: { contains: (params.get('search') ?? '').trim().slice(0, 200) } },
    kind: kind === 'body' || kind === 'cover' ? kind : undefined,
  };
  const groups = await db.postImageReference.groupBy({
    by: ['path'],
    where,
    _max: { updatedAt: true },
    orderBy: [{ _max: { updatedAt: 'desc' } }, { path: 'asc' }],
    take: size + 1,
    skip: (page - 1) * size,
  });
  const visible = groups.slice(0, size);
  if (!visible.length) return { items: [], page, hasNext: false };
  const latest = await db.postImageReference.groupBy({
    by: ['path'],
    where: {
      ...where,
      OR: visible.flatMap((group) =>
        group._max.updatedAt ? [{ path: group.path, updatedAt: group._max.updatedAt }] : [],
      ),
    },
    _max: { postId: true },
  });
  const posts = await db.post.findMany({
    where: {
      authorId,
      deletedAt: null,
      id: { in: latest.flatMap((group) => (group._max.postId === null ? [] : [group._max.postId])) },
    },
    select: { id: true, title: true },
  });
  const titles = new Map(posts.map((post) => [post.id, post.title]));
  const owners = new Map(latest.map((group) => [group.path, group._max.postId]));
  return {
    items: visible.flatMap((group) => {
      const id = owners.get(group.path);
      return id && group._max.updatedAt && titles.has(id)
        ? [
            {
              url: `/resources/media/${group.path.split('/').map(encodeURIComponent).join('/')}`,
              title: titles.get(id) ?? '',
              lastUsedAt: group._max.updatedAt.toISOString(),
            },
          ]
        : [];
    }),
    page,
    hasNext: groups.length > size,
  };
}

export async function hasPostImageAccess(db: PrismaClient, authorId: number, path: string) {
  await requireIndex(db);
  return Boolean(
    await db.postImageReference.findFirst({
      where: { path, post: { authorId, deletedAt: null } },
      select: { postId: true },
    }),
  );
}
