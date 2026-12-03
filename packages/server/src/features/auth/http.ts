import formBody from '@fastify/formbody';
import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DeveloperRateLimit } from '../developer-api/services/rate-limit.js';
import {
  authCookieOptions,
  csrfCookie,
  refreshCsrf,
  sessionCookie,
  setSessionCookies,
} from '../../platform/cookies.js';
import { csrfPattern, formInput, validCsrf } from '../../platform/csrf.js';
import { registerLoginPage } from './login-page.js';
import { registerPasswordReset } from './password-reset.js';
import { loginDeviceCookie, reserveLoginAttempt, setLoginDeviceCookie } from './login-attempts.js';
import {
  consumePendingOAuth,
  loginPath,
  oauthChallengeCookie,
  publicOAuthProviders,
  readPendingOAuth,
  registerOAuthRoutes,
  safeReturnPath,
} from './oauth.js';
import { authenticatePassword, resolveLoginName } from './password-login.js';
import { createSession, deleteSession, loginBody, readSession } from './session.js';
import { registerAccountSecurity } from './security.js';
import { registerSetup } from './setup.js';
import { registerSignup, signupCaptchaSiteKey } from './signup.js';
import { claimSecondFactor, isRecoveryCode } from './two-factor.js';
import { done as success, failure } from '../../platform/response.js';

export interface AuthConfig {
  secretKey: string;
  cipherKey: string;
  fetchProvider?: typeof fetch;
  setupToken?: string;
  mediaRoot?: string;
  deliverNotifications?: boolean;
  trustedProxies?: string[];
  developerRateLimit?: Partial<DeveloperRateLimit>;
}

class ExpiredOAuthChallenge extends Error {}

function signedInBody(user: Parameters<typeof loginBody>[0], spentRecoveryKey: string | undefined) {
  return spentRecoveryKey === undefined ? loginBody(user) : { ...loginBody(user), recoveryKeyUsed: true };
}

async function sendFormLoginToPage(siteUrl: URL, request: FastifyRequest, reply: FastifyReply, payload: unknown) {
  if (request.headers['sec-fetch-dest'] !== 'document' || typeof payload !== 'string') return payload;
  let result: { status?: string; body?: { security?: boolean } };
  try {
    result = JSON.parse(payload);
  } catch {
    return payload;
  }
  const signedIn = reply.statusCode === 200 && result.status === 'DONE' && !result.body?.security;
  const next = safeReturnPath(formInput(request).next, siteUrl);
  reply
    .code(303)
    .header('Location', signedIn ? next : loginPath(next))
    .removeHeader('Content-Type');
  return '';
}

