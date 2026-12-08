import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { FastifyRequest } from 'fastify';
import { buildApp } from '../src/app.js';
import { signupRegion } from '../src/features/auth/account-validation.js';
import { encryptSecret } from '../src/features/auth/encrypted-secret.js';
import { deliverTelegramNotification } from '../src/features/notifications/delivery.js';
import { defaultUiLocale, resolveUiLocale, uiLanguageChoices } from '../src/platform/locale.js';
import {
  createMigratedDatabase,
  insertRow,
  seedEditor,
  signIn,
  testCipherKey,
  testSecretKey,
  testSiteUrl,
} from './fixtures/migrated-database.js';

function configureLanguages(t: TestContext) {
  const original = process.env.BLEX_DEFAULT_LANGUAGE;
  t.after(() => {
    if (original === undefined) delete process.env.BLEX_DEFAULT_LANGUAGE;
    else process.env.BLEX_DEFAULT_LANGUAGE = original;
  });
  process.env.BLEX_DEFAULT_LANGUAGE = 'en';
}

test('offers every built-in language and falls back to Korean without a site recommendation', (t) => {
  configureLanguages(t);
  delete process.env.BLEX_DEFAULT_LANGUAGE;

  assert.deepEqual(
    uiLanguageChoices().map(({ code }) => code),
    ['ko', 'en'],
  );
  assert.equal(resolveUiLocale(null), 'ko');
  assert.equal(resolveUiLocale('en'), 'en');
});

test('prioritizes account, weighted browser preferences, and the site recommendation', (t) => {
  configureLanguages(t);
  assert.equal(resolveUiLocale('ko', 'en-US'), 'ko');
  assert.equal(resolveUiLocale(' EN_us ', 'ko-KR'), 'en');
  for (const language of [null, undefined, '', 'fr']) {
    assert.equal(resolveUiLocale(language, 'fr, en-US;q=0.5, ko-KR;q=0.8'), 'ko');
  }
  assert.equal(resolveUiLocale(null, 'ko;q=0, en;q=0.5'), 'en');
  assert.equal(resolveUiLocale(null, 'ko;q=invalid, fr, *;q=0.8'), 'en');
  assert.equal(resolveUiLocale(null, 'ko;q=1.9, fr'), 'en');
  assert.equal(resolveUiLocale(null, 'ko;q=0.5, en;q=0.5'), 'ko');

  process.env.BLEX_DEFAULT_LANGUAGE = 'fr';
  assert.equal(defaultUiLocale(), 'ko');
  assert.equal(resolveUiLocale('en'), 'en');
  delete process.env.BLEX_DEFAULT_LANGUAGE;
  assert.equal(defaultUiLocale(), 'ko');
});

test('new accounts follow the browser unless a legacy cookie has an explicit language', (t) => {
  configureLanguages(t);
  const request = { cookies: {}, headers: { 'accept-language': 'ko-KR' } } as FastifyRequest;
  assert.deepEqual(signupRegion(request, 'Asia/Seoul'), { language: '', timeZone: 'Asia/Seoul' });
  request.cookies.django_language = 'ko-KR';
  assert.equal(signupRegion(request, '').language, 'ko');
  request.cookies.django_language = 'en-US';
  assert.equal(signupRegion(request, '').language, 'en');
  request.cookies.django_language = 'fr';
  assert.equal(signupRegion(request, '').language, '');
});

