import type { Prisma, PrismaClient } from '@prisma/client';
import type { CoverImageLibrary } from '@blex/contracts/cover-images';

const pageSize = 24;

export async function listAuthorCovers(
  db: PrismaClient,
  userId: number,
  params: URLSearchParams,
): Promise<CoverImageLibrary> {
  const requested = Number(params.get('page') ?? 1);
  const page =
    Number.isSafeInteger(requested) && requested > 0 && requested <= Math.floor(2_147_483_647 / pageSize)
      ? requested
      : 1;
  const search = (params.get('search') ?? '').trim().slice(0, 200);
  const where: Prisma.PostWhereInput = {
    authorId: userId,
    deletedAt: null,
    title: { contains: search },
    AND: [
      { OR: [{ image: { startsWith: 'images/content/' } }, { image: { startsWith: 'images/title/' } }] },
      {
        OR: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'].map((extension) => ({
          image: { endsWith: `.${extension}` },
        })),
      },
    ],
  };
  const groups = await db.post.groupBy({
    by: ['image'],
    where,
    _max: { updatedAt: true },
    orderBy: [{ _max: { updatedAt: 'desc' } }, { image: 'asc' }],
    take: pageSize + 1,
    skip: (page - 1) * pageSize,
  });
  const visible = groups.slice(0, pageSize);
  if (!visible.length) return { items: [], page, hasNext: false };
  const latest = await db.post.groupBy({
    by: ['image'],
    where: {
      ...where,
      OR: visible.flatMap((group) =>
        group._max.updatedAt ? [{ image: group.image, updatedAt: group._max.updatedAt }] : [],
      ),
    },
    _max: { id: true },
  });
  const posts = await db.post.findMany({
    where: {
      authorId: userId,
      deletedAt: null,
      id: { in: latest.flatMap((group) => (group._max.id === null ? [] : [group._max.id])) },
    },
    select: { image: true, title: true },
  });
  const titles = new Map(posts.map((post) => [post.image, post.title]));
  return {
    items: visible.flatMap((group) =>
      group._max.updatedAt && titles.has(group.image)
        ? [
            {
              url: `/resources/media/${group.image.split('/').map(encodeURIComponent).join('/')}`,
              title: titles.get(group.image) ?? '',
              lastUsedAt: group._max.updatedAt.toISOString(),
            },
          ]
        : [],
    ),
    page,
    hasNext: groups.length > pageSize,
  };
}
