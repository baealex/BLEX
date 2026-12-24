import { chromium, expect } from '@playwright/test';
import { checkHangulTagInput, editorPublishingChecks } from './editor-publishing-smoke.mjs';
import { checkEditorBodyImageReuse, checkEditorCoverReuse } from './editor-cover-smoke.mjs';
import { readFile, writeFile } from 'node:fs/promises';

const origin = process.env.BLEX_SMOKE_URL ?? 'http://127.0.0.1:8040';
const setupToken = process.env.BLEX_SETUP_TOKEN;
const account = {
    username: 'smokeadmin',
    displayName: 'Smoke Admin',
    email: 'smoke@example.com',
    password: 'blex-Smoke-Test-2847!'
};
const footnotePostTitle = 'Saved footnote navigation 각주';

if (!setupToken) {
    console.error('Set BLEX_SETUP_TOKEN to the token of a new BLEX instance.');
    process.exit(1);
}

const failures = [];
const browser = await chromium.launch();
const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1280, height: 900 } });

page.on('pageerror', (error) => failures.push(`Page error: ${error.message}`));
page.on('dialog', (dialog) => {
    if (dialog.type() === 'beforeunload') return dialog.accept();
    failures.push(`Unexpected ${dialog.type()}: ${dialog.message()}`);
    return dialog.dismiss();
});
page.on('response', (response) => {
    const type = response.request().resourceType();
    if (response.url().startsWith(origin) && response.status() >= 400 && ['script', 'stylesheet'].includes(type)) {
        failures.push(`${response.status()} ${new URL(response.url()).pathname}`);
    }
});

const open = (path) => page.goto(`${origin}${path}`, { waitUntil: 'networkidle' });

const unrouteWhenIdle = async (pattern) => {
    try {
        await page.waitForLoadState('networkidle');
    } finally {
        await page.unroute(pattern);
    }
};

const createFirstAdmin = async () => {
    const setupModule = '**/assets/ui/assets/setup-page-*.js';
    const { promise: filled, resolve: release } = Promise.withResolvers();
    let continued;
    await page.route(setupModule, (route) => {
        continued = filled.then(() => route.continue());
        return continued;
    });
    try {
        await page.goto(`${origin}/setup?token=${encodeURIComponent(setupToken)}`, { waitUntil: 'commit' });
        await page.locator('input[name=username]').fill(account.username);
        await page.locator('input[name=displayName]').fill(account.displayName);
        await page.locator('input[name=email]').fill(account.email);
        await page.locator('input[name=password]').fill(account.password);
        await page.locator('input[name=passwordCheck]').fill(account.password);
    } finally {
        release();
        await continued;
    }
    await unrouteWhenIdle(setupModule);
    await expect(page.locator('input[name=username]')).toHaveValue(account.username);
    await expect(page.locator('input[name=passwordCheck]')).toHaveValue(account.password);
    await page.getByRole('button', { name: '관리자 만들기' }).click();
    await page.waitForURL((url) => url.pathname !== '/setup');
};

const logOutFromAccountMenu = async () => {
    const app = '**/assets/blex/app.js';
    const cacheKey = `rq-cache-v4-@${account.username}-ko-UTC`;
    const { promise: released, resolve: release } = Promise.withResolvers();
    let held;
    await page.route(app, (route) => {
        if (held) return route.continue();
        held = released.then(() => route.continue()).catch(() => undefined);
        return held;
    });
    try {
        await page.goto(`${origin}/`, { waitUntil: 'commit' });
        await expect(page.locator('html')).toHaveAttribute('data-theme-preference', /.+/);
        await page.evaluate(
            ({ cacheKey, username }) => {
                sessionStorage.setItem(cacheKey, '{"timestamp":0}');
                localStorage.setItem(`blex:post-edit-recovery:v1:${username}:left-behind`, '{}');
                window.__smokeSameDocument = true;
            },
            { cacheKey, username: account.username }
        );
        const menu = page.locator('[data-site-header] [data-account-menu]');
        await menu.locator('summary').click();
        await expect(menu.getByRole('link', { name: '설정' })).toBeVisible();
        await menu.getByRole('button', { name: '로그아웃' }).click();
        release();
        await page.waitForFunction(() => !('__smokeSameDocument' in window));
        await expect(page).toHaveURL(`${origin}/`);
        await expect(menu).toHaveCount(0);
        expect(await page.evaluate((key) => sessionStorage.getItem(key), cacheKey)).toBeNull();
        expect(await signedInDrafts()).toEqual([]);
    } finally {
        release();
        await held;
        await page.unroute(app);
    }
};

const logIn = async () => {
    await open('/login');
    await page.locator('#blex-login-username').fill(account.username);
    const password = page.locator('input[type=password]').first();
    await password.fill(account.password);
    await password.press('Enter');
    await page.waitForURL((url) => url.pathname !== '/login');
};

const expectSearchLocale = async (searchPage, { language, titlePrefix, heading, resultCount, match }) => {
    const query = 'footnote 각주';
    await searchPage.goto(`${origin}/search?${new URLSearchParams({ q: query })}`);
    await expect(searchPage.locator('html')).toHaveAttribute('lang', language);
    await expect(searchPage).toHaveTitle(new RegExp(`^${titlePrefix}: ${query} - `));
    const screen = searchPage.locator('[data-screen="SearchPage"]');
    await expect(screen.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
    await expect(screen.getByText(resultCount, { exact: true })).toBeVisible();
    const result = screen
        .getByRole('article')
        .filter({ has: searchPage.getByRole('heading', { name: footnotePostTitle, exact: true }) });
    await expect(result.getByText(match, { exact: true })).toBeVisible();
};

const chooseAccountLanguage = async () => {
    const englishPage = await browser.newPage({ locale: 'en-US', storageState: await page.context().storageState() });
    try {
        const root = englishPage.locator('html');
        await expectSearchLocale(englishPage, {
            language: 'en',
            titlePrefix: 'Search',
            heading: 'Search posts',
            resultCount: '1 post',
            match: 'Title'
        });
        await englishPage.goto(`${origin}/settings/account`);
        await expect(root).toHaveAttribute('lang', 'en');

        const englishPicker = englishPage.getByRole('combobox', { name: 'Language', exact: true });
        await englishPicker.press('Enter');
        await englishPage.getByRole('option', { name: '한국어 (site recommendation)', exact: true }).click();
        await englishPage
            .locator('form')
            .filter({ has: englishPicker })
            .getByRole('button', { name: 'Save', exact: true })
            .click();
        await expect(root).toHaveAttribute('lang', 'ko');

        await expectSearchLocale(englishPage, {
            language: 'ko',
            titlePrefix: '검색',
            heading: '포스트 검색',
            resultCount: '1개의 포스트',
            match: '제목'
        });
        await englishPage.goto(`${origin}/settings/account`);
        const koreanPicker = englishPage.getByRole('combobox', { name: '언어', exact: true });
        await koreanPicker.click();
        await englishPage.getByRole('option', { name: '브라우저 언어 사용', exact: true }).click();
        await englishPage
            .locator('form')
            .filter({ has: koreanPicker })
            .getByRole('button', { name: '저장', exact: true })
            .click();
        await expect(root).toHaveAttribute('lang', 'en');
    } finally {
        await englishPage.close();
    }
    await open('/settings/account');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
};

const recoverFromFailedCatalog = async () => {
    const catalog = /\/messages[-.][^/]*\.js/;
    let documents = 0;
    const countDocument = (request) => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents += 1;
    };
    page.on('request', countDocument);
    await page.route(catalog, async (route) => {
        if (documents !== 1) return route.continue();
        const response = await route.fetch();
        if (/\bas messages\}/.test(await response.text())) return route.abort();
        return route.fulfill({ response });
    });
    try {
        await page.goto(`${origin}/tags`, { waitUntil: 'commit' });
        await expect.poll(() => documents).toBe(2);
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => {
            window.__smokeSameDocument = true;
        });
        await page.locator('a[href="/"]').first().click();
        await page.waitForURL(`${origin}/`);
        expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
    } finally {
        page.off('request', countDocument);
        await page.unroute(catalog);
    }
};

const openMobileMenu = async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open('/');
    await page.locator('[data-site-menu-open]').click();
    const menu = page.locator('#blex-mobile-menu');
    await expect(menu).toHaveJSProperty('open', true);
    await expect(menu.getByRole('link', { name: '설정' })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 900 });
};

const useSiteControlsBeforeHydration = async () => {
    const holding = async (pattern, path, check) => {
        const { promise: released, resolve: release } = Promise.withResolvers();
        let continued;
        await page.route(pattern, (route) => {
            continued = released.then(() => route.continue());
            return continued;
        });
        try {
            await page.goto(`${origin}${path}`, { waitUntil: 'commit' });
            await expect(page.locator('html')).toHaveAttribute('data-theme-preference', /.+/);
            await check();
        } finally {
            release();
            await continued;
        }
        await unrouteWhenIdle(pattern);
    };
    await holding('**/assets/blex/app.js', '/', async () => {
        const menu = page.locator('[data-site-header] [data-account-menu]');
        await menu.locator('summary').click();
        await expect(menu).toHaveJSProperty('open', true);
        await page.keyboard.press('Escape');
        await expect(menu).toHaveJSProperty('open', false);
        const root = page.locator('html');
        const theme = await root.getAttribute('data-theme');
        const toggle = page.locator('[data-site-theme-toggle]:visible');
        await toggle.click();
        await expect(root).not.toHaveAttribute('data-theme', theme);
        await toggle.click();
        await expect(root).toHaveAttribute('data-theme', theme);
    });
    const search = page.locator('[data-site-header] [data-site-search] input');
    await holding('**/assets/blex/app.js', '/', async () => {
        await page.keyboard.press('ControlOrMeta+k');
        await expect(search).toBeFocused();
        await search.fill('before hydration');
        await search.press('Escape');
        await expect(search).toHaveValue('before hydration');
    });
    await expect(page.locator('[data-site-theme-toggle]').first()).toHaveAttribute('title', /.+/);
    await expect(page.locator('[data-site-search-panel]')).toBeHidden();
    await expect(search).toBeFocused();
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await search.fill('after hydration');
    await expect(page.locator('[data-site-search-panel]')).toBeVisible();
    await search.press('Escape');
    await expect(page.locator('[data-site-search-panel]')).toBeHidden();
    await expect(search).toHaveValue('after hydration');
    await page.context().clearCookies({ name: 'blex_theme' });
    await holding('**/assets/ui/assets/discovery-page-*.js', '/tags', async () => {
        await expect(page.locator('[data-site-theme-toggle]').first()).toHaveAttribute('title', /.+/);
        const sort = page.locator('main [data-account-menu]');
        await sort.locator('summary').click();
        await expect(sort).toHaveJSProperty('open', true);
        await page.keyboard.press('Escape');
        await expect(sort).toHaveJSProperty('open', false);
    });
};

const keepSavedFootnotes = async () => {
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const created = await (
        await page.request.post(`${origin}/v1/posts`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: {
                title: footnotePostTitle,
                url: 'saved-footnote-navigation',
                contentHtml: [
                    '<p>A paragraph before the reference.</p>',
                    '<p>Read the footnote.<sup id="fnref:1"><a class="footnote-ref" href="#fn:1">1</a></sup></p>',
                    '<p>A paragraph after the reference.</p>',
                    '<div class="footnote"><hr><ol><li id="fn:1">',
                    '<p>An explanation and a link back. <a class="footnote-backref" href="#fnref:1">↩</a></p>',
                    '</li></ol></div>'
                ].join('')
            }
        })
    ).json();
    expect(created.status).toBe('DONE');
    const path = `/@${account.username}/${created.body.url}`;
    const url = `${origin}${path}`;
    await open(`${path}/edit`);
    const firstParagraph = page.locator('.ProseMirror > p').first();
    await expect(firstParagraph).toContainText('A paragraph before the reference.');
    await expect(page.getByRole('button', { name: '각주 추가', exact: true })).toHaveCount(0);
    await firstParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' Edited.');
    await page.locator('[data-tour=post-publish]').click();
    await expect(page).toHaveURL(url);
    await expect(page.locator('.blog-post-content')).toContainText('Edited.');
    for (const viewport of [
        { width: 1280, height: 900 },
        { width: 390, height: 844 }
    ]) {
        const reader = await browser.newPage({ viewport });
        const expectTargetBelowHeader = async (id) => {
            await expect(reader).toHaveURL(`${url}#${id}`);
            await expect
                .poll(() =>
                    reader.evaluate((targetId) => {
                        const target = document.getElementById(targetId);
                        const header = document.querySelector('[data-site-header]');
                        if (!target || !header) return false;
                        const gap = target.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
                        return gap >= 16 && gap <= 80;
                    }, id)
                )
                .toBe(true);
        };
        try {
            await reader.goto(`${url}#fnref:1`, { waitUntil: 'networkidle' });
            await expectTargetBelowHeader('fnref:1');
            await reader.locator('.footnote-ref').click();
            await expectTargetBelowHeader('fn:1');
            await reader.locator('.footnote-backref').click();
            await expectTargetBelowHeader('fnref:1');
        } finally {
            await reader.close();
        }
    }
};

