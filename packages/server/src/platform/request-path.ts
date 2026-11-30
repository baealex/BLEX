import { AsyncLocalStorage } from 'node:async_hooks';
import type { FastifyInstance } from 'fastify';

const returnPaths = new AsyncLocalStorage<string>();

export function requestReturnPath(): string | undefined {
  return returnPaths.getStore();
}

export function registerRequestReturnPath(app: FastifyInstance, toReturnPath: (url: string) => string): void {
  app.addHook('onRequest', (request, _reply, done) => {
    if (/^\/(?:assets|resources)\//.test(request.url)) return done();
    returnPaths.run(toReturnPath(request.url), done);
  });
}
