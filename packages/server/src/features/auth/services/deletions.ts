import type { Prisma } from '@prisma/client';

export async function isLastAdministrator(tx: Prisma.TransactionClient, userId: number): Promise<boolean> {
  const superuser = await tx.user.findFirst({ where: { id: userId, isSuperuser: true }, select: { id: true } });
  if (!superuser) return false;
  const other = await tx.user.findFirst({
    where: { id: { not: userId }, isSuperuser: true, isActive: true },
    select: { id: true },
  });
  return other === null;
}

export async function deleteAccountRows(tx: Prisma.TransactionClient, userId: number) {
  await tx.$executeRaw`DELETE FROM "Notification"
    WHERE json_extract("messageParams", '$.comment_id') IN (SELECT "id" FROM "Comment" WHERE "authorId" = ${userId})`;
  await tx.user.deleteMany({ where: { id: userId } });
}
