import type { FastifyRequest } from 'fastify';

const prismaOperation = /^Invalid `prisma\.[\w$.]+\(\)` invocation/m;

function safeMessage(error: Error): string {
  if (error.name === 'PrismaClientValidationError') {
    return prismaOperation.exec(error.message)?.[0] ?? 'Invalid database query';
  }
  return error.message
    .split('\n')
    .filter((line) => line.trim())
    .join('\n');
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return `Thrown value of type ${typeof error}`;
  const code = 'code' in error && error.code ? ` [${String(error.code)}]` : '';
  const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  return [`${error.name}${code}: ${safeMessage(error)}`, ...frames].join('\n');
}

export function logError(message: string, error: unknown): void {
  const cause = error instanceof Error && error.cause ? `\nCaused by ${describeError(error.cause)}` : '';
  console.error(`${message}\n${describeError(error)}${cause}`);
}

export function logRequestError(request: FastifyRequest, error: unknown, message = 'BLEX request failed'): void {
  logError(`${message}: ${request.method} ${request.routeOptions.url ?? 'unknown route'}`, error);
}