const keepPostMarkupWhenItsCodeFails = async () => {
    await open('/');
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const created = await (
        await page.request.post(`${origin}/v1/posts`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: {
                title: 'Post page fallback',
                url: `post-page-fallback-${Date.now()}`,
                contentHtml: '<p>This post stays usable when its page code fails.</p>'
            }
        })
    ).json();
    expect(created.status).toBe('DONE');
    const postPath = `/@${account.username}/${created.body.url}`;
    const chunk = '**/assets/ui/assets/post-page-*.js';
    const { promise: released, resolve: release } = Promise.withResolvers();
    let failed;
    await page.route(chunk, (route) => {
        failed = released.then(() => route.abort());
        return failed;
    });
    const visitor = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1280, height: 900 } });
    try {
        const loadFailed = page.waitForEvent('console', (message) =>
            message.text().includes('The page could not be loaded.')
        );
        await page.goto(`${origin}${postPath}`, { waitUntil: 'commit' });
        await expect(page.locator('[data-site-theme-toggle]').first()).toHaveAttribute('title', /.+/);
        const comment = page.locator('textarea[name=commentMd]');
        const text = 'Typed before the page code failed';
        await comment.fill(text);
        const share = page.locator('.post-action-dock [data-account-menu]');
        await share.locator('summary').click();
        await expect(share).toHaveJSProperty('open', true);
        release();
        await loadFailed;
        await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        await expect(comment).toHaveValue(text);
        await expect(share).toHaveJSProperty('open', true);
        await page.keyboard.press('Escape');
        await expect(share).toHaveJSProperty('open', false);
        await page.getByRole('button', { name: '댓글 작성', exact: true }).click();
        await expect(page.locator('#post-comments')).toContainText(text);

        await page.unroute(chunk);
        await open(postPath);
        const mainComment = page.locator('textarea[name=commentMd]');
        const draft = Array.from({ length: 12 }, (_, index) => `A long comment draft line ${index + 1}`).join('\n');
        await mainComment.fill(draft);
        await page.locator(`a[href="/@${account.username}"]:visible`).first().click();
        await expect(page).toHaveURL(`${origin}/@${account.username}`);
        await open(postPath);
        await expect(mainComment).toHaveValue(draft);
        expect(await mainComment.evaluate((field) => Number.parseFloat(field.style.height))).toBeGreaterThan(100);
        await page.getByRole('button', { name: '댓글 작성', exact: true }).click();
        await expect(mainComment).toHaveValue('');

        await visitor.route(chunk, (route) => route.abort());
        await visitor.goto(`${origin}${postPath}`, { waitUntil: 'networkidle' });
        await visitor.locator('.post-action-dock [data-blex-login-prompt="like"]').click();
        const likePrompt = visitor.locator('#blex-login-prompt');
        await expect(likePrompt.getByText('로그인하면 바로 좋아요가 남아요.', { exact: true })).toBeVisible();
        await likePrompt.getByRole('button', { name: '회원가입', exact: true }).click();
        await expect(likePrompt.getByText('가입하면 바로 좋아요가 남아요.', { exact: true })).toBeVisible();
        await expect(visitor).toHaveURL(`${origin}${postPath}`);

        await visitor.unroute(chunk);
        await visitor.goto(`${origin}/@${account.username}`, { waitUntil: 'networkidle' });
        await visitor.locator('[data-blex-login-prompt="subscribe"]').click();
        const subscribePrompt = visitor.locator('#blex-login-prompt');
        await expect(subscribePrompt.getByText('로그인하면 바로 구독돼요.', { exact: true })).toBeVisible();
        await subscribePrompt.getByRole('button', { name: '회원가입', exact: true }).click();
        await expect(subscribePrompt.getByText('가입하면 바로 구독돼요.', { exact: true })).toBeVisible();
        await visitor.keyboard.press('Escape');
        await visitor.goto(`${origin}${postPath}`, { waitUntil: 'networkidle' });
        const thread = visitor.locator('#post-comments [data-comment-id]').filter({ hasText: text });
        const commentId = await thread.getAttribute('data-comment-id');
        expect(commentId).toMatch(/^\d+$/);
        await thread.getByRole('link', { name: '답글 작성', exact: true }).click();
        const dialog = visitor.getByRole('dialog');
        await dialog.locator('#blex-login-username').fill(account.email);
        const password = dialog.locator('#blex-login-password');
        await password.fill(account.password);
        await password.press('Enter');
        await expect(visitor).toHaveURL(`${origin}${postPath}?reply_to=${commentId}#post-comments`);
        const reply = thread.getByPlaceholder('답글을 작성하세요...');
        await expect(reply).toBeFocused();
        const replyText = 'This reply was written after signing in.';
        await reply.fill(replyText);
        await thread.locator('form').getByRole('button', { name: '답글 작성', exact: true }).click();
        await expect(thread.getByText(replyText, { exact: false })).toBeVisible();
    } finally {
        release();
        await failed;
        await page.unroute(chunk);
        await visitor.close();
    }
};

const keepRoutingPastAuthoredIds = async () => {
    await open('/');
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const created = await (
        await page.request.post(`${origin}/v1/posts`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: {
                title: 'Authored element ids',
                url: `authored-element-ids-${Date.now()}`,
                contentHtml: '<div id="blexHistory"><p>An element the browser also names on window.</p></div>'
            }
        })
    ).json();
    expect(created.status).toBe('DONE');
    await open(`/@${account.username}/${created.body.url}`);
    expect(await page.evaluate(() => window.blexHistory instanceof HTMLElement)).toBe(true);
    await keepsApplicationWorking();
};

const toasterChunk = '**/assets/ui/assets/toaster-*.js';

const waitForToasterLoadFailure = () =>
    page.waitForEvent('requestfailed', (request) => /\/toaster-[^/]*\.js$/.test(new URL(request.url()).pathname));

const keepDocumentWhenToastBreaks = async (field, value, showToast, waitForFailure) => {
    await page.evaluate(() => {
        window.__smokeSameDocument = true;
        sessionStorage.removeItem('blex:catalog-reload');
    });
    await field.fill(value);
    await Promise.all([waitForFailure(), showToast()]);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.locator('[data-sonner-toaster]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
    await expect(field).toHaveValue(value);
    await expect(page.locator('[data-site-header]')).toBeVisible();
};

const saveProfileBio = async () => {
    await open('/settings/profile');
    await expect(page.locator('[data-screen="SettingsApp"]')).toHaveAttribute('data-screen-status', 'mounted');
    return {
        bio: page.locator('[data-screen="SettingsApp"] textarea').first(),
        save: () => page.getByRole('button', { name: '기본 정보 저장', exact: true }).click()
    };
};

const keepUnsavedWorkWhenToastCodeFails = async () => {
    const drafts = '**/v1/drafts';
    const posts = '**/v1/posts';
    await page.route(drafts, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await page.route(posts, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await page.route(toasterChunk, (route) => route.abort());
    try {
        const profile = await saveProfileBio();
        await keepDocumentWhenToastBreaks(
            profile.bio,
            'Typed before a toast failed',
            profile.save,
            waitForToasterLoadFailure
        );

        await open('/write');
        const title = page.getByPlaceholder('제목을 입력하세요');
        await page.locator('.ProseMirror').click();
        await page.keyboard.insertText('Body typed before a toast failed');
        await keepDocumentWhenToastBreaks(
            title,
            'Kept when a toast fails',
            async () => {
                await page.locator('[data-tour=post-publish]').click();
                await page.getByRole('button', { name: '확인 후 발행', exact: true }).click();
            },
            waitForToasterLoadFailure
        );
        await expect(page.getByRole('region', { name: '저장 오류 안내', exact: true })).toContainText(
            '서버에 연결하지 못했습니다.'
        );
        await page.evaluate(() => document.dispatchEvent(new Event('blex:catalog-failed')));
        await expect(page.locator('.ProseMirror')).toContainText('Body typed before a toast failed');
        expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
    } finally {
        await page.unroute(toasterChunk);
        await page.unroute(drafts);
        await page.unroute(posts);
    }
};

const isolateToasterRenderError = async () => {
    const failureMessage = 'smoke-toaster-render-error';
    await page.route(toasterChunk, (route) =>
        route.fulfill({
            contentType: 'text/javascript',
            body: `export default function BrokenToaster() { throw new Error(${JSON.stringify(failureMessage)}); }`
        })
    );
    try {
        const profile = await saveProfileBio();
        await keepDocumentWhenToastBreaks(profile.bio, 'Typed before the toaster broke', profile.save, () =>
            page.waitForEvent(
                'console',
                (message) => message.type() === 'error' && message.text().includes(failureMessage)
            )
        );
        await expect(page.locator('[data-screen="SettingsApp"]')).toHaveAttribute('data-screen-status', 'mounted');
        await page.locator('[data-site-header] a[href="/"]:visible').first().click();
        await expect(page).toHaveURL(`${origin}/`);
        expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
    } finally {
        await page.unroute(toasterChunk);
    }
};

const openEditor = async () => {
    await open('/write');
    await expect(page.getByPlaceholder('제목을 입력하세요')).toBeVisible();
    const drawerSeriesRequest = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v1/setting/series' && response.request().method() === 'GET'
    );
    await page.getByRole('button', { name: '게시 설정', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '게시 설정' });
    await drawerSeriesRequest;
    await expect(settings.getByRole('link', { name: '새 시리즈 만들기', exact: true })).toHaveAttribute(
        'target',
        '_blank'
    );
    const focusSeriesRequest = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v1/setting/series' && response.request().method() === 'GET'
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await focusSeriesRequest;
    await settings.getByRole('button', { name: '닫기', exact: true }).click();
    await page.locator('.ProseMirror').click();
    await page.keyboard.type('/');
    const search = page.getByPlaceholder('명령어 검색...');
    await expect(search).toBeFocused();
    await search.press('Tab');
    const command = page.getByRole('dialog').getByRole('button').first();
    await expect(command).toBeFocused();
    await command.press('Enter');
    await expect(search).toHaveCount(0);
};

const detectsStaleDraftAcrossTabs = async () => {
    const firstText = '첫 번째 탭에서 저장된 문단입니다.';
    const secondText = '두 번째 탭에서 덮어쓰려 한 문장입니다.';
    await open('/write');
    const title = `Two tab draft ${Date.now()}`;
    const editor = page.locator('.ProseMirror');
    const created = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v1/drafts' && response.request().method() === 'POST',
        { timeout: 15000 }
    );
    await page.getByPlaceholder('제목을 입력하세요').fill(title);
    await editor.click();
    await page.keyboard.insertText('두 탭에서 함께 열 초기 문단입니다.');
    const createdBody = await (await created).json();
    expect(createdBody.status).toBe('DONE');
    const draftUrl = createdBody.body.url;
    expect(draftUrl).toBeTruthy();

    const otherTab = await browser.newPage({ locale: 'ko-KR', storageState: await page.context().storageState() });
    const draftPath = `/v1/drafts/${encodeURIComponent(draftUrl)}`;
    try {
        await otherTab.goto(`${origin}/write?draft=${encodeURIComponent(draftUrl)}`, { waitUntil: 'networkidle' });
        const otherEditor = otherTab.locator('.ProseMirror');
        await expect(otherEditor).toContainText('두 탭에서 함께 열 초기 문단입니다.');

        await editor.press('ControlOrMeta+End');
        await page.keyboard.press('Enter');
        await page.keyboard.insertText(firstText);
        const firstSave = page.waitForResponse(
            (response) =>
                new URL(response.url()).pathname === draftPath &&
                response.request().method() === 'PUT' &&
                response.request().postData()?.includes(firstText),
            { timeout: 15000 }
        );
        expect((await (await firstSave).json()).status).toBe('DONE');

        await otherEditor.press('ControlOrMeta+End');
        await otherTab.keyboard.press('Enter');
        await otherTab.keyboard.insertText(secondText);
        const secondSave = otherTab.waitForResponse(
            (response) =>
                new URL(response.url()).pathname === draftPath &&
                response.request().method() === 'PUT' &&
                response.request().postData()?.includes(secondText),
            { timeout: 15000 }
        );
        const rejected = await (await secondSave).json();
        expect(rejected.status).toBe('ERROR');
        expect(rejected.errorCode).toBe('error:CF');

        const dialog = otherTab.getByRole('dialog', { name: '이 글이 다른 곳에서 수정됐어요' });
        await expect(dialog).toBeVisible();
        await expect(dialog).toBeFocused();
        await expect(dialog.getByRole('button', { name: '이 화면 내용으로 저장' })).not.toBeFocused();
        await expect(dialog.locator('section').nth(0)).toContainText(firstText);
        await expect(dialog.locator('section').nth(1)).toContainText(secondText);
        const saved = await (await otherTab.request.get(`${origin}${draftPath}`)).json();
        expect(saved.status).toBe('DONE');
        expect(saved.body.contentHtml).toContain(firstText);
        expect(saved.body.contentHtml).not.toContain(secondText);
    } finally {
        await otherTab.close();
    }
};

const keepsDraftAfterFailedFirstLoad = async () => {
    const title = `Safe draft load ${Date.now()}`;
    const content = '<p>Saved paragraphs stay in the draft.</p>';
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const headers = { origin, 'x-csrftoken': csrf };
    const created = await (
        await page.request.post(`${origin}/v1/drafts`, {
            headers,
            data: { title, content, tags: 'safe-draft' }
        })
    ).json();
    expect(created.status).toBe('DONE');
    const draftUrl = created.body.url;
    const draftPath = `/v1/drafts/${encodeURIComponent(draftUrl)}`;
    const original = await (await page.request.get(`${origin}${draftPath}`)).json();
    expect(original.status).toBe('DONE');

    let failedFirstGet = false;
    const draftUrlMatch = (url) => url.pathname === draftPath;
    await page.route(draftUrlMatch, (route) => {
        if (route.request().method() === 'GET' && !failedFirstGet) {
            failedFirstGet = true;
            return route.abort();
        }
        return route.continue();
    });
    try {
        await open(`/write?draft=${encodeURIComponent(draftUrl)}`);
        const panel = page.getByRole('alert');
        await expect(panel).toContainText('임시 포스트를 불러오지 못했어요');
        await expect(page.locator('.ProseMirror')).toHaveCount(0);
        await expect(panel.getByRole('button', { name: '다시 불러오기', exact: true })).toBeVisible();
        await page.evaluate(() => {
            window.__smokeSameDocument = true;
        });
        await panel.getByRole('button', { name: '다시 불러오기', exact: true }).click();
        await expect(page.locator('.ProseMirror')).toContainText('Saved paragraphs stay in the draft.');
        expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);

        const saved = await (await page.request.get(`${origin}${draftPath}`)).json();
        expect(saved.status).toBe('DONE');
        expect(saved.body).toEqual(original.body);
    } finally {
        await page.unroute(draftUrlMatch);
    }
};

