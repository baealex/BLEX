import { systemMessage } from '../../platform/messages.js';
import { renderPage } from '../../platform/views.js';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { readPublicSiteBrand, type SiteBrand } from '../discovery/http/pages.js';
import { updateAccountIdentity } from './account-identity.js';
import {
  accountEmailPattern,
  accountUsernamePattern,
  describeInvalidPassword,
  normalizeAccountEmail,
  signupRegion,
} from './account-validation.js';
import { authCookieOptions, csrfCookie, sessionCookie, setSessionCookies } from '../../platform/cookies.js';
import { csrfPattern, formInput, validCsrf } from '../../platform/csrf.js';
import { hashPassword } from './password-hash.js';
import { decryptSecret } from './encrypted-secret.js';
import type { AuthConfig } from './http.js';
import { reserveLoginAttempt } from './login-attempts.js';
import { publicOAuthProviders, safeReturnPath } from './oauth.js';
import { createSession, createToken, loginBody, readSession } from './session.js';
import { hasAdministrator, insertAccount } from './setup.js';
import { createWelcomeNotification } from './welcome-notification.js';

interface SignupSettings {
  passwordSignupEnabled: boolean;
  captchaEnabled: boolean;
  siteKey: string;
  secretKey: string;
  welcome: string;
  welcomeUrl: string;
}

async function signupSettings(db: PrismaClient) {
  const settings = await db.loginSetting.findUnique({
    where: { id: 1 },
    select: {
      passwordSignupEnabled: true,
      hcaptchaEnabled: true,
      hcaptchaSiteKey: true,
      hcaptchaSecretKey: true,
      welcomeNotificationMessage: true,
      welcomeNotificationUrl: true,
    },
  });
  return settings
    ? {
        passwordSignupEnabled: settings.passwordSignupEnabled,
        captchaEnabled: settings.hcaptchaEnabled,
        siteKey: settings.hcaptchaSiteKey,
        secretKey: settings.hcaptchaSecretKey,
        welcome: settings.welcomeNotificationMessage,
        welcomeUrl: settings.welcomeNotificationUrl,
      }
    : undefined;
}

function activeCaptcha(settings: SignupSettings | undefined, cipherKey: string) {
  if (!settings?.captchaEnabled) return null;
  const secret = decryptSecret(settings.secretKey, cipherKey);
  return secret ? { secret, siteKey: settings.siteKey.trim() } : null;
}

export async function passwordSignupOptions(
  db: PrismaClient,
  cipherKey: string,
): Promise<{ passwordSignupEnabled: boolean; captchaSiteKey: string }> {
  const settings = await signupSettings(db);
  const passwordSignupEnabled = settings?.passwordSignupEnabled ?? true;
  return {
    passwordSignupEnabled,
    captchaSiteKey: passwordSignupEnabled ? (activeCaptcha(settings, cipherKey)?.siteKey ?? '') : '',
  };
}

function legacyError(code: string, errorMessage: string) {
  return { status: 'ERROR', errorCode: `error:${code}`, errorMessage };
}

class InvalidSignup extends Error {
  constructor(
    message: string,
    readonly code = 'VA',
  ) {
    super(message);
  }
}

const usedInvite = () => systemMessage('This invite code has already been used or has been disabled.');

async function findInvite(db: PrismaClient | Prisma.TransactionClient, code: string) {
  if (!code) return;
  const invite = await db.authorInvite.findUnique({
    where: { code },
    select: { id: true, isActive: true, claimedById: true },
  });
  if (!invite) throw new InvalidSignup(systemMessage('Invalid invite code.'), 'RJ');
  if (!invite.isActive || invite.claimedById !== null) throw new InvalidSignup(usedInvite(), 'RJ');
  return invite;
}

function regularField(input: Record<string, unknown>, name: string) {
  const value = input[name];
  return typeof value === 'string' ? value : '';
}

async function verifyChallenge(fetchProvider: typeof fetch, secret: string, challenge: string) {
  try {
    const response = await fetchProvider('https://hcaptcha.com/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret, response: challenge }),
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    });
    return response.ok && ((await response.json()) as { success?: unknown }).success === true;
  } catch {
    return false;
  }
}

