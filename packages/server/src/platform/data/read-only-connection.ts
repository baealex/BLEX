import type { PrismaClient } from '@prisma/client';

export async function makeConnectionReadOnly(db: PrismaClient) {
  await db.$executeRaw`PRAGMA query_only = ON`;
}