const warnBeforeLeavingEditor = async () => {
    const drafts = '**/v1/drafts';
    const series = '**/v1/setting/series';
    const { promise: released, resolve: release } = Promise.withResolvers();
    const { promise: typed, resolve: answerSeries } = Promise.withResolvers();
    await page.route(drafts, async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        await released;
        return route.abort();
    });
    await page.route(series, async (route) => {
        await typed;
        return route.continue();
    });
    try {
        await open('/');
        await page.evaluate(() => {
            window.__smokeSameDocument = true;
        });
        const seriesAnswered = page.waitForResponse((response) => response.url().endsWith('/v1/setting/series'));
        await page.locator('[data-site-header] a[href="/write"]').first().click();
        const title = page.getByPlaceholder('제목을 입력하세요');
        await expect(title).toBeVisible();
        await expect(page).toHaveURL(`${origin}/write`);
        await title.fill('Unsaved title');
        answerSeries();
        await seriesAnswered;
        await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        const warning = page.getByRole('dialog', { name: '저장되지 않은 변경사항' });
        const home = page.locator('[data-site-header] a[href="/"]').first();
        await home.click();
        await expect(warning).toBeVisible();
        await warning.getByRole('button', { name: '취소', exact: true }).click();
        await expect(warning).toHaveCount(0);
        await page.goBack();
        await expect(warning).toBeVisible();
        await warning.getByRole('button', { name: '취소', exact: true }).click();
        await expect(page).toHaveURL(`${origin}/write`);
        await expect(title).toHaveValue('Unsaved title');
        await home.click();
        await warning.getByRole('button', { name: '나가기', exact: true }).click();
        await expect(page).toHaveURL(`${origin}/`);
        expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
    } finally {
        release();
        answerSeries();
        await page.unroute(series);
        await page.unroute(drafts);
    }
};

const keepEditBackupWhileThePostLoads = async () => {
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const created = await (
        await page.request.post(`${origin}/v1/posts`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: {
                title: 'Saved title',
                url: `backup-while-loading-${Date.now()}`,
                contentHtml: '<p>The saved body.</p>'
            }
        })
    ).json();
    expect(created.status).toBe('DONE');

    const tab = await browser.newPage({ locale: 'ko-KR', storageState: await page.context().storageState() });
    tab.on('dialog', (dialog) => dialog.accept());
    try {
        const title = tab.getByPlaceholder('제목을 입력하세요');
        await tab.goto(`${origin}/@${account.username}/${created.body.url}/edit`);
        await expect(title).toHaveValue('Saved title');
        await title.fill('Unsaved title');
        await expect(tab.getByText('이 브라우저에만 보관됨', { exact: true }).first()).toBeAttached();

        await tab.addInitScript(() => {
            const { send } = XMLHttpRequest.prototype;
            XMLHttpRequest.prototype.send = function (...body) {
                this.addEventListener('loadend', () => {
                    if (!this.responseURL.endsWith('?mode=edit')) return;
                    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
                    document.dispatchEvent(new Event('visibilitychange'));
                });
                return send.apply(this, body);
            };
        });
        await tab.reload();
        await expect.poll(() => tab.evaluate(() => document.visibilityState)).toBe('hidden');
        await tab.reload();
        await tab
            .getByRole('region', { name: '보관된 수정 내용', exact: true })
            .getByRole('button', { name: '복구', exact: true })
            .click();
        await expect(title).toHaveValue('Unsaved title');
    } finally {
        await tab.close();
    }
};

const reactRoots = () =>
    page.evaluate(
        () =>
            [...document.querySelectorAll('*')].filter((element) =>
                Object.keys(element).some((key) => key.startsWith('__reactContainer$'))
            ).length
    );

const visitInApplication = (to) =>
    page.evaluate((to) => document.dispatchEvent(new CustomEvent('blex:navigate', { detail: { to } })), to);

const keepsApplicationWorking = async () => {
    await page.evaluate(() => {
        window.__smokeSameDocument = true;
    });
    await page.locator('[data-site-header] a[href="/"]:visible').first().click();
    await expect(page).toHaveURL(`${origin}/`);
    expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
    expect(await reactRoots()).toBe(1);
};

const expectScreenFailure = async (scope) => {
    const alert = scope.getByRole('alert');
    await expect(alert).toContainText('이 화면을 불러오지 못했습니다.');
    await expect(alert.getByRole('button', { name: '새로고침', exact: true })).toBeVisible();
    await expect(scope).not.toContainText(/Error|Something went wrong/);
};

const screenDataScript = /(<script type="application\/json" id="blex-screen-page-data">)(.*?)(<\/script>)/s;
const scriptJson = (value) =>
    JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

const rejectInvalidScreenData = async () => {
    const path = '/settings/profile';
    const screenPage = (url) => url.pathname === path;
    const unsafeName = '<img data-bootstrap-injection="">';
    const cases = [
        { arrive: open, name: 'Screen', edit: () => '{' },
        {
            arrive: visitInApplication,
            name: unsafeName,
            edit: (json) => {
                const data = JSON.parse(json);
                return scriptJson({ ...data, screen: { ...data.screen, name: unsafeName } });
            }
        }
    ];
    for (const { arrive, name, edit } of cases) {
        await page.route(screenPage, async (route) => {
            const response = await route.fetch();
            const body = (await response.text()).replace(
                screenDataScript,
                (_, start, json, end) => start + edit(json) + end
            );
            return route.fulfill({ response, body });
        });
        try {
            await arrive(path);
            const screen = page.locator('#blex-route-content [data-screen]');
            await expect(screen).toHaveAttribute('data-screen-status', 'error');
            await expect(screen).toHaveAttribute('data-screen-error', 'bootstrap_error');
            await expectScreenFailure(screen);
            await expect(screen).not.toContainText(name);
            await expect(page.locator('#blex-route-content img[data-bootstrap-injection]')).toHaveCount(0);
            await keepsApplicationWorking();
        } finally {
            await page.unroute(screenPage);
        }
    }
};

const isolateScreenRenderError = async () => {
    const searchChunk = /\/assets\/ui\/assets\/search-[\w-]{8}\.js$/;
    await page.route(searchChunk, (route) =>
        route.fulfill({
            contentType: 'text/javascript',
            body: 'export default function BrokenScreen() { throw new Error("smoke-screen-render-error"); }'
        })
    );
    try {
        await open('/search?q=smoke');
        const screen = page.locator('[data-screen="SearchPage"]');
        await expect(screen).toHaveAttribute('data-screen-status', 'error');
        await expect(screen).toHaveAttribute('data-screen-error', 'render_error');
        await expectScreenFailure(screen);
        await expect(page.locator('[data-site-header]')).toBeVisible();
        await keepsApplicationWorking();
    } finally {
        await page.unroute(searchChunk);
    }
};

const showScreenLoadFailures = async () => {
    const path = '/settings/profile';
    for (const { chunk, arrive } of [
        { chunk: /\/assets\/ui\/assets\/screen-runtime-[\w-]{8}\.js$/, arrive: open },
        {
            chunk: /\/assets\/ui\/assets\/settings-[\w-]{8}\.js$/,
            arrive: async (path) => {
                await open('/');
                await visitInApplication(path);
            }
        }
    ]) {
        await page.route(chunk, (route) => route.abort());
        try {
            await page.evaluate(() => sessionStorage.setItem('blex:catalog-reload', String(Date.now())));
            await arrive(path);
            await expect(page).toHaveURL(`${origin}${path}`);
            const screen = page.locator('#blex-route-content [data-screen]');
            await expect(screen).toHaveAttribute('data-screen-error', 'bootstrap_error');
            await expectScreenFailure(screen);
            await expect(page.locator('[data-site-header]')).toBeVisible();
        } finally {
            await unrouteWhenIdle(chunk);
        }
        await page.getByRole('button', { name: '새로고침', exact: true }).click();
        await expect(page.locator('[data-screen="SettingsApp"]')).toHaveAttribute('data-screen-status', 'mounted');
        await expect(page.getByRole('button', { name: '기본 정보 저장', exact: true })).toBeVisible();
    }
    const tab = /\/assets\/ui\/assets\/profile-[\w-]{8}\.js$/;
    await page.route(tab, (route) => route.abort());
    try {
        await page.evaluate(() => sessionStorage.setItem('blex:catalog-reload', String(Date.now())));
        await open(path);
        const screen = page.locator('[data-screen="SettingsApp"]');
        await expectScreenFailure(screen);
        await screen.locator('a[href="/settings/account"]:visible').first().click();
        await expect(page).toHaveURL(`${origin}/settings/account`);
        await expect(screen.getByRole('heading', { name: '계정', exact: true })).toBeVisible();
        await expect(screen).not.toContainText('이 화면을 불러오지 못했습니다.');
    } finally {
        await unrouteWhenIdle(tab);
    }
};

const renderScreensInApplicationRoot = async () => {
    await open('/');
    await page.evaluate(() => {
        window.__smokeSameDocument = true;
    });
    for (const path of ['/search?q=smoke', '/settings/profile', '/admin-settings/site-settings', '/write']) {
        await visitInApplication(path);
        await expect(page).toHaveURL(`${origin}${path}`);
        await expect(page.locator('[data-screen]')).toHaveAttribute('data-screen-status', 'mounted');
        expect(await reactRoots()).toBe(1);
        await page.goBack();
        await expect(page).toHaveURL(`${origin}/`);
        await expect(page.locator('[data-screen]')).toHaveCount(0);
        expect(await reactRoots()).toBe(1);
    }
    expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
};

const keepSignupDestination = async () => {
    const visitor = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
        const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
        expect(csrf).toBeTruthy();
        const createdInvite = await page.request.post(`${origin}/v1/admin/author-invites`, {
            headers: { origin, 'x-csrftoken': csrf, 'content-type': 'application/json' },
            data: { note: 'Hydrated signup destination' }
        });
        expect(createdInvite.ok()).toBe(true);
        const inviteCode = (await createdInvite.json()).body.invite.code;
        await visitor.goto(`${origin}/sign?next=/tags&invite=${inviteCode}`, { waitUntil: 'networkidle' });
        const content = visitor.locator('#blex-route-content');
        const form = content.locator('form[action^="/sign"]');
        await expect(form).toHaveAttribute('action', '/sign?next=%2Ftags');
        await expect(form.locator('input[name=inviteCode]')).toHaveValue(inviteCode);
        await form.locator('input[name=username]').fill('NewReader');
        await expect(form.locator('input[name=username]')).toHaveValue('newreader');
        await expect(content.locator('a[href^="/login"]')).toHaveAttribute('href', '/login?next=%2Ftags');
        expect(await visitor.evaluate(() => 'configuration' in window || 'NEXT_URL' in window)).toBe(false);

        await visitor.goto(`${origin}/sign`, { waitUntil: 'networkidle' });
        const invitedForm = visitor.locator('#blex-route-content form[action^="/sign"]');
        const username = `invite${Date.now().toString(36).slice(-9)}`;
        await invitedForm.locator('input[name=username]').fill(username);
        await invitedForm.locator('input[name=email]').fill(`${username}@example.invalid`);
        await invitedForm.locator('input[name=password]').fill('quiet-river-2847');
        await invitedForm.locator('summary').click();
        await invitedForm.locator('input[name=inviteCode]').fill(inviteCode);
        await invitedForm.locator('button[type=submit]').click();
        await expect(visitor).toHaveURL(`${origin}/write`);
    } finally {
        await visitor.close();
    }
};