async function createPasswordAccount(db: PrismaClient, request: FastifyRequest, config: AuthConfig) {
  const input = formInput(request);
  const username = regularField(input, 'username');
  const displayName = regularField(input, 'name').trim() ? regularField(input, 'name') : username;
  const email = regularField(input, 'email');
  const password = regularField(input, 'password');
  const inviteCode = regularField(input, 'inviteCode').trim();
  const settings = await signupSettings(db);
  const passwordSignupEnabled = settings?.passwordSignupEnabled ?? true;
  if (!passwordSignupEnabled) {
    if (!inviteCode) throw new InvalidSignup(systemMessage('Email signup is disabled.'), 'RJ');
    await findInvite(db, inviteCode);
  }
  if (!(await hasAdministrator(db)))
    throw new InvalidSignup(systemMessage('Create the first administrator account before continuing.'), 'RJ');
  if (await db.user.findUnique({ where: { username }, select: { id: true } }))
    throw new InvalidSignup(systemMessage('This username is already in use.'));
  if (!accountUsernamePattern.test(username))
    throw new InvalidSignup(systemMessage('Usernames must contain 4–15 lowercase English letters or numbers.'));
  if (email.length > 254 || !accountEmailPattern.test(email))
    throw new InvalidSignup(systemMessage('Enter a valid email address.'));
  if (displayName.length > 150)
    throw new InvalidSignup(systemMessage('Display names must be 150 characters or fewer.'));
  const passwordError = describeInvalidPassword(password, [username, displayName, email]);
  if (passwordError) throw new InvalidSignup(passwordError);
  if (passwordSignupEnabled) await findInvite(db, inviteCode);
  const attempt = await reserveLoginAttempt(db, `${config.secretKey}:signup`, request.ip, username);
  if (!attempt) throw new InvalidSignup(systemMessage('Too many signup attempts. Try again in a moment.'), 'RJ');
  const captcha = activeCaptcha(settings, config.cipherKey);
  if (captcha) {
    const challenge = regularField(input, 'h-captcha-response').trim();
    if (!challenge) throw new InvalidSignup(systemMessage('Security verification is required.'));
    if (!(await verifyChallenge(config.fetchProvider ?? fetch, captcha.secret, challenge))) {
      throw new InvalidSignup(systemMessage('Security verification failed.'), 'RJ');
    }
  }

  const passwordHash = await hashPassword(password);
  const { language, timeZone } = signupRegion(request, regularField(input, 'timeZone'));
  const userId = await db.$transaction(async (tx) => {
    await tx.user.updateMany({ where: { username }, data: { username } });
    if (await tx.user.findUnique({ where: { username }, select: { id: true } }))
      throw new InvalidSignup(systemMessage('This username is already in use.'));
    const invite = await findInvite(tx, inviteCode);
    const id = await insertAccount(tx, {
      username,
      displayName,
      email: normalizeAccountEmail(email),
      passwordHash,
      editor: Boolean(invite),
      language,
      timeZone,
    });
    if (invite) {
      const { count } = await tx.authorInvite.updateMany({
        where: { id: invite.id, isActive: true, claimedById: null },
        data: { claimedById: id, claimedAt: new Date(), isActive: false },
      });
      if (count !== 1) throw new InvalidSignup(usedInvite(), 'RJ');
    }
    await createWelcomeNotification(tx, id, displayName, settings?.welcome, settings?.welcomeUrl);
    return id;
  });
  return { userId, passwordHash };
}

function signupMarkup(
  csrf: string,
  next: string,
  invite: string,
  siteKey: string,
  social: Array<{ key: 'google' | 'github'; name: string }>,
  brand: SiteBrand,
  showPasswordForm: boolean,
  error = '',
) {
  const params = new URLSearchParams(next === '/' ? {} : { next }).toString();
  return renderPage('sign', {
    brand,
    siteKey: showPasswordForm ? siteKey : '',
    social,
    params,
    error,
    csrf,
    invite,
    showPasswordForm,
  });
}

function signupDestination(next: string, inviteCode: string): string {
  return next === '/' && inviteCode.trim() ? '/write' : next;
}

