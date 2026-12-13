import type { Prisma } from '@prisma/client';
import { createToken } from './session.js';

export async function createWelcomeNotification(
  tx: Prisma.TransactionClient,
  userId: number,
  name: string,
  message: string | null | undefined,
  url: string | null | undefined,
): Promise<void> {
  if (!message) return;
  const createdAt = new Date();
  await tx.notification.create({
    data: {
      key: createToken(),
      url: url || '/',
      userId,
      content: message.replaceAll('{name}', () => name),
      messageParams: {},
      createdAt,
      updatedAt: createdAt,
    },
  });
}