const returnFromHeaderSignIn = async () => {
    const visitor = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
        const signIn = visitor.locator('[data-site-header] a[href^="/login"]').first();
        await visitor.goto(`${origin}/login`, { waitUntil: 'networkidle' });
        await expect(signIn).toHaveAttribute('href', '/login');
        await expect(signIn).not.toHaveAttribute('data-blex-login-prompt');
        await visitor.goto(`${origin}/tags`, { waitUntil: 'networkidle' });
        await expect(signIn).toHaveAttribute('href', '/login?next=%2Ftags');
        await visitor.evaluate(() => {
            window.__smokeSameDocument = true;
        });
        const author = `/@${account.username}`;
        await visitor.evaluate(
            (to) => document.dispatchEvent(new CustomEvent('blex:navigate', { detail: { to } })),
            author
        );
        await expect(visitor).toHaveURL(`${origin}${author}`);
        await expect(signIn).toHaveAttribute('href', `/login?next=${encodeURIComponent(author)}`);
        await signIn.click();
        const dialog = visitor.locator('#blex-login-prompt');
        await expect(dialog.locator('#blex-login-username')).toBeFocused();
        await expect(visitor).toHaveURL(`${origin}${author}`);
        expect(await visitor.evaluate(() => window.__smokeSameDocument)).toBe(true);
        await dialog.locator('#blex-login-username').fill(account.email);
        const password = dialog.locator('input[type=password]');
        await password.fill(account.password);
        await password.press('Enter');
        await expect(visitor.locator('[data-site-header] [data-account-menu]')).toHaveCount(1);
        await expect(visitor).toHaveURL(`${origin}${author}`);
    } finally {
        await visitor.close();
    }
};

const localizeAuthDialogValidation = async () => {
    for (const locale of [
        {
            browser: 'en-US',
            language: 'en',
            signup: 'Sign up',
            badCredentials: 'Check your username or email and password.',
            recoveryHint:
                'Use a code from your authenticator app or a recovery key. A recovery key works only once and disables two-factor authentication when used.',
            codeLabel: 'Authentication code',
            badCode: 'Could not verify the request. Check your authentication code.',
            badUsername: 'Use 4–15 lowercase letters or numbers.',
            badPassword: 'Choose a password that meets every rule below the password field.'
        },
        {
            browser: 'ko-KR',
            language: 'ko',
            signup: '회원가입',
            badCredentials: '사용자 이름 또는 이메일과 비밀번호를 확인해 주세요.',
            recoveryHint:
                '인증 앱 코드 또는 복구 키를 사용할 수 있어요. 복구 키는 한 번만 쓸 수 있고, 사용하면 2단계 인증이 해제돼요.',
            codeLabel: '인증 코드',
            badCode: '요청을 확인할 수 없습니다. 인증 코드를 다시 확인해 주세요.',
            badUsername: '영어 소문자나 숫자로 4~15자를 입력해 주세요.',
            badPassword: '비밀번호 칸 아래의 조건을 모두 맞춰 주세요.'
        }
    ]) {
        const visitor = await browser.newPage({ locale: locale.browser, viewport: { width: 1280, height: 900 } });
        const signIn = visitor.locator('[data-site-header] a[data-blex-login-prompt="login"]').first();
        const dialog = visitor.locator('#blex-login-prompt');
        const submit = dialog.locator('button[type=submit]');
        const login = '**/v1/login';
        try {
            await visitor.goto(`${origin}/tags`, { waitUntil: 'networkidle' });
            await expect(visitor.locator('html')).toHaveAttribute('lang', locale.language);
            await signIn.click();
            await dialog.locator('#blex-login-username').fill(account.email);
            const password = dialog.locator('#blex-login-password');
            await submit.click();
            await expect(password).toBeFocused();
            await password.fill('incorrect-password');
            await submit.click();
            await expect(dialog.getByRole('alert')).toHaveText(locale.badCredentials);

            await visitor.route(login, (route) => {
                const { code } = route.request().postDataJSON();
                return route.fulfill({
                    json: code
                        ? { status: 'ERROR', errorCode: 'error:RJ' }
                        : { status: 'DONE', body: { security: true, username: account.username } }
                });
            });
            await submit.click();
            const code = dialog.getByLabel(locale.codeLabel, { exact: true });
            await expect(code).toBeFocused();
            await expect(code).toHaveAccessibleDescription(locale.recoveryHint);
            await code.fill('invalid-recovery-code');
            await submit.click();
            await expect(dialog.getByRole('alert')).toContainText(locale.badCode);
            await visitor.unroute(login);

            await visitor.keyboard.press('Escape');
            await expect(dialog).toBeHidden();
            await signIn.click();
            await dialog.getByRole('button', { name: locale.signup, exact: true }).click();
            const username = dialog.locator('#blex-signup-username');
            const email = dialog.locator('#blex-signup-email');
            const signupPassword = dialog.locator('#blex-signup-password');
            await username.fill('invalid!');
            await email.fill('not-an-email');
            await expect(username).toHaveAttribute('aria-invalid', 'true');
            await expect(username).toHaveAccessibleDescription(locale.badUsername);
            await expect(dialog.locator('#blex-signup-email:invalid')).toHaveCount(1);
            await username.fill('localereader');
            await email.fill('locale-reader@example.com');
            await signupPassword.fill('12345678');
            await submit.click();
            await expect(dialog.getByRole('alert')).toHaveText(locale.badPassword);
        } finally {
            await visitor.close();
        }
    }
};

const signUpFromHeaderDialog = async () => {
    const visitor = await browser.newPage({
        locale: 'en-US',
        timezoneId: 'America/Los_Angeles',
        viewport: { width: 1280, height: 900 }
    });
    try {
        await visitor.goto(`${origin}/tags`, { waitUntil: 'networkidle' });
        await visitor.locator('[data-site-header] a[data-blex-login-prompt="login"]').first().click();
        const dialog = visitor.locator('#blex-login-prompt');
        await dialog.getByRole('button', { name: 'Sign up', exact: true }).click();
        const username = dialog.locator('#blex-signup-username');
        await expect(username).toBeFocused();
        await username.fill(account.username);
        await expect(username).toHaveAttribute('aria-invalid', 'true');
        await username.fill('dialogreader');
        await expect(username).toHaveAttribute('aria-invalid', 'false');
        await dialog.locator('#blex-signup-email').fill('dialog-reader@example.com');
        await dialog.locator('#blex-signup-password').fill('quiet-river-2847');
        await dialog.locator('button[type=submit]').click();
        await expect(visitor.locator('[data-site-header] [data-account-menu]')).toHaveCount(1);
        await expect(visitor).toHaveURL(`${origin}/tags`);

        await visitor.goto(`${origin}/settings/account`);
        const root = visitor.locator('html');
        const language = visitor.getByRole('combobox', { name: 'Language', exact: true });
        const timeZone = visitor.getByRole('combobox', { name: 'Time zone', exact: true });
        await expect(root).toHaveAttribute('lang', 'en');
        await expect(language).toHaveText('Follow browser language');
        await expect(timeZone).toHaveValue('America/Los_Angeles');

        await language.click();
        await visitor.getByRole('option', { name: '한국어 (site recommendation)', exact: true }).click();
        await timeZone.selectOption('Asia/Seoul');
        await visitor
            .locator('form')
            .filter({ has: timeZone })
            .getByRole('button', { name: 'Save', exact: true })
            .click();
        await expect(root).toHaveAttribute('lang', 'ko');
        await expect(visitor.getByRole('combobox', { name: '언어', exact: true })).toHaveText('한국어 (사이트 권장)');
        await expect(visitor.getByRole('combobox', { name: '시간대', exact: true })).toHaveValue('Asia/Seoul');
    } finally {
        await visitor.close();
    }
};

const fakeHcaptcha = `(() => {
    const params = new URL(document.currentScript.src).searchParams;
    const renders = (window.__smokeHcaptchaRenders ??= []);
    let ready = false;
    let count = 0;
    const draw = (container, source) => {
        renders.push(ready ? source : 'before-ready');
        const frame = document.createElement('iframe');
        frame.dataset.hcaptchaWidgetId = String((count += 1));
        container.append(frame);
        return frame.dataset.hcaptchaWidgetId;
    };
    window.hcaptcha = {
        render: (container) => draw(container, 'explicit'),
        remove: (id) => document.querySelector('iframe[data-hcaptcha-widget-id="' + id + '"]')?.remove()
    };
    setTimeout(() => {
        ready = true;
        if (params.get('render') !== 'explicit')
            for (const element of document.querySelectorAll('.h-captcha')) draw(element, 'automatic');
        const onload = params.get('onload');
        if (onload) window[onload]();
    }, 300);
})();`;

const drawHcaptchaOnceReady = async () => {
    await open('/');
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const updateCaptcha = async (data) => {
        const response = await page.request.put(`${origin}/v1/login-settings`, {
            headers: { origin, 'x-csrftoken': csrf },
            data
        });
        expect((await response.json()).status).toBe('DONE');
    };
    await updateCaptcha({
        hcaptchaEnabled: true,
        hcaptchaSiteKey: '10000000-ffff-ffff-ffff-000000000001',
        hcaptchaSecretKey: 'smoke-captcha-secret'
    });
    const visitor = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
        await visitor.route(
            (url) => url.hostname === 'js.hcaptcha.com',
            (route) => route.fulfill({ contentType: 'text/javascript', body: fakeHcaptcha })
        );
        const renders = () => visitor.evaluate(() => window.__smokeHcaptchaRenders ?? []);
        const formWidgets = visitor.locator('#blex-route-content [data-blex-hcaptcha-widget] iframe');
        await visitor.goto(`${origin}/login`, { waitUntil: 'networkidle' });
        const token = (await visitor.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
        expect(token).toBeTruthy();
        await visitor.evaluate((token) => {
            const form = document.createElement('form');
            form.method = 'post';
            form.action = '/sign';
            for (const [name, value] of Object.entries({
                csrfmiddlewaretoken: token,
                username: 'captchasmoke',
                password: 'captcha-smoke-1',
                passwordCheck: 'captcha-smoke-2'
            })) {
                const input = document.createElement('input');
                input.type = 'hidden';
                input.name = name;
                input.value = value;
                form.append(input);
            }
            document.body.append(form);
            setTimeout(() => HTMLFormElement.prototype.submit.call(form));
        }, token);
        await visitor.waitForURL(`${origin}/sign`);
        await visitor.waitForLoadState('networkidle');
        await expect.poll(renders).toEqual(['explicit']);
        await expect(formWidgets).toHaveCount(1);

        await visitor.evaluate(() => {
            window.__smokeSameDocument = true;
        });
        const form = visitor.locator('#blex-route-content form[action^="/sign"]');
        const alert = visitor.locator('#blex-route-content [role=alert]');
        const serverError = await alert.textContent();
        await form.locator('input[name=username]').fill('captchasmoke');
        await form.locator('input[name=email]').fill('captcha-smoke@example.com');
        await form.locator('input[name=password]').fill('captcha-smoke-1');
        await form.locator('button[type=submit]').click();
        await expect(alert).not.toHaveText(serverError ?? '');
        expect(await renders()).toEqual(['explicit']);
        await expect(formWidgets).toHaveCount(1);
        expect(await visitor.evaluate(() => window.__smokeSameDocument)).toBe(true);

        await visitor.goto(`${origin}/sign`, { waitUntil: 'networkidle' });
        await expect.poll(renders).toEqual(['explicit']);
        await expect(formWidgets).toHaveCount(1);

        await visitor.goto(`${origin}/tags`, { waitUntil: 'networkidle' });
        const signIn = visitor.locator('[data-site-header] a[data-blex-login-prompt="login"]').first();
        for (const drawn of [['explicit'], ['explicit', 'explicit']]) {
            await signIn.click();
            await visitor
                .locator('#blex-login-prompt')
                .getByRole('button', { name: /^(회원가입|Sign up)$/ })
                .click();
            await expect.poll(renders).toEqual(drawn);
            await expect(visitor.locator('#blex-login-prompt iframe')).toHaveCount(1);
            await visitor.keyboard.press('Escape');
            await expect(visitor.locator('#blex-login-prompt')).toHaveCount(0);
            await expect(visitor.locator('iframe[data-hcaptcha-widget-id]')).toHaveCount(0);
        }
    } finally {
        await visitor.close();
        await updateCaptcha({ hcaptchaEnabled: false });
    }
};