export function registerAuthentication(app: FastifyInstance, db: PrismaClient, siteUrl: URL, config: AuthConfig) {
  const cookieOptions = authCookieOptions(siteUrl);

  app.register(async (routes) => {
    await routes.register(formBody);
    routes.removeContentTypeParser('application/json');
    routes.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
      try {
        done(null, JSON.parse(body as string));
      } catch {
        done(null, {});
      }
    });

    routes.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
    });

    registerOAuthRoutes(routes, db, siteUrl, config);
    registerSignup(routes, db, siteUrl, config);
    registerAccountSecurity(routes, db, siteUrl, config);
    registerPasswordReset(routes, db, siteUrl, config);
    if (config.setupToken) registerSetup(routes, db, siteUrl, config.setupToken, config.secretKey);
    await registerLoginPage(routes, db, siteUrl, config);

    routes.get('/v1/login', async (request, reply) => {
      if (!csrfPattern.test(request.cookies[csrfCookie] ?? '')) refreshCsrf(reply, siteUrl);
      const user = await readSession(db, request.cookies[sessionCookie], config.secretKey);
      if (!user) return failure('NL');
      return success(loginBody(user));
    });

    routes.get('/v1/login/options', async (request, reply) => {
      if (!csrfPattern.test(request.cookies[csrfCookie] ?? '')) refreshCsrf(reply, siteUrl);
      const [providers, captchaSiteKey] = await Promise.all([
        publicOAuthProviders(db, config.cipherKey),
        signupCaptchaSiteKey(db, config.cipherKey),
      ]);
      return success({ providers: providers.map(({ key, name }) => ({ key, name })), captchaSiteKey });
    });

    const onSend = (request: FastifyRequest, reply: FastifyReply, payload: unknown) =>
      sendFormLoginToPage(siteUrl, request, reply, payload);
    routes.post('/v1/login', { onSend }, async (request, reply) => {
      if (!validCsrf(request, siteUrl)) return reply.code(403).send(failure('RJ'));
      const { username = '', password = '', code = '', oauth2fa: oauthTwoFactor, oauthToken } = formInput(request);
      const oauthRequest = oauthTwoFactor === true || oauthTwoFactor === 'true' || Boolean(oauthToken);
      const challengeToken = request.cookies[oauthChallengeCookie];
      const deviceCookie = request.cookies[loginDeviceCookie];
      const pending = oauthRequest || (!password && code) ? await readPendingOAuth(db, challengeToken) : null;
      if (oauthRequest || (pending && !password && code && username === pending.username)) {
        if (!pending) return failure('RJ', 'The authentication token has expired. Please log in again.');
        if (typeof code !== 'string' || !code) return failure('VA', 'A two-factor authentication code is required.');
        const factor = pending.twoFactor;
        if (!factor) return failure('RJ');
        const release = await reserveLoginAttempt(db, config.secretKey, request.ip, pending.username, deviceCookie);
        if (!release) return failure('RJ', 'Too many failed attempts. Please try again later.');
        const valid = await db
          .$transaction(async (tx) => {
            if (!(await claimSecondFactor(tx, factor, code, config.cipherKey))) return false;
            if (!(await consumePendingOAuth(tx, challengeToken))) throw new ExpiredOAuthChallenge();
            return true;
          })
          .catch((error: unknown) => {
            if (error instanceof ExpiredOAuthChallenge) return null;
            throw error;
          });
        if (valid === null) return failure('RJ', 'The authentication token has expired. Please log in again.');
        if (!valid) return failure('RJ', 'The two-factor authentication code is incorrect.');

        await release();
        const spentRecoveryKey = isRecoveryCode(code) ? factor.recoveryKey : undefined;
        const token = await createSession(
          db,
          { ...pending, spentRecoveryKey },
          config.secretKey,
          request.cookies[sessionCookie],
        );
        if (!token && spentRecoveryKey !== undefined)
          return failure('RJ', 'The two-factor authentication code is incorrect.');
        const user = await readSession(db, token ?? undefined, config.secretKey);
        if (!token || !user) return failure('AT');
        reply.clearCookie(oauthChallengeCookie, cookieOptions);
        setSessionCookies(reply, siteUrl, token);
        setLoginDeviceCookie(reply, siteUrl, config.secretKey, user, deviceCookie);
        return success(signedInBody(user, spentRecoveryKey));
      }
      if (typeof username !== 'string' || typeof password !== 'string' || typeof code !== 'string')
        return failure('AT');

      const loginName = await resolveLoginName(db, username);
      const release = await reserveLoginAttempt(db, config.secretKey, request.ip, loginName, deviceCookie);
      if (!release) return failure('RJ', 'Too many failed attempts. Please try again later.');
      const result = await authenticatePassword(db, loginName, password, code, config.cipherKey);
      if (result.status === 'invalid-credentials') return failure('AT');
      if (result.status === 'invalid-second-factor')
        return failure('RJ', 'The two-factor authentication code is incorrect.');
      if (result.status === 'recovery-key-spent') {
        return failure(
          'RJ',
          'This recovery key has already been used. Two-factor authentication is now off, so sign in with your password only.',
        );
      }

      await release();
      if (result.status === 'second-factor-required')
        return success({ username: result.username, security: true, isOauth: false });

      const token = await createSession(db, result, config.secretKey, request.cookies[sessionCookie]);
      if (!token && result.spentRecoveryKey !== undefined)
        return failure('RJ', 'The two-factor authentication code is incorrect.');
      const user = await readSession(db, token ?? undefined, config.secretKey);
      if (!token || !user) return failure('AT');

      if (challengeToken) {
        await consumePendingOAuth(db, challengeToken);
        reply.clearCookie(oauthChallengeCookie, cookieOptions);
      }
      setSessionCookies(reply, siteUrl, token);
      setLoginDeviceCookie(reply, siteUrl, config.secretKey, user, deviceCookie);
      return success(signedInBody(user, result.spentRecoveryKey));
    });

    routes.post('/v1/logout', async (request, reply) => {
      if (!validCsrf(request, siteUrl)) return reply.code(403).send(failure('RJ'));
      const token = request.cookies[sessionCookie];
      const user = await readSession(db, token, config.secretKey);
      if (!user) return failure('NL');
      await deleteSession(db, token);
      reply.clearCookie(sessionCookie, cookieOptions);
      return success();
    });

    routes.post('/logout', async (request, reply) => {
      if (!validCsrf(request, siteUrl)) return reply.code(403).send(failure('RJ'));
      await deleteSession(db, request.cookies[sessionCookie]);
      return reply.clearCookie(sessionCookie, cookieOptions).redirect('/', 302);
    });
  });
}