test('uses browser preferences for requests and the site recommendation for background delivery', async (t) => {
  configureLanguages(t);
  const fixture = await createMigratedDatabase();
  const db = new PrismaClient({ datasourceUrl: `file:${fixture.path}?connection_limit=1` });
  seedEditor(fixture.db, 1, 'writer');
  insertRow(fixture.db, 'IntegrationSetting', {
    id: 1,
    telegramEnabled: 1,
    telegramBotUsername: 'locale_bot',
    telegramBotToken: encryptSecret('123:locale-test', testCipherKey),
  });
  insertRow(fixture.db, 'TelegramConnection', {
    userId: 1,
    telegramId: encryptSecret('456', testCipherKey),
  });
  insertRow(fixture.db, 'Notification', {
    id: 1,
    userId: 1,
    key: 'locale-test',
    url: '/@author/original',
    messageKey: 'post.published',
    messageParams: JSON.stringify({ actor: 'author', post_title: 'Original 사용자 글' }),
  });
  const token = 'blex_pat_localetest000_locale-test';
  insertRow(fixture.db, 'DeveloperToken', {
    id: 1,
    userId: 1,
    tokenPrefix: 'localetest000',
    tokenHash: createHash('sha256').update(token).digest('hex'),
    scopes: JSON.stringify(['posts:read']),
  });
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    {
      secretKey: testSecretKey,
      cipherKey: testCipherKey,
    },
    fixture.mediaRoot,
  );
  t.after(async () => {
    await app.close();
    await db.$disconnect();
    await fixture.cleanup();
  });
  const headers = signIn(fixture.db, 1);

  for (const scenario of [
    { user: 'ko', site: 'en', browser: 'en-US', expected: 'ko', delivery: 'ko' },
    { user: 'EN_us', site: 'ko', browser: 'ko-KR', expected: 'en', delivery: 'en' },
    { user: null, site: 'en', browser: 'ko-KR', expected: 'ko', delivery: 'en' },
    { user: '', site: 'ko', browser: 'ja,en-US;q=0.8', expected: 'en', delivery: 'ko' },
    { user: undefined, site: 'en', browser: 'fr', expected: 'en', delivery: 'en' },
  ]) {
    await t.test(`user=${scenario.user}, browser=${scenario.browser}, site=${scenario.site}`, async () => {
      process.env.BLEX_DEFAULT_LANGUAGE = scenario.site;
      if (scenario.user === undefined) await db.userPreference.deleteMany({ where: { userId: 1 } });
      else
        await db.userPreference.upsert({
          where: { userId: 1 },
          create: { userId: 1, language: scenario.user },
          update: { language: scenario.user },
        });
      const browser = scenario.browser;
      const requestHeaders = { ...headers, 'accept-language': browser };
      const screen = await app.inject({ url: '/settings/account', headers: requestHeaders });
      assert.equal(screen.statusCode, 200, screen.body);
      assert.equal(screen.headers['content-language'], scenario.expected);
      assert.match(screen.body, new RegExp(`<html lang="${scenario.expected}"`));
      assert.match(String(screen.headers.vary), /Accept-Language/i);

      const missingSeries = await app.inject({ url: '/v1/series/999', headers: requestHeaders });
      assert.equal(
        missingSeries.json().errorMessage,
        scenario.expected === 'en' ? 'Series not found.' : '시리즈를 찾을 수 없습니다.',
      );
      const account = await app.inject({ url: '/v1/setting/account', headers: requestHeaders });
      if (scenario.user === 'EN_us') assert.equal(account.json().body.regionalPreferences.language, 'en');
      assert.equal(account.json().body.regionalPreferences.defaultLanguage, scenario.site);

      const inbox = await app.inject({ url: '/v1/setting/notify', headers: requestHeaders });
      const expectedText =
        scenario.expected === 'en'
          ? '@author published a new post: "Original 사용자 글".'
          : '@author님이 새 글을 발행했습니다: "Original 사용자 글"';
      assert.equal(inbox.json().body.notify[0].content, expectedText);
      await db.notificationDelivery.create({ data: { notificationId: 1, availableAt: new Date(0) } });
      let sentText = '';
      await deliverTelegramNotification(
        db,
        testSiteUrl,
        testCipherKey,
        async (_url, init) => {
          sentText = JSON.parse(String(init?.body)).text;
          return Response.json({ ok: true });
        },
        new AbortController().signal,
      );
      const postLink = new URL('/@author/original', testSiteUrl).href;
      const deliveryText =
        scenario.delivery === 'en'
          ? `author published a new post.\n"Original 사용자 글"\n\nView post: ${postLink}`
          : `author님이 새 글을 발행했습니다.\n「Original 사용자 글」\n\n글 보기: ${postLink}`;
      assert.equal(sentText, deliveryText);

      const missingPost = await app.inject({
        url: '/api/developer/v1/posts/999',
        headers: { authorization: `Bearer ${token}`, 'accept-language': browser },
      });
      assert.equal(missingPost.statusCode, 404, missingPost.body);
      assert.equal(
        missingPost.json().error.message,
        scenario.expected === 'en' ? 'Post not found.' : '포스트를 찾을 수 없습니다.',
      );
    });
  }

  process.env.BLEX_DEFAULT_LANGUAGE = 'en';
  const anonymous = await app.inject({ url: '/search', headers: { 'accept-language': 'ko-KR' } });
  assert.equal(anonymous.headers['content-language'], 'ko');
  assert.match(anonymous.body, /<html lang="ko"/);
  assert.match(String(anonymous.headers.vary), /Cookie.*Accept-Language/i);
});