const keepSessionCacheAfterPublicPage = async () => {
    const cachedLists = () =>
        page.evaluate(() =>
            Object.keys(sessionStorage).filter(
                (key) => key.startsWith('rq-cache-') && sessionStorage.getItem(key)?.includes('posts-setting')
            )
        );
    const olderCache = `rq-cache-v3-${account.username}-ko-UTC`;
    await page.evaluate((older) => sessionStorage.setItem(older, '{"timestamp":0}'), olderCache);
    await open('/settings/posts');
    await expect.poll(cachedLists).toHaveLength(1);
    const [key] = await cachedLists();
    expect(key).toContain(`-@${account.username}-`);
    expect(await page.evaluate((older) => sessionStorage.getItem(older), olderCache)).toBeNull();
    await open('/');
    const postsRequest = '**/v1/setting/posts*';
    const { promise: released, resolve: release } = Promise.withResolvers();
    let held;
    await page.route(postsRequest, (route) => {
        held = released.then(() => route.continue());
        return held;
    });
    try {
        await visitInApplication('/settings/posts');
        await expect(page).toHaveURL(`${origin}/settings/posts`);
        await expect(page.getByRole('heading', { level: 1, name: /^포스트 \(\d+\)$/ })).toBeVisible();
        expect(await cachedLists()).toEqual([key]);
    } finally {
        release();
        await held;
        await page.unroute(postsRequest);
    }
};

const signOutFromHeader = async () => {
    const menu = page.locator('[data-site-header] [data-account-menu]');
    await menu.locator('summary').click();
    await menu.getByRole('button', { name: '로그아웃' }).click();
    await expect(page.locator('[data-site-header] [data-account-menu]')).toHaveCount(0);
};

const signedInDrafts = () =>
    page.evaluate(() => [
        ...Object.keys(localStorage).filter((key) => key.startsWith('blex:post-edit-recovery:')),
        ...Object.keys(sessionStorage).filter(
            (key) => key === 'blex:settings-post-classification-drafts' || key.startsWith('blex:comment-draft:')
        )
    ]);

const clearAccountDataOnSignOut = async () => {
    const caches = () => page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.startsWith('rq-cache-')));
    const viewerCaches = async () => (await caches()).filter((key) => key.includes(`-@${account.username}-`));

    const visitorCache = 'rq-cache-v4-anonymous-ko-UTC';
    const olderCache = 'rq-cache-v3-anonymous-ko-UTC';
    await open('/settings/posts');
    await expect.poll(viewerCaches).toHaveLength(1);
    await page.evaluate(
        (keys) => {
            for (const key of keys) sessionStorage.setItem(key, '{"timestamp":0}');
            sessionStorage.setItem('blex:settings-post-classification-drafts', '{}');
            sessionStorage.setItem('blex:comment-draft:reader:/@writer/post', 'Left behind');
            window.__smokeSameDocument = true;
        },
        [visitorCache, olderCache]
    );
    await signOutFromHeader();
    expect(await page.evaluate(() => window.__smokeSameDocument)).toBe(true);
    await expect.poll(caches).toEqual([visitorCache]);
    expect(await signedInDrafts()).toEqual([]);
    await visitInApplication('/tags');
    await expect(page).toHaveURL(`${origin}/tags`);
    await open('/');
    expect(await caches()).toEqual([visitorCache]);

    await logIn();
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const created = await (
        await page.request.post(`${origin}/v1/posts`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: {
                title: 'Edits kept until sign-out',
                url: `edits-kept-until-sign-out-${Date.now()}`,
                contentHtml: '<p>The saved body.</p>'
            }
        })
    ).json();
    expect(created.status).toBe('DONE');
    await open(`/@${account.username}/${created.body.url}/edit`);
    const title = page.getByPlaceholder('제목을 입력하세요');
    await expect(title).toHaveValue('Edits kept until sign-out');
    await title.fill('Unsaved when signing out');
    await expect.poll(signedInDrafts).toHaveLength(1);
    await page.evaluate(() => localStorage.setItem('blex-recent-searches', '["kept search"]'));
    await signOutFromHeader();
    expect(await signedInDrafts()).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem('blex-recent-searches'))).toBe('["kept search"]');
    await logIn();
};

const selectPinnedPostWithKeyboard = async () => {
    const pinnableUrl = '**/v1/setting/pinnable-posts*';
    await page.route(pinnableUrl, (route) =>
        route.fulfill({
            json: {
                status: 'DONE',
                body: {
                    posts: ['First', 'Second'].map((title) => ({
                        url: title.toLowerCase(),
                        title,
                        image: null,
                        createdDate: '2026-01-01'
                    })),
                    page: 1,
                    limit: 30,
                    lastPage: 1,
                    totalCount: 2,
                    hasNext: false,
                    hasPrevious: false
                }
            }
        })
    );
    try {
        await open('/settings/pinned-posts');
        await expect(page.locator('aside').getByRole('link', { name: '고정 포스트', exact: true })).toHaveAttribute(
            'aria-current',
            'page'
        );
        await page.setViewportSize({ width: 375, height: 812 });
        await page.getByRole('button', { name: /현재 페이지: 고정 포스트/ }).click();
        await expect(page.getByRole('dialog').getByRole('link', { name: '고정 포스트', exact: true })).toHaveAttribute(
            'aria-current',
            'page'
        );
        await page.getByRole('dialog').getByRole('button', { name: /닫기/ }).click();
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.getByRole('button', { name: '포스트 고정하기', exact: true }).click();
        const dialog = page.getByRole('dialog');
        const first = dialog.getByRole('radio', { name: '고정할 포스트 선택: First', exact: true });
        const second = dialog.getByRole('radio', { name: '고정할 포스트 선택: Second', exact: true });
        const pin = dialog.getByRole('button', { name: '포스트 고정', exact: true });
        await expect(pin).toBeDisabled();
        await first.focus();
        await first.press('Space');
        await expect(first).toBeChecked();
        await first.press('ArrowDown');
        await expect(second).toBeFocused();
        await expect(second).toBeChecked();
        await expect(first).not.toBeChecked();
        await expect(pin).toBeEnabled();
        await second.press('ArrowUp');
        await expect(first).toBeChecked();
        await dialog.getByRole('searchbox').fill('Second');
        await expect(first).not.toBeChecked();
        await expect(second).not.toBeChecked();
        await expect(pin).toBeDisabled();
        await dialog.getByRole('button', { name: '취소', exact: true }).click();
    } finally {
        await page.unroute(pinnableUrl);
    }
};

const keepNotificationTogglesOnSavedValues = async () => {
    let notifications = [1, 2].map((id) => ({
        id,
        url: '',
        isRead: false,
        content: `Notification ${id}`,
        createdDate: '방금 전'
    }));
    await page.route('**/v1/setting/notify', (route) =>
        route.fulfill({ json: { status: 'DONE', body: { notify: notifications, isTelegramSync: false } } })
    );
    await page.route('**/v1/setting/notify/read-all', (route) => {
        const latestId = Number(new URLSearchParams(route.request().postData()).get('id'));
        notifications = notifications.map((item) => ({ ...item, isRead: item.id <= latestId }));
        if (latestId === 2) notifications.push({ ...notifications[0], id: 3, isRead: false });
        const unreadCount = notifications.filter((item) => !item.isRead).length;
        return route.fulfill({ json: { status: 'DONE', body: { unreadCount } } });
    });
    try {
        const unread = page.getByText('신규', { exact: true });
        const unreadDot = page.locator('[data-account-menu] summary .bg-danger');
        for (const [unreadBefore, dotsAfter] of [
            [2, 1],
            [1, 0]
        ]) {
            await open('/settings/notify');
            await expect(unread).toHaveCount(unreadBefore);
            await page.getByRole('button', { name: '모두 읽음으로 표시', exact: true }).click();
            await expect(unread).toHaveCount(0);
            await expect(page.getByRole('button', { name: '모두 읽음으로 표시', exact: true })).toHaveCount(0);
            await expect(page.getByRole('region', { name: '알림', exact: true })).toBeFocused();
            await expect(unreadDot).toHaveCount(dotsAfter);
        }
    } finally {
        await page.unroute('**/v1/setting/notify');
        await page.unroute('**/v1/setting/notify/read-all');
    }

    await open('/settings/notify');
    await page.getByRole('button', { name: '설정', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '알림 설정' });
    const toggle = dialog.getByRole('checkbox', { name: '다른 사용자가 내 포스트에 좋아요를 누를 때', exact: true });
    await expect(toggle).toBeChecked();
    const config = '**/v1/setting/notify-config';
    await page.route(config, (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()));
    try {
        const failed = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/notify-config'));
        await toggle.focus();
        await toggle.press('Space');
        await failed;
        await expect(toggle).toBeChecked();
    } finally {
        await page.unroute(config);
    }
    await toggle.press('Space');
    await expect(toggle).not.toBeChecked();
    await toggle.press('Space');
    await expect(toggle).toBeChecked();
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    await expect(dialog).toHaveCount(0);
};

const useSettingsListWithKeyboard = async () => {
    await open('/');
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const created = [];
    for (const name of ['Keyboard series A', 'Keyboard series B']) {
        const response = await page.request.post(`${origin}/v1/series`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: { name, url: name.toLowerCase().replaceAll(' ', '-') }
        });
        expect(response.ok()).toBe(true);
        const result = await response.json();
        expect(result.status).toBe('DONE');
        created.push(result.body);
    }
    await open('/settings/series');
    const first = page.getByRole('button', { name: 'Keyboard series A 0개의 포스트', exact: true });
    await expect(page.getByRole('heading', { name: 'Keyboard series A', exact: true })).toBeVisible();
    await first.focus();
    await page.keyboard.down('Space');
    await expect(page).toHaveURL(`${origin}/settings/series`);
    await page.keyboard.up('Space');
    await expect(page).toHaveURL(`${origin}/@${account.username}/series/${created[0].url}`);

    await page.setViewportSize({ width: 375, height: 812 });
    await open('/settings/series');
    const handle = page.getByRole('button', { name: 'Keyboard series A 시리즈 순서 변경', exact: true });
    const waitForFrames = () =>
        page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const liftAndMove = async (key) => {
        await handle.focus();
        await handle.press('Space');
        await expect(handle).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('[aria-live="assertive"]')).toContainText(`droppable area ${created[0].id}.`);
        await waitForFrames();
        await handle.press(key);
        await expect(page.locator('[aria-live="assertive"]')).toContainText(`droppable area ${created[1].id}.`);
    };
    await liftAndMove('ArrowUp');
    const reordered = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v1/series/order' && response.request().method() === 'PUT'
    );
    await handle.press('Space');
    expect((await (await reordered).json()).status).toBe('DONE');
    const order = await (await page.request.get(`${origin}/v1/setting/series`)).json();
    expect(order.body.series.map((series) => series.id)).toEqual([created[0].id, created[1].id]);
    await expect(page).toHaveURL(`${origin}/settings/series`);

    const orderEndpoint = '**/v1/series/order';
    const { promise: failedSaveReleased, resolve: releaseFailedSave } = Promise.withResolvers();
    let orderSaveCount = 0;
    await page.route(orderEndpoint, async (route) => {
        orderSaveCount += 1;
        if (orderSaveCount === 1) {
            await failedSaveReleased;
            return route.fulfill({
                json: { status: 'ERROR', errorCode: 'error:VA', errorMessage: 'Could not update the series order.' }
            });
        }
        return route.continue();
    });
    try {
        await liftAndMove('ArrowDown');
        const failedSave = page.waitForRequest(
            (request) => new URL(request.url()).pathname === '/v1/series/order' && request.method() === 'PUT'
        );
        await handle.press('Space');
        await failedSave;
        await waitForFrames();
        await expect(handle).toBeFocused();
        await handle.press('Space');
        await waitForFrames();
        await expect(handle).not.toHaveAttribute('aria-pressed', 'true');
        expect(orderSaveCount).toBe(1);
        releaseFailedSave();
        await expect
            .poll(() => page.getByRole('heading', { level: 3 }).allTextContents())
            .toEqual(['Keyboard series A', 'Keyboard series B']);
        const savedOrder = await (await page.request.get(`${origin}/v1/setting/series`)).json();
        expect(savedOrder.body.series.map((series) => series.id)).toEqual([created[0].id, created[1].id]);
    } finally {
        releaseFailedSave();
        await page.unrouteAll({ behavior: 'wait' });
    }

    await page.getByRole('button', { name: 'Keyboard series A 시리즈 메뉴 열기', exact: true }).click();
    await page.getByRole('menuitem', { name: '시리즈 수정', exact: true }).click();
    await expect(page).toHaveURL(`${origin}/settings/series/edit/${created[0].id}`);
    await expect(page.getByRole('textbox').first()).toHaveValue('Keyboard series A');
    await page.setViewportSize({ width: 1280, height: 900 });
};