export function registerSignup(app: FastifyInstance, db: PrismaClient, siteUrl: URL, config: AuthConfig) {
  app.patch('/v1/sign', async (request, reply) => {
    const user = await readSession(db, request.cookies[sessionCookie], config.secretKey);
    if (!user) return legacyError('NL', '');
    if (!validCsrf(request, siteUrl)) return reply.code(403).send(legacyError('RJ', ''));
    const invalid = await updateAccountIdentity(db, user.id, formInput(request), 'signup');
    return invalid ? legacyError('RJ', invalid) : { status: 'DONE', body: {} };
  });
  app.get<{ Querystring: { username?: string } }>('/v1/sign', async (request) => {
    const username = request.query.username;
    const exists =
      typeof username === 'string' && (await db.user.findUnique({ where: { username }, select: { id: true } }));
    return { status: 'DONE', body: { isAvailable: !exists } };
  });

  app.get<{ Querystring: { next?: string; invite?: string } }>('/sign', async (request, reply) => {
    const next = safeReturnPath(request.query.next, siteUrl);
    if (!(await hasAdministrator(db))) return reply.redirect('/setup', 302);
    if (await readSession(db, request.cookies[sessionCookie], config.secretKey)) return reply.redirect(next, 302);
    const suppliedCsrf = request.cookies[csrfCookie];
    const csrf = suppliedCsrf && csrfPattern.test(suppliedCsrf) ? suppliedCsrf : createToken();
    const [settings, providers, brand] = await Promise.all([
      signupSettings(db),
      publicOAuthProviders(db, config.cipherKey),
      readPublicSiteBrand(db),
    ]);
    const invite = request.query.invite;
    return reply
      .setCookie(csrfCookie, csrf, authCookieOptions(siteUrl))
      .type('text/html; charset=utf-8')
      .send(
        signupMarkup(
          csrf,
          next,
          typeof invite === 'string' ? invite : '',
          activeCaptcha(settings, config.cipherKey)?.siteKey ?? '',
          providers.map(({ key, name }) => ({ key, name })),
          brand,
          settings?.passwordSignupEnabled !== false || (typeof invite === 'string' && invite.trim() !== ''),
        ),
      );
  });

  for (const route of ['/sign', '/v1/sign']) {
    app.post<{ Querystring: { next?: string } }>(route, async (request, reply) => {
      if (!validCsrf(request, siteUrl)) return reply.code(403).send(legacyError('RJ', ''));
      const next = safeReturnPath(request.query.next, siteUrl);
      try {
        const input = formInput(request);
        if (
          route === '/sign' &&
          Object.hasOwn(input, 'passwordCheck') &&
          regularField(input, 'passwordCheck') !== regularField(input, 'password')
        ) {
          throw new InvalidSignup(systemMessage('The two passwords do not match.'));
        }
        const account = await createPasswordAccount(db, request, config);
        const token = await createSession(db, account, config.secretKey, request.cookies[sessionCookie]);
        const user = await readSession(db, token ?? undefined, config.secretKey);
        if (!token || !user) return reply.code(500).send(legacyError('AT', ''));
        setSessionCookies(reply, siteUrl, token);
        const redirectTo = signupDestination(next, regularField(input, 'inviteCode'));
        if (route === '/sign') return reply.redirect(redirectTo, 302);
        return { status: 'DONE', body: loginBody(user, true), redirectTo };
      } catch (error) {
        if (!(error instanceof InvalidSignup)) throw error;
        if (route === '/v1/sign') return legacyError(error.code, error.message);
        const [settings, providers, brand] = await Promise.all([
          signupSettings(db),
          publicOAuthProviders(db, config.cipherKey),
          readPublicSiteBrand(db),
        ]);
        const invite = regularField(formInput(request), 'inviteCode');
        return reply.type('text/html; charset=utf-8').send(
          signupMarkup(
            request.cookies[csrfCookie] ?? '',
            next,
            invite,
            activeCaptcha(settings, config.cipherKey)?.siteKey ?? '',
            providers.map(({ key, name }) => ({ key, name })),
            brand,
            settings?.passwordSignupEnabled !== false || Boolean(invite.trim()),
            error.message,
          ),
        );
      }
    });
  }
}
