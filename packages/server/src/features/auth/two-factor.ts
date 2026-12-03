import { createHash, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { Secret, TOTP } from 'otpauth';
import { decryptSecret } from './encrypted-secret.js';

export interface StoredSecondFactor {
  totpSecret: string;
  recoveryKey: string;
}

export class RecoveryKeySpent extends Error {}

export function isRecoveryCode(code: string): boolean {
  return code.length > 6;
}

export async function spendRecoveryKey(
  tx: Prisma.TransactionClient,
  userId: number,
  storedKey: string,
  keptSessionHash?: string,
) {
  const { count } = storedKey.trim()
    ? await tx.twoFactorAuth.deleteMany({ where: { userId, recoveryKey: storedKey } })
    : { count: 0 };
  if (count !== 1) throw new RecoveryKeySpent();
  await tx.session.updateMany({
    where: { userId, ...(keptSessionHash ? { tokenHash: { not: keptSessionHash } } : {}) },
    data: { verifiedUntil: null, verifiedFactorId: null, requiresFactor: false },
  });
}

export function verifySecondFactor(
  stored: StoredSecondFactor,
  code: string,
  cipherKey: string,
  timestamp = Date.now(),
): number | 'recovery' | null {
  if (isRecoveryCode(code)) {
    const recoveryKey = stored.recoveryKey.trim();
    const token = code.trim();
    if (!recoveryKey || !token) return null;
    const validHash = /^[a-f0-9]{64}$/.test(recoveryKey);
    const expected = Buffer.from(recoveryKey, validHash ? 'hex' : 'utf8');
    const supplied = validHash ? createHash('sha256').update(token).digest() : Buffer.from(token);
    return expected.length === supplied.length && timingSafeEqual(expected, supplied) ? 'recovery' : null;
  }

  const encoded = stored.totpSecret.trim();
  return matchTotpStep(decryptSecret(encoded, cipherKey) ?? encoded, code, timestamp);
}

export function matchTotpStep(secret: string, code: string, timestamp = Date.now()): number | null {
  if (!/^\d{6}$/.test(code) || !/^[A-Z2-7]{16,64}=*$/i.test(secret)) return null;
  try {
    const totp = new TOTP({
      secret: Secret.fromBase32(secret.toUpperCase()),
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    });
    const offset = totp.validate({ token: code, window: 1, timestamp });
    return offset === null ? null : Math.floor(timestamp / (totp.period * 1_000)) + offset;
  } catch {
    return null;
  }
}

export async function claimSecondFactor(
  db: Prisma.TransactionClient,
  stored: StoredSecondFactor & { id: number },
  code: string,
  cipherKey: string,
): Promise<boolean> {
  const step = verifySecondFactor(stored, code, cipherKey);
  if (step === null) return false;
  if (step === 'recovery') return true;
  const { count } = await db.twoFactorAuth.updateMany({
    where: {
      id: stored.id,
      totpSecret: stored.totpSecret,
      OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
    },
    data: { lastUsedStep: step },
  });
  return count === 1;
}