const keepTagFocusWithUserAction = async () => {
    await open('/write');
    const add = page.getByRole('button', { name: '태그 추가', exact: true });
    const input = page.getByRole('textbox', { name: '새 태그 이름', exact: true });
    await add.click();
    await expect(input).toBeFocused();
    await checkHangulTagInput(page, input);
    await input.fill('kept-tag');
    await input.press('Enter');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    await input.fill('discarded-tag');
    await input.press('Escape');
    await expect(input).toHaveCount(0);
    await expect(add).toBeFocused();
    await add.press('Space');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    const title = page.getByPlaceholder('제목을 입력하세요');
    await title.click();
    await expect(input).toHaveCount(0);
    await expect(title).toBeFocused();
    await page.getByRole('button', { name: /kept-tag.*태그/ }).click();
    await page.getByRole('button', { name: /패션.*태그/ }).click();
};

const keepSearchFocusWithUserAction = async () => {
    await page.setViewportSize({ width: 375, height: 812 });
    await open('/search');
    const screen = page.locator('[data-screen="SearchPage"]');
    const input = screen.getByRole('textbox', { name: '포스트 검색', exact: true });
    await expect(screen).toHaveAttribute('data-screen-status', 'mounted');
    await expect(input).not.toBeFocused();
    await input.fill('focus-check');
    await input.press('Enter');
    await expect(page).toHaveURL(`${origin}/search?q=focus-check`);
    await expect(screen.getByRole('heading', { name: '검색 결과가 없습니다', exact: true })).toBeVisible();
    await screen.getByRole('button', { name: '검색어 초기화', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
    await screen.getByRole('button', { name: 'focus-check', exact: true }).focus();
    await page.goBack();
    await expect(input).toHaveValue('focus-check');
    await expect(input).not.toBeFocused();
    await page.goForward();
    await expect(input).toHaveValue('');
    await expect(input).not.toBeFocused();

    const searchEndpoint = '**/v1/search*';
    const pendingSearches = new Map();
    const searchResponse = (query) => ({
        status: 'DONE',
        body: {
            results: [
                {
                    url: `smoke-${query}`,
                    title: `Result ${query}`,
                    image: '',
                    description: '',
                    createdDate: '2026-12-14',
                    publishedDate: '2026-12-14',
                    author: account.username,
                    authorImage: '',
                    readTime: 1,
                    matchedFields: ['title']
                }
            ],
            lastPage: 1,
            query,
            totalSize: 1,
            elapsedTime: 1
        }
    });
    await page.route(searchEndpoint, async (route) => {
        const query = new URL(route.request().url()).searchParams.get('q');
        const { promise, resolve } = Promise.withResolvers();
        pendingSearches.set(query, resolve);
        await promise;
        return route.fulfill({ json: searchResponse(query) });
    });
    try {
        const clearQuery = 'stale-on-clear';
        const clearRequest = page.waitForRequest(
            (request) => new URL(request.url()).searchParams.get('q') === clearQuery
        );
        await input.fill(clearQuery);
        await input.press('Enter');
        await clearRequest;
        await expect(screen.getByRole('status')).toBeVisible();
        await screen.getByRole('button', { name: '검색어 초기화', exact: true }).click();
        await expect(input).toHaveValue('');
        await expect(screen.getByRole('status')).toHaveCount(0);
        const clearResponse = page.waitForResponse(
            (response) => new URL(response.url()).searchParams.get('q') === clearQuery
        );
        pendingSearches.get(clearQuery)();
        await clearResponse;
        await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        await expect(screen.getByRole('heading', { name: `Result ${clearQuery}`, exact: true })).toHaveCount(0);

        const staleQuery = 'late-A';
        const latestQuery = 'latest-B';
        const staleRequest = page.waitForRequest(
            (request) => new URL(request.url()).searchParams.get('q') === staleQuery
        );
        await input.fill(staleQuery);
        await input.press('Enter');
        await staleRequest;
        const latestRequest = page.waitForRequest(
            (request) => new URL(request.url()).searchParams.get('q') === latestQuery
        );
        await input.fill(latestQuery);
        await input.press('Enter');
        await latestRequest;
        const latestResponse = page.waitForResponse(
            (response) => new URL(response.url()).searchParams.get('q') === latestQuery
        );
        pendingSearches.get(latestQuery)();
        await latestResponse;
        await expect(screen.getByRole('heading', { name: `Result ${latestQuery}`, exact: true })).toBeVisible();
        const staleResponse = page.waitForResponse(
            (response) => new URL(response.url()).searchParams.get('q') === staleQuery
        );
        pendingSearches.get(staleQuery)();
        await staleResponse;
        await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        await expect(input).toHaveValue(latestQuery);
        await expect(screen.getByRole('heading', { name: `Result ${latestQuery}`, exact: true })).toBeVisible();
        await expect(screen.getByRole('heading', { name: `Result ${staleQuery}`, exact: true })).toHaveCount(0);
    } finally {
        for (const release of pendingSearches.values()) release();
        await page.unrouteAll({ behavior: 'wait' });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
};

const showSettingsTabTitleWhileItLoads = async () => {
    await open('/admin-settings/site-settings');
    await expect(page.getByRole('heading', { name: '블로그 꾸미기', exact: true })).toBeVisible();
    const settings = '**/v1/integration-settings';
    const { promise: released, resolve: release } = Promise.withResolvers();
    let held;
    await page.route(settings, (route) => {
        held = released.then(() => route.continue());
        return held;
    });
    try {
        await page.locator('a[href="/admin-settings/integrations"]:visible').first().click();
        await expect(page).toHaveURL(`${origin}/admin-settings/integrations`);
        await expect(page.getByRole('heading', { name: '텔레그램', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: '블로그 꾸미기', exact: true })).toHaveCount(0);
        release();
        await expect(page.getByRole('button', { name: '텔레그램 설정 저장', exact: true })).toBeVisible();
    } finally {
        release();
        await held;
        await page.unroute(settings);
    }

    const forms = '**/v1/forms';
    await page.route(forms, (route) =>
        route.fulfill({ json: { status: 'ERROR', errorCode: 'error:ER', errorMessage: 'synthetic failure' } })
    );
    try {
        await open('/settings/forms');
        await expect(page.getByRole('alert')).toBeVisible({ timeout: 15000 });
        await expect(page.getByText('등록된 서식이 없습니다', { exact: true })).toHaveCount(0);
    } finally {
        await page.unroute(forms);
    }
};

const keepNoticesInPlaceWhileHomeHydrates = async () => {
    await open('/');
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const headers = { origin, 'x-csrftoken': csrf };
    const titles = ['First smoke notice', 'Second smoke notice', 'Third smoke notice'];
    const notices = [];
    const chunk = '**/assets/ui/assets/discovery-page-*.js';
    const { promise: released, resolve: release } = Promise.withResolvers();
    let continued;
    const reader = await browser.newPage({
        locale: 'ko-KR',
        viewport: { width: 1280, height: 900 },
        javaScriptEnabled: false
    });
    const expectEveryNotice = async (target) => {
        const slides = target.locator('[data-notice-slide]');
        await expect(slides).toHaveCount(titles.length);
        for (const slide of await slides.all()) await expect(slide).toBeVisible();
        await expect(target.locator('[data-notice-controls]')).toBeHidden();
    };
    try {
        for (const title of titles) {
            const response = await page.request.post(`${origin}/v1/global-notices`, {
                headers,
                data: { title, url: '/tags' }
            });
            const result = await response.json();
            expect(result.status).toBe('DONE');
            notices.push(result.body.id);
        }
        await page.route(chunk, (route) => {
            continued = released.then(() => route.continue());
            return continued;
        });
        await page.goto(`${origin}/`, { waitUntil: 'commit' });
        const carousel = page.locator('[data-notice-carousel]');
        const slides = page.locator('[data-notice-slide]');
        await expect(carousel).toHaveAttribute('data-notice-carousel', 'static');
        await expect(slides.first()).toBeVisible();
        await expect(slides.nth(1)).toBeHidden();
        await expect(page.locator('[data-notice-controls]')).toBeVisible();
        const { height } = await carousel.boundingBox();
        release();
        await expect(carousel).toHaveAttribute('data-notice-carousel', 'rotating');
        expect((await carousel.boundingBox())?.height).toBe(height);
        await page.locator('[data-notice-index="1"]').click();
        await expect(slides.nth(1)).toBeVisible();
        await expect(slides.first()).toBeHidden();
        await continued;
        await page.unroute(chunk);

        await page.route(chunk, (route) => route.abort());
        const loadFailed = page.waitForEvent('console', (message) =>
            message.text().includes('The page could not be loaded.')
        );
        await page.goto(`${origin}/`, { waitUntil: 'commit' });
        await loadFailed;
        await expect(carousel).toHaveAttribute('data-notice-carousel', 'list');
        await expectEveryNotice(page);

        await reader.goto(`${origin}/`);
        await expectEveryNotice(reader);
    } finally {
        release();
        await continued;
        await page.unroute(chunk);
        await reader.close();
        for (const id of notices) await page.request.delete(`${origin}/v1/global-notices/${id}`, { headers });
    }
};

const keepThemePreferenceAcrossPages = async () => {
    await page.emulateMedia({ colorScheme: 'light' });
    await open('/');
    const root = page.locator('html');
    const toggle = page.locator('[data-site-theme-toggle]:visible').first();
    await expect(root).toHaveAttribute('data-theme', 'light');
    await toggle.click();
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await open('/settings/profile');
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await toggle.click();
    await expect(root).toHaveAttribute('data-theme', 'light');
    await open('/');
    await expect(root).toHaveAttribute('data-theme', 'light');
    await page.reload({ waitUntil: 'networkidle' });
    await expect(root).toHaveAttribute('data-theme', 'light');
    await page.context().clearCookies({ name: 'blex_theme' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(root).toHaveAttribute('data-theme', 'dark');
    await expect(root).toHaveAttribute('data-theme-preference', 'system');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(root).toHaveAttribute('data-theme', 'light');
    await page.emulateMedia({ colorScheme: null });
};

const drawPretendardFromItsPieces = async () => {
    const pieces = new Set();
    const record = (response) => {
        if (/\/PretendardVariable\.subset\.\d+-[^/]+\.woff2$/.test(new URL(response.url()).pathname))
            pieces.add(response.url());
    };
    const pretendardLoaded = () =>
        page.evaluate(async () => {
            await document.fonts.ready;
            return [...document.fonts].some((face) => face.family.includes('Pretendard') && face.status === 'loaded');
        });
    page.on('response', record);
    try {
        await open('/tags');
        expect(await pretendardLoaded()).toBe(true);
        expect(pieces.size).toBeGreaterThan(0);
        expect(pieces.size).toBeLessThan(40);
        await page.evaluate(() => {
            window.__smokeSameDocument = true;
        });
        await page.locator('[data-site-header] a[href="/"]:visible').first().click();
        await expect(page).toHaveURL(`${origin}/`);
        await page.waitForLoadState('networkidle');
        expect(await page.evaluate(() => '__smokeSameDocument' in window)).toBe(true);
        await expect(page.locator('link[data-blex-theme][href*="/pretendardvariable-dynamic-subset-"]')).toHaveCount(1);
        expect(await pretendardLoaded()).toBe(true);
    } finally {
        page.off('response', record);
    }
};

const returnToFragmentPositions = async () => {
    await open('/docs/developer-api/quickstart');
    const top = (id) => page.locator(`#${id}`).evaluate((section) => Math.round(section.getBoundingClientRect().top));
    const follow = async (id) => {
        await page
            .locator(`a[href="#${id}"]`)
            .first()
            .evaluate((link) => link.click());
        await expect(page).toHaveURL(new RegExp(`#${id}$`));
        await expect.poll(() => top(id)).toBeLessThan(200);
    };
    await follow('connect');
    const connectTop = await top('connect');
    await follow('draft');
    await page.goBack();
    await expect(page).toHaveURL(/#connect$/);
    await expect.poll(() => top('connect')).toBe(connectTop);
    await page.goBack();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await page.goForward();
    await expect.poll(() => top('connect')).toBe(connectTop);
};

const translateCodeCopyButton = async () => {
    await open('/');
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const created = await (
        await page.request.post(`${origin}/v1/posts`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: {
                title: 'Code copy labels',
                url: `code-copy-labels-${Date.now()}`,
                contentHtml:
                    '<pre><code class="language-javascript">const copied = true;</code></pre>' +
                    '<pre><code>const plain = &lt;as written&gt;;</code></pre>'
            }
        })
    ).json();
    expect(created.status).toBe('DONE');
    const catalog = /\/messages[-.][^/]*\.js/;
    const { promise: released, resolve: release } = Promise.withResolvers();
    await page.route(catalog, async (route) => {
        const response = await route.fetch();
        if (/\bas messages\}/.test(await response.text())) await released;
        return route.fulfill({ response });
    });
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    try {
        const postCode = page.waitForResponse((response) => /\/post-page-[^/]*\.js$/.test(response.url()));
        await page.goto(`${origin}/@${account.username}/${created.body.url}`, { waitUntil: 'commit' });
        await postCode;
        await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        const buttons = page.locator('.code-copy-button');
        const button = buttons.first();
        await expect(buttons).toHaveCount(0);
        release();
        await expect(buttons).toHaveCount(2);
        await expect(button).toHaveAttribute('aria-label', '코드 복사');
        await expect(button).toHaveAttribute('title', '코드 복사');
        await button.click();
        await expect(button).toHaveAttribute('title', '복사 완료!');
        await expect(button).toHaveAttribute('aria-label', '코드 복사');
        const plain = page.locator('.code-block-wrapper').last();
        await expect(plain.locator('.code-language')).toHaveText('Plain Text');
        await expect(plain.locator('[class^="hljs-"]')).toHaveCount(0);
        await plain.locator('.code-copy-button').click();
        await expect(plain.getByRole('status')).toHaveText('복사 완료!');
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('const plain = <as written>;');
        await page.evaluate(() => {
            navigator.clipboard.writeText = () => Promise.reject(new Error('Copy refused'));
        });
        await plain.locator('.code-copy-button').click();
        await expect(plain.getByRole('status')).toHaveText('복사에 실패했습니다.');
    } finally {
        release();
        await page.unroute(catalog);
        await page.context().clearPermissions();
    }
};

const gradientImage = (width, height) =>
    page.evaluate(
        ({ width, height }) => {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d');
            const pixels = context.createImageData(width, height);
            for (let y = 0; y < height; y += 1) {
                for (let x = 0; x < width; x += 1) {
                    const index = (y * width + x) * 4;
                    pixels.data[index] = Math.round((x * 255) / (width - 1));
                    pixels.data[index + 1] = Math.round((y * 255) / (height - 1));
                    pixels.data[index + 3] = 255;
                }
            }
            context.putImageData(pixels, 0, 0);
            return canvas.toDataURL('image/png').split(',')[1];
        },
        { width, height }
    );

const gradientRegion = (png, width, height) =>
    page.evaluate(
        async ({ base64, width, height }) => {
            const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const context = canvas.getContext('2d');
            context.drawImage(bitmap, 0, 0);
            const channel = (x, y, offset) => context.getImageData(x, y, 1, 1).data[offset];
            const sourceX = (column) => (channel(column, bitmap.height >> 1, 0) * (width - 1)) / 255 + 0.5;
            const sourceY = (row) => (channel(bitmap.width >> 1, row, 1) * (height - 1)) / 255 + 0.5;
            const inset = 4;
            const lastColumn = bitmap.width - 1 - inset;
            const lastRow = bitmap.height - 1 - inset;
            const scaleX = (sourceX(lastColumn) - sourceX(inset)) / (lastColumn - inset);
            const scaleY = (sourceY(lastRow) - sourceY(inset)) / (lastRow - inset);
            const left = sourceX(inset) - (inset + 0.5) * scaleX;
            const top = sourceY(inset) - (inset + 0.5) * scaleY;
            return { left, top, right: left + bitmap.width * scaleX, bottom: top + bitmap.height * scaleY };
        },
        { base64: png.toString('base64'), width, height }
    );

const uploadTheFramedImageRegion = async () => {
    const avatarUpload = '**/v1/setting/avatar';
    let uploadBody;
    await page.route(avatarUpload, (route) => {
        uploadBody = route.request().postDataBuffer();
        return route.fulfill({
            json: { status: 'DONE', body: { url: '/resources/avatars/smokeadmin.svg' } }
        });
    });
    try {
        await open('/settings/profile');
        await expect(page.locator('[data-screen="SettingsApp"]')).toHaveAttribute('data-screen-status', 'mounted');
        const width = 1020;
        const height = 680;
        await page.locator('#avatar-input').setInputFiles({
            name: 'gradient.png',
            mimeType: 'image/png',
            buffer: Buffer.from(await gradientImage(width, height), 'base64')
        });
        const dialog = page.getByRole('dialog', { name: '프로필 이미지 자르기' });
        const cropper = dialog.getByTestId('container');
        await expect(cropper.locator('img')).toHaveJSProperty('complete', true);
        await expect(dialog.getByTestId('cropper')).toBeVisible();
        await cropper.evaluate((container) => {
            const box = container.getBoundingClientRect();
            const x = box.left + box.width / 2;
            const y = box.top + box.height / 2;
            const pointer = (clientX) => ({ bubbles: true, cancelable: true, button: 0, clientX, clientY: y });
            container.dispatchEvent(new MouseEvent('mousedown', pointer(x)));
            document.dispatchEvent(new MouseEvent('mousemove', pointer(x + 60)));
            document.dispatchEvent(new MouseEvent('mouseup', pointer(x + 60)));
        });
        await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
        await page.evaluate(
            () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        const framed = await cropper.evaluate(
            (container, size) => {
                const image = container.querySelector('img').getBoundingClientRect();
                const frame = container.querySelector('[data-testid="cropper"]').getBoundingClientRect();
                const scaleX = size.width / image.width;
                const scaleY = size.height / image.height;
                return {
                    left: (frame.left - image.left) * scaleX,
                    top: (frame.top - image.top) * scaleY,
                    right: (frame.right - image.left) * scaleX,
                    bottom: (frame.bottom - image.top) * scaleY
                };
            },
            { width, height }
        );
        await dialog.getByRole('button', { name: '적용' }).click();
        await expect(dialog).toHaveCount(0);
        const start = uploadBody.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        const end = uploadBody.indexOf(Buffer.from('IEND')) + 8;
        const uploaded = await gradientRegion(uploadBody.subarray(start, end), width, height);
        for (const edge of ['left', 'top', 'right', 'bottom']) {
            expect(Math.abs(uploaded[edge] - framed[edge]), `${edge} edge of the uploaded image`).toBeLessThan(8);
        }
    } finally {
        await page.unroute(avatarUpload);
    }
};

const unfoldAuthorIntroduction = async () => {
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    expect(csrf).toBeTruthy();
    const saved = await page.request.post(`${origin}/@${account.username}/about/edit`, {
        headers: { origin, 'x-csrftoken': csrf, accept: 'application/json' },
        form: { aboutHtml: `<p>${'An introduction long enough to fold on the author page. '.repeat(12)}</p>` }
    });
    expect((await saved.json()).status).toBe('success');
    const visitor = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    try {
        await visitor.goto(`${origin}/@${account.username}`, { waitUntil: 'networkidle' });
        const toggle = visitor.locator('button[aria-controls="author-about"]');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(async () => {
            await toggle.click();
            await expect(toggle).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 });
        }).toPass({ timeout: 15000 });
    } finally {
        await visitor.close();
    }
};

const resetProfilePicture = async () => {
    const csrf = (await page.context().cookies(origin)).find((cookie) => cookie.name === 'csrftoken')?.value;
    const uploaded = await page.request.post(`${origin}/v1/setting/avatar`, {
        headers: { origin, 'x-csrftoken': csrf },
        multipart: {
            avatar: {
                name: 'profile.png',
                mimeType: 'image/png',
                buffer: Buffer.from(await gradientImage(80, 80), 'base64')
            }
        }
    });
    const result = await uploaded.json();
    expect(result.status).toBe('DONE');
    const uploadedPath = new URL(result.body.url, origin).pathname;
    await open('/settings/profile');
    const picture = page.getByRole('img', { name: '프로필 이미지', exact: true });
    await expect(picture).toHaveAttribute('src', `${origin}${uploadedPath}`);
    const reset = page.getByRole('button', { name: '프로필 이미지 삭제', exact: true });
    const dialog = page.getByRole('dialog', { name: '프로필 이미지 삭제', exact: true });
    await reset.click();
    await dialog.getByRole('button', { name: '취소', exact: true }).click();
    await expect(reset).toBeFocused();
    await expect(picture).toHaveAttribute('src', `${origin}${uploadedPath}`);

    const endpoint = '**/v1/setting/avatar';
    await page.route(endpoint, (route) => route.fulfill({ status: 503, json: { status: 'FAIL' } }));
    try {
        await reset.click();
        await dialog.getByRole('button', { name: '삭제', exact: true }).click();
        await expect(page.getByText('프로필 이미지 삭제에 실패했습니다.', { exact: true })).toBeVisible();
        await expect(reset).toBeFocused();
        await expect(picture).toHaveAttribute('src', `${origin}${uploadedPath}`);
    } finally {
        await page.unroute(endpoint);
    }

    await reset.click();
    await dialog.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(reset).toHaveCount(0);
    await expect(page.locator('#avatar-input')).toBeFocused();
    const defaultPath = `/resources/avatars/${account.username}.svg`;
    await expect(picture).toHaveAttribute('src', `${origin}${defaultPath}`);
    await page.reload();
    await expect(picture).toHaveAttribute('src', `${origin}${defaultPath}`);
    await expect(reset).toHaveCount(0);
    await open(`/@${account.username}`);
    await expect(page.getByRole('img', { name: account.username, exact: true })).toHaveAttribute('src', defaultPath);
    expect((await page.request.get(`${origin}${uploadedPath}`)).status()).toBe(404);
};

const keepMediaControlFocus = async () => {
    await open('/write');
    const editor = page.locator('.ProseMirror');
    await editor.click();
    await page.locator('input[type=file][multiple][accept*="image/"]').setInputFiles({
        name: 'focus-test.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHElEQVQokWNoIBEwjGogAjAQowgZjGogBtA+lAAlhIAQFdpNuQAAAABJRU5ErkJggg==',
            'base64'
        )
    });
    await expect(editor.locator('img')).toBeVisible();
    const media = editor.getByRole('button', { name: '미디어 설정' });
    await media.focus();
    await media.press('Enter');
    await page.getByRole('button', { name: '미디어 설정' }).last().click();
    const alignLeft = page.getByRole('button', { name: '왼쪽 정렬' });
    await alignLeft.focus();
    await alignLeft.press('Enter');
    await expect(alignLeft).toBeFocused();

    await page.getByRole('button', { name: '게시 설정', exact: true }).click();
    const settings = page.getByRole('dialog', { name: '게시 설정' });
    await settings
        .locator('label')
        .filter({ hasText: /^시리즈$/ })
        .click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await settings.getByRole('button', { name: '닫기' }).click();
};

const makeDropVideo = async () => {
    const bytes = await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 36;
        const context = canvas.getContext('2d');
        const stream = canvas.captureStream(30);
        const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
        const recorded = new Promise((resolve) => {
            recorder.addEventListener('dataavailable', (event) => resolve(event.data), { once: true });
        });
        try {
            recorder.start();
            for (const color of ['#000', '#fff']) {
                context.fillStyle = color;
                context.fillRect(0, 0, canvas.width, canvas.height);
                await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            }
            recorder.stop();
            return Array.from(new Uint8Array(await (await recorded).arrayBuffer()));
        } finally {
            stream.getVideoTracks()[0].stop();
        }
    });
    expect(bytes.slice(0, 4)).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    return Buffer.from(bytes);
};

