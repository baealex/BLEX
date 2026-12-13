import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { requestLocale } from './request-locale.js';

const koreanMessages = JSON.parse(
  readFileSync(new URL('../../../data/api-messages.ko.json', import.meta.url), 'utf8'),
) as Record<string, string>;
const loginMessages = new Set(['', 'Login required.', 'Log in to continue.']);
const silentLoginPaths =
  /^\/v1\/(?:setting\/(?!trash-posts)|subscriptions|global-(?:banners|notices)|admin\/|site-settings|login-settings|integration-settings|static-pages)/;

export function registerApiMessages(app: FastifyInstance) {
  app.addHook('preSerialization', async (request, _reply, payload) => {
    if (!request.url.startsWith('/v1/') || payload === null || typeof payload !== 'object' || Array.isArray(payload))
      return payload;
    const { status } = payload as { status?: unknown };
    if (status !== 'DONE' && status !== 'ERROR') return payload;
    const response = { ...payload } as Record<string, unknown>;
    if (response.errorCode === 'error:NL' && loginMessages.has(String(response.errorMessage ?? ''))) {
      response.errorMessage = silentLoginPaths.test(request.url) ? '' : 'Login required.';
    }
    const mediaLimit = /^Media files must be ([\d.]+) MiB or smaller\.$/.exec(String(response.errorMessage ?? ''));
    if (status === 'ERROR' && mediaLimit && requestLocale() === 'ko') {
      response.errorMessage = koreanMessages['Media files must be {limit} MiB or smaller.'].replace(
        '{limit}',
        mediaLimit[1],
      );
    }
    if (
      status === 'ERROR' &&
      typeof response.errorMessage === 'string' &&
      koreanMessages[response.errorMessage] &&
      requestLocale() === 'ko'
    ) {
      response.errorMessage = koreanMessages[response.errorMessage];
    }
    const result = response.body as { message?: unknown } | undefined;
    if (
      status === 'DONE' &&
      typeof result?.message === 'string' &&
      koreanMessages[result.message] &&
      requestLocale() === 'ko'
    ) {
      response.body = { ...result, message: koreanMessages[result.message] };
    }
    return response;
  });
}
