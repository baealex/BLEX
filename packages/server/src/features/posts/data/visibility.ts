import type { Prisma } from '@prisma/client';

export function publicPostWhere(now: Date = new Date()) {
  return {
    deletedAt: null,
    publishedAt: { lte: now },
    isHidden: false,
    author: { isActive: true },
  } satisfies Prisma.PostWhereInput;
}