const dropAndMoveEditorMedia = async () => {
    await open('/write');
    const editor = page.locator('.ProseMirror');
    const paragraphs = editor.locator(':scope > p');
    await editor.click();
    await page.keyboard.insertText('Alpha');
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Beta');
    await page.keyboard.press('Enter');
    await expect(paragraphs).toHaveText(['Alpha', 'Beta', '']);

    const png = Buffer.from(await gradientImage(96, 64), 'base64');
    const upload = '**/v1/image';
    const droppedFiles = ['drop-1.png', 'drop-failed.png', 'drop-3.png', 'drop-4.png'];
    let activeUploads = 0;
    let maxConcurrentUploads = 0;
    const uploadOrder = [];
    const { promise: released, resolve: release } = Promise.withResolvers();
    await page.route(upload, async (route) => {
        activeUploads += 1;
        maxConcurrentUploads = Math.max(maxConcurrentUploads, activeUploads);
        const filename = /filename="([^"]+)"/.exec(route.request().postData() ?? '')?.[1];
        uploadOrder.push(filename);
        await released;
        const response = filename === 'drop-failed.png' ? null : await route.fetch();
        activeUploads -= 1;
        return route.fulfill(
            response
                ? { response }
                : { status: 429, json: { status: 'ERROR', errorMessage: 'Upload failed intentionally' } }
        );
    });
    const uploading = editor.locator('.media-upload-placeholder');
    try {
        await paragraphs.first().click();
        for (const name of droppedFiles) {
            await paragraphs.last().drop({ files: { name, mimeType: 'image/png', buffer: png } });
        }
        await expect(uploading).toHaveCount(droppedFiles.length);
        await expect(uploading.first()).toHaveAttribute('role', 'status');
        await expect(uploading.first()).toContainText('이미지 업로드 중');
        release();
        for (const name of ['drop-1.png', 'drop-3.png', 'drop-4.png']) {
            await expect(editor.locator(`figure img[alt="${name}"]`)).toBeVisible();
        }
        await expect(uploading).toHaveCount(0);
        expect(uploadOrder).toEqual(droppedFiles);
        expect(maxConcurrentUploads).toBe(1);
    } finally {
        release();
        await page.unrouteAll({ behavior: 'wait' });
    }

    const blocks = () =>
        editor
            .locator(':scope > *')
            .evaluateAll((nodes) =>
                nodes.map((node) => node.querySelector('figure img')?.alt ?? node.textContent).filter(Boolean)
            );
    await expect.poll(blocks).toEqual(['Alpha', 'Beta', 'drop-1.png', 'drop-3.png', 'drop-4.png']);

    await editor
        .locator('figure', { has: page.locator('img[alt="drop-1.png"]') })
        .locator('[data-drag-handle]')
        .dragTo(paragraphs.first(), { targetPosition: { x: 2, y: 4 } });
    await expect.poll(blocks).toEqual(['drop-1.png', 'Alpha', 'Beta', 'drop-3.png', 'drop-4.png']);
    await expect(page.getByText('이미지나 비디오는 파일로 내려놓아 주세요.', { exact: true })).toHaveCount(0);

    const video = await makeDropVideo();
    const url = `data:video/webm;base64,${video.toString('base64')}`;
    await page.route(upload, (route) => route.fulfill({ json: { status: 'DONE', body: { url } } }), { times: 1 });
    try {
        await paragraphs.last().drop({ files: { name: 'drop.webm', mimeType: 'video/webm', buffer: video } });
        await expect(editor.locator('figure video source')).toHaveAttribute('src', url);
        await expect(uploading).toHaveCount(0);
    } finally {
        await page.unroute(upload);
    }

    const series = await (await page.request.get(`${origin}/v1/setting/series`)).json();
    const limitMb = series.body.contentUploadLimitMb;
    const oversizedBuffer = Buffer.alloc(limitMb * 1024 * 1024 + 1);
    let uploadRequests = 0;
    const countImageUploads = (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/image') uploadRequests++;
    };
    page.on('request', countImageUploads);
    try {
        await paragraphs.last().drop({
            files: { name: 'oversized.png', mimeType: 'image/png', buffer: oversizedBuffer }
        });
        await expect(
            page.getByText(`파일이 너무 커요. ${limitMb}MB 이하로 올려 주세요.`, { exact: true })
        ).toBeVisible();
        expect(uploadRequests).toBe(0);

        await paragraphs.last().drop({
            files: [
                { name: 'fits.png', mimeType: 'image/png', buffer: png },
                { name: 'oversized.png', mimeType: 'image/png', buffer: oversizedBuffer }
            ]
        });
        await expect(editor.locator('figure img[alt="fits.png"]')).toBeVisible();
        await expect(page.getByText(new RegExp(`oversized\\.png.*${limitMb}MB`))).toBeVisible();
        expect(uploadRequests).toBe(1);
    } finally {
        page.off('request', countImageUploads);
    }
};

const keepRejectedPublishInEditor = async () => {
    const body = 'This body must survive a rejected publish.';
    await open('/write');
    await page.getByPlaceholder('제목을 입력하세요').fill('Rejected publish');
    await page.locator('.ProseMirror').click();
    await page.keyboard.type(body);
    await page.getByRole('button', { name: /커버 이미지 추가/ }).click();
    const imageDialog = page.getByRole('dialog', { name: '커버 이미지 선택' });
    await imageDialog.locator('input[type=file]').setInputFiles({
        name: 'broken.png',
        mimeType: 'image/png',
        buffer: Buffer.from('not an image')
    });
    await imageDialog.getByRole('button', { name: '커버로 사용', exact: true }).click();
    await expect(imageDialog).toBeHidden();
    await page.locator('[data-tour=post-publish]').click();
    await page.getByRole('button', { name: '확인 후 발행' }).click();
    await expect(page.getByText('이미지 업로드에 실패했습니다.').first()).toBeVisible();
    await expect(page).toHaveURL(/\/write(?:\?|$)/);
    await expect(page.getByPlaceholder('제목을 입력하세요')).toHaveValue('Rejected publish');
    await expect(page.locator('.ProseMirror')).toContainText(body);
};

const checkTelegramDelivery = async () => {
    const statePath = process.env.BLEX_SMOKE_TELEGRAM_STATE;
    const state = async () => JSON.parse(await readFile(statePath, 'utf8'));
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    const headers = { origin, 'x-csrftoken': csrf };
    const configured = await page.request.put(`${origin}/v1/integration-settings`, {
        headers,
        data: { telegramEnabled: true, telegramBotToken: '123456:browser-smoke-only' }
    });
    expect((await configured.json()).status).toBe('DONE');
    const token = await page.request.post(`${origin}/v1/telegram/makeToken`, { headers });
    const connected = await page.request.post(`${origin}/v1/telegram/webHook`, {
        headers: { 'x-telegram-bot-api-secret-token': (await state()).webhookSecret },
        data: { message: { from: { id: 456 }, text: `/start ${(await token.json()).body.token}` } }
    });
    expect((await connected.json()).status).toBe('DONE');
    await writeFile(
        statePath,
        JSON.stringify({
            ...(await state()),
            delayMs: 250,
            sendBody: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked browser-smoke-only' }
        })
    );
    const before = (await state()).sendCount;
    await page.setViewportSize({ width: 1280, height: 1000 });
    await open('/settings/integration');
    await expect(page.getByRole('heading', { name: '최근 전송', exact: true })).toBeVisible();
    const action = page.getByRole('button', { name: '시험 알림 보내기', exact: true });
    await expect(action).toBeEnabled();
    const sent = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/v1/telegram/test' && response.request().method() === 'POST'
    );
    await action.focus();
    await action.press('Enter');
    await expect(page.getByRole('button', { name: '시험 알림 보내는 중…', exact: true })).toBeDisabled();
    const saved = await (await sent).json();
    expect(saved.body.delivery.failureKind).toBe('blocked');
    const feedback = page.getByRole('status').filter({ hasText: 'BLEX 봇의 차단' });
    await expect(feedback).toBeVisible();
    await expect(feedback).toBeFocused();
    await expect(page.getByRole('button', { name: /초 후 다시 시도/ })).toBeDisabled();
    for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 1000 });
        await page.reload({ waitUntil: 'networkidle' });
        await expect(feedback).toBeVisible();
        const status = await page.request.get(`${origin}/v1/setting/integration-telegram`);
        expect((await status.json()).body.delivery.lastAttemptAt).toBe(saved.body.delivery.lastAttemptAt);
        await open('/settings/notify');
        const summary = page.getByRole('heading', { name: '텔레그램 알림', exact: true }).locator('..');
        await expect(summary).toContainText('계정 연결됨');
        await expect(summary).toContainText('전송 실패');
        await page.getByRole('button', { name: '상태 확인', exact: true }).click();
        await expect(feedback).toBeVisible();
    }
    const after = await state();
    expect(after.sendCount).toBe(before + 1);
    expect(after.lastChat).toBe('456');
    await expect(page.locator('main')).not.toContainText('browser-smoke-only');
};

function telegramDeliveryChecks() {
    if (!process.env.BLEX_SMOKE_TELEGRAM_STATE) return [];
    return [['Telegram test failures survive reloads and read-only checks do not send', checkTelegramDelivery]];
}

try {
    for (const [name, step] of [
        ['first admin, typed before the setup form hydrates', createFirstAdmin],
        ['account menu and logout', logOutFromAccountMenu],
        ['login', logIn],
        ['saved footnote links work below the header after the post is edited', keepSavedFootnotes],
        [
            'account language follows the browser until explicitly changed, and search results follow it',
            chooseAccountLanguage
        ],
        ['a failed translation file recovers with one reload', recoverFromFailedCatalog],
        ['mobile menu', openMobileMenu],
        [
            'site menus, the theme, and header search keys answer before the header or the page hydrates',
            useSiteControlsBeforeHydration
        ],
        [
            'a post keeps its controls when code fails and restores the reply composer after sign-in',
            keepPostMarkupWhenItsCodeFails
        ],
        ['a post with an element named like an application global keeps in-app navigation', keepRoutingPastAuthoredIds],
        [
            'theme preference persists across public and settings pages and follows the system when cleared',
            keepThemePreferenceAcrossPages
        ],
        ['pages draw Pretendard from the pieces their text uses and keep it across moves', drawPretendardFromItsPieces],
        ['invalid screen data fails safely without interpreting names as HTML', rejectInvalidScreenData],
        ['a screen render error leaves the application working', isolateScreenRenderError],
        [
            'a screen or settings tab whose code fails to load says so in the page language and reloads',
            showScreenLoadFailures
        ],
        ['screens render in the application root and leave nothing behind', renderScreensInApplicationRoot],
        ["a screen opened after a fresh public page keeps its viewer's session cache", keepSessionCacheAfterPublicPage],
        [
            'signing out clears account caches and drafts while keeping visitor caches and recent searches',
            clearAccountDataOnSignOut
        ],
        ['the sign-up page keeps where to go next and its invitation', keepSignupDestination],
        ['signing in by email from the header dialog keeps the visitor on their page', returnFromHeaderSignIn],
        ['sign-in, recovery key, and sign-up validation follow the dialog language', localizeAuthDialogValidation],
        [
            'signing up from the header dialog keeps the destination and applies regional preferences',
            signUpFromHeaderDialog
        ],
        ['the sign-up page and dialog draw one hCaptcha widget once its API has loaded', drawHcaptchaOnceReady],
        ['back and forward return to each fragment the reader followed', returnToFragmentPositions],
        ['the code block copy button speaks the page language once its translations load', translateCodeCopyButton],
        ['pinned post selection supports arrow keys and resets after a search', selectPinnedPostWithKeyboard],
        [
            'notification toggles keep their saved values and the dialog closes by its translated name',
            keepNotificationTogglesOnSavedValues
        ],
        ['settings list separates native activation, keyboard reordering, and menus', useSettingsListWithKeyboard],
        ['tag input returns focus on Escape without stealing focus after blur', keepTagFocusWithUserAction],
        [
            'search focuses on explicit clearing and preserves history without grabbing focus',
            keepSearchFocusWithUserAction
        ],
        ['a settings tab shows its own title while its settings load', showSettingsTabTitleWhileItLoads],
        [
            'site notices keep their height while the home page hydrates and all show without its code',
            keepNoticesInPlaceWhileHomeHydrates
        ],
        ['editor', openEditor],
        [
            'editor autosave survives countdown rerenders and rejects a stale second tab without losing the first save',
            detectsStaleDraftAcrossTabs
        ],
        [
            'a failed draft load keeps the editor closed until the unchanged draft reloads',
            keepsDraftAfterFailedFirstLoad
        ],
        [
            'the editor reuses covers and preserves them through draft, publish, and recovery',
            () => checkEditorCoverReuse({ page, open, username: account.username })
        ],
        [
            'the editor reuses body images at the cursor and preserves them through undo, draft, publish, and editing',
            () => checkEditorBodyImageReuse({ page, open, username: account.username })
        ],
        ['the editor opens in the application and warns before unsaved edits leave it', warnBeforeLeavingEditor],
        ['hiding the tab while a post loads keeps its earlier edit backup', keepEditBackupWhileThePostLoads],
        ['a toast whose code fails to load leaves typed and unsaved work in place', keepUnsavedWorkWhenToastCodeFails],
        ['a toaster that throws leaves the page and the application working', isolateToasterRenderError],
        ['media keyboard controls keep focus and settings labels activate their controls', keepMediaControlFocus],
        [
            'editor file drops use the pointer position, insert video, and allow image reordering',
            dropAndMoveEditorMedia
        ],
        ['the image crop dialog uploads the region inside its frame', uploadTheFramedImageRegion],
        ['profile pictures reset to initials and remain reset after reload', resetProfilePicture],
        ['a long introduction on the author page unfolds after the page hydrates', unfoldAuthorIntroduction],
        ...editorPublishingChecks({ page, open, username: account.username, password: account.password }),
        ['rejected publish keeps the post', keepRejectedPublishInEditor],
        ...telegramDeliveryChecks()
    ]) {
        await step();
        console.log(`ok: ${name}`);
    }
    if (failures.length > 0) throw new Error(failures.join('\n'));
    console.log('Browser smoke test passed.');
} catch (error) {
    console.error(`Browser smoke test failed at ${page.url()}`);
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
} finally {
    await browser.close();
}
