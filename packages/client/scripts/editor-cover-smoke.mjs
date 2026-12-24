import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

export async function checkEditorCoverReuse({ page, open, username }) {
    const origin = new URL(page.url()).origin;
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    const headers = { origin, 'x-csrftoken': csrf };
    const image = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHElEQVQokWNoIBEwjGogAjAQowgZjGogBtA+lAAlhIAQFdpNuQAAAABJRU5ErkJggg==',
        'base64'
    );
    const upload = async (buffer, name) => {
        const response = await page.request.post(`${origin}/v1/image`, {
            headers,
            multipart: { image: { name, mimeType: 'image/png', buffer } }
        });
        const result = await response.json();
        assert.equal(result.status, 'DONE');
        return result.body.url;
    };
    const bodyUrl = await upload(image, 'library-body.png');
    const coverUrl = await upload(Buffer.concat([image, Buffer.from('cover fixture')]), 'library-cover.png');
    const otherCoverUrl = await upload(
        Buffer.concat([image, Buffer.from('other cover fixture')]),
        'library-cover-other.png'
    );
    assert.notEqual(bodyUrl, coverUrl);
    const sourceTitle = `Image library source ${Date.now()}`;
    const source = await page.request.post(`${origin}/v1/posts`, {
        headers,
        data: {
            title: sourceTitle,
            content: `<p>Image library source</p><img src="${bodyUrl}">`,
            coverImageUrl: coverUrl
        }
    });
    assert.equal((await source.json()).status, 'DONE');
    const alternateTitle = `${sourceTitle} alternate`;
    assert.equal(
        (
            await (
                await page.request.post(`${origin}/v1/posts`, {
                    headers,
                    data: {
                        title: alternateTitle,
                        content: '<p>Another cover source</p>',
                        coverImageUrl: otherCoverUrl
                    }
                })
            ).json()
        ).status,
        'DONE'
    );
    const { contentUploadLimitMb } = (await (await page.request.get(`${origin}/v1/setting/series`)).json()).body;
    const oversized = {
        name: 'oversized.png',
        mimeType: 'image/png',
        buffer: Buffer.alloc(contentUploadLimitMb * 1024 * 1024 + 1)
    };
    const rejectOversized = async (dialog, submit) => {
        await dialog.locator('input[type=file]').setInputFiles(oversized);
        await expect(dialog.getByRole('alert')).toHaveText(
            `파일이 너무 커요. ${contentUploadLimitMb}MB 이하로 올려 주세요.`
        );
        await expect(dialog.getByRole('button', { name: submit, exact: true })).toBeDisabled();
    };
    let uploadCount = 0;
    const countUpload = (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/image') uploadCount++;
    };
    try {
        await open('/write');
        const title = `Image library draft ${Date.now()}`;
        await page.getByPlaceholder('제목을 입력하세요').fill(title);
        const editor = page.locator('.ProseMirror');
        await editor.fill('Image library draft body');
        await editor.press('End');
        await editor.press('Enter');
        await editor.press('/');
        await page.getByRole('button', { name: '이미지 이미지 업로드', exact: true }).click();
        const bodyPicker = page.getByRole('dialog', { name: '이미지 추가', exact: true });
        await expect(bodyPicker.getByRole('tab', { name: '업로드', exact: true })).toHaveAttribute(
            'aria-selected',
            'true'
        );
        await rejectOversized(bodyPicker, '본문에 넣기');
        const fileChooserReady = page.waitForEvent('filechooser');
        await bodyPicker.getByRole('button', { name: '파일 선택', exact: true }).click();
        await (await fileChooserReady).setFiles({ name: 'body-direct.png', mimeType: 'image/png', buffer: image });
        await bodyPicker.getByRole('button', { name: '본문에 넣기', exact: true }).click();
        await expect(editor.locator('img')).toHaveAttribute('src', bodyUrl);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        page.on('request', countUpload);
        await page.getByRole('button', { name: /커버 이미지 추가/ }).click();
        const picker = page.getByRole('dialog');
        await expect(picker.getByRole('heading', { name: '커버 이미지 선택', exact: true })).toBeVisible();
        await expect(picker.getByRole('tab', { name: '업로드', exact: true })).toHaveAttribute('aria-selected', 'true');
        await rejectOversized(picker, '커버로 사용');
        await picker.getByRole('tab', { name: '업로드한 커버', exact: true }).click();
        await picker.getByRole('textbox', { name: '글 제목으로 커버 찾기' }).fill(sourceTitle);
        await expect(picker.locator(`img[src="${bodyUrl}.minify.webp"]`)).toHaveCount(0);
        const choice = picker.getByRole('button', { name: `${sourceTitle}의 이미지 선택`, exact: true });
        await choice.click();
        await picker.getByRole('button', { name: '커버로 사용', exact: true }).click();
        await expect(picker).toBeHidden();
        await expect(page.locator('[data-post-cover-picker]').first()).toBeFocused();
        const saved = page.waitForResponse(
            (response) =>
                /\/v1\/drafts(?:\/[^/]+)?$/.test(new URL(response.url()).pathname) &&
                ['POST', 'PUT'].includes(response.request().method())
        );
        await page.getByRole('button', { name: '임시 저장', exact: true }).click();
        const acknowledgement = await (await saved).json();
        assert.equal(acknowledgement.status, 'DONE');
        const draftSlug = acknowledgement.body.url;
        const draft = await page.request.get(`${origin}/v1/drafts/${draftSlug}`);
        assert.equal((await draft.json()).body.image, coverUrl);
        await page.reload({ waitUntil: 'networkidle' });
        await expect(editor.locator('img')).toHaveAttribute('src', bodyUrl);
        await expect(page.locator('form article > section').first().locator('img')).toHaveAttribute('src', coverUrl);
        await page.locator('[data-tour=post-publish]').click();
        await page.getByRole('button', { name: '확인 후 발행' }).click();
        await page.waitForURL((url) => url.pathname.startsWith(`/@${username}/`) && !url.pathname.endsWith('/edit'));
        await expect(page.locator('img[itemprop=image]')).toHaveAttribute('src', coverUrl);
        const publicPath = new URL(page.url()).pathname;
        await open(`${publicPath}/edit`);
        const replace = page.getByRole('button', { name: '교체', exact: true });
        await replace.click();
        await picker.getByRole('tab', { name: '업로드한 커버', exact: true }).click();
        await picker.getByRole('textbox', { name: '글 제목으로 커버 찾기' }).fill(alternateTitle);
        await picker.getByRole('button', { name: `${alternateTitle}의 이미지 선택`, exact: true }).click();
        await picker.getByRole('button', { name: '커버로 사용', exact: true }).click();
        await expect
            .poll(() =>
                page.evaluate(
                    (otherCoverUrl) =>
                        Object.entries(localStorage).some(
                            ([key, value]) =>
                                key.startsWith('blex:post-edit-recovery:') &&
                                JSON.parse(value).snapshot?.coverImageUrl === otherCoverUrl
                        ),
                    otherCoverUrl
                )
            )
            .toBe(true);
        await page.reload({ waitUntil: 'networkidle' });
        const recovery = page.locator('[data-post-edit-recovery]');
        await expect(recovery).toBeVisible();
        await recovery.getByRole('button', { name: '복구', exact: true }).click();
        await expect(page.locator('form article > section').first().locator('img')).toHaveAttribute(
            'src',
            otherCoverUrl
        );
        await page.locator('[data-tour=post-publish]').click();
        await page.waitForURL((url) => url.pathname === publicPath);
        await expect(page.locator('img[itemprop=image]')).toHaveAttribute('src', otherCoverUrl);
        assert.equal(uploadCount, 0);
        for (const removeFirst of [false, true]) {
            await open(`${publicPath}/edit`);
            await page.evaluate(() => {
                FileReader.prototype.readAsDataURL = () => {
                    window.coverPreviewPending = true;
                };
            });
            if (removeFirst) await page.getByRole('button', { name: '커버 이미지 삭제', exact: true }).click();
            await page.locator('[data-post-cover-picker]').first().click();
            await picker.locator('input[type=file]').setInputFiles({
                name: 'replacement.png',
                mimeType: 'image/png',
                buffer: removeFirst
                    ? Buffer.concat([image, Buffer.from('other cover fixture')])
                    : Buffer.concat([image, Buffer.from('cover fixture')])
            });
            await picker.getByRole('button', { name: '커버로 사용', exact: true }).click();
            await expect.poll(() => page.evaluate(() => window.coverPreviewPending)).toBe(true);
            await page.locator('[data-tour=post-publish]').click();
            await page.waitForURL((url) => url.pathname === publicPath, { timeout: 5000 });
            await expect(page.locator('img[itemprop=image]')).toHaveAttribute(
                'src',
                removeFirst ? otherCoverUrl : coverUrl
            );
        }
    } finally {
        page.off('request', countUpload);
    }
}

export async function checkEditorBodyImageReuse({ page, open, username }) {
    const origin = new URL(page.url()).origin;
    const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
    const headers = { origin, 'x-csrftoken': csrf };
    const image = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHElEQVQokWNoIBEwjGogAjAQowgZjGogBtA+lAAlhIAQFdpNuQAAAABJRU5ErkJggg==',
        'base64'
    );
    const upload = async (buffer, name) => {
        const response = await page.request.post(`${origin}/v1/image`, {
            headers,
            multipart: { image: { name, mimeType: 'image/png', buffer } }
        });
        const result = await response.json();
        assert.equal(result.status, 'DONE');
        return result.body.url;
    };
    const bodyUrl = await upload(image, 'reused-body.png');
    const coverUrl = await upload(Buffer.concat([image, Buffer.from('body reuse cover')]), 'reused-cover.png');
    const sourceTitle = `Body reuse source ${Date.now()}`;
    const source = await page.request.post(`${origin}/v1/posts`, {
        headers,
        data: {
            title: sourceTitle,
            content: `<p>Source body</p><img src="${bodyUrl}">`,
            coverImageUrl: coverUrl
        }
    });
    assert.equal((await source.json()).status, 'DONE');
    const draftSourceTitle = `Same body photo ${Date.now()}`;
    assert.equal(
        (
            await (
                await page.request.post(`${origin}/v1/drafts`, {
                    headers,
                    data: {
                        title: draftSourceTitle,
                        content: `<img src="${bodyUrl}">`
                    }
                })
            ).json()
        ).status,
        'DONE'
    );
    let uploads = 0;
    const countUpload = (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/v1/image') uploads++;
    };
    page.on('request', countUpload);
    const editor = page.locator('.ProseMirror');
    const picker = page.getByRole('dialog', { name: '이미지 추가', exact: true });
    const openPicker = async () => {
        await editor.press('/');
        await page.getByRole('button', { name: '이미지 이미지 업로드', exact: true }).click();
        await expect(picker).toBeVisible();
    };
    try {
        await open('/write');
        const title = `Reused body draft ${Date.now()}`;
        await page.getByPlaceholder('제목을 입력하세요').fill(title);
        await editor.fill('Before marker');
        await editor.press('Enter');
        await editor.press('Enter');
        await editor.pressSequentially('After marker');
        await editor.locator('p').first().click();
        await editor.press('End');
        await editor.press('Space');
        await openPicker();
        await page.keyboard.press('Escape');
        await expect(editor).toBeFocused();
        await openPicker();
        let preparing = true;
        const pending = async (route) => {
            if (preparing) {
                preparing = false;
                return route.fulfill({
                    status: 503,
                    contentType: 'application/json',
                    body: JSON.stringify({ status: 'ERROR', errorCode: 'error:image_library_preparing' })
                });
            }
            return route.continue();
        };
        await page.route('**/v1/images/posts?**', pending);
        try {
            await picker.getByRole('tab', { name: '사용한 이미지', exact: true }).click();
            await expect(picker.getByRole('heading', { name: '이미지 목록 준비 중', exact: true })).toBeVisible();
            await expect(picker.getByRole('heading', { name: '이미지 목록 준비 중', exact: true })).toHaveCount(0, {
                timeout: 8000
            });
        } finally {
            await page.unroute('**/v1/images/posts?**', pending);
        }
        const search = picker.getByRole('textbox', { name: '글 제목으로 이미지 찾기', exact: true });
        await search.fill(draftSourceTitle);
        await expect(picker.locator('ul button')).toHaveCount(1);
        await expect(picker.locator(`img[src="${bodyUrl}.minify.webp"]`)).toBeVisible();
        await search.fill(sourceTitle);
        await expect(picker.locator('ul button')).toHaveCount(2);
        await picker
            .locator('ul button')
            .filter({ has: page.locator(`img[src="${bodyUrl}.minify.webp"]`) })
            .click();
        await picker
            .locator('ul button')
            .filter({ has: page.locator(`img[src="${coverUrl}.minify.webp"]`) })
            .click();
        await expect(picker.getByText('2장 선택됨', { exact: true })).toBeVisible();
        await picker.getByRole('button', { name: '본문에 넣기', exact: true }).click();
        await expect(editor).toBeFocused();
        await expect(editor.locator('img')).toHaveCount(2);
        const content = await page.locator('input[name=contentHtml]').inputValue();
        assert.ok(content.indexOf('Before marker') < content.indexOf(bodyUrl));
        assert.ok(content.indexOf(bodyUrl) < content.indexOf(coverUrl));
        assert.ok(content.indexOf(coverUrl) < content.indexOf('After marker'));
        await editor.press('ControlOrMeta+z');
        await expect(editor.locator('img')).toHaveCount(0);
        await expect(editor).toContainText('Before marker');
        await expect(editor).toContainText('After marker');
        await editor.press('ControlOrMeta+Shift+z');
        await expect(editor.locator('img')).toHaveCount(2);
        const saved = page.waitForResponse(
            (response) =>
                /\/v1\/drafts(?:\/[^/]+)?$/.test(new URL(response.url()).pathname) &&
                ['POST', 'PUT'].includes(response.request().method())
        );
        await page.getByRole('button', { name: '임시 저장', exact: true }).click();
        assert.equal((await (await saved).json()).status, 'DONE');
        await page.reload({ waitUntil: 'networkidle' });
        await expect(editor.locator(`img[src="${bodyUrl}"]`)).toBeVisible();
        await expect(editor.locator(`img[src="${coverUrl}"]`)).toBeVisible();
        await expect(editor).toContainText('After marker');
        await page.locator('[data-tour=post-publish]').click();
        await page.getByRole('button', { name: '확인 후 발행', exact: true }).click();
        await page.waitForURL((url) => url.pathname.startsWith(`/@${username}/`) && !url.pathname.endsWith('/edit'));
        const publicPath = new URL(page.url()).pathname;
        await expect(page.locator('.blog-post-content').locator(`img[src="${bodyUrl}"]`)).toBeVisible();
        await expect(page.locator('.blog-post-content').locator(`img[src="${coverUrl}"]`)).toBeVisible();
        await open(`${publicPath}/edit`);
        await expect(editor.locator('img')).toHaveCount(2);
        await editor.press('ControlOrMeta+End');
        await editor.pressSequentially(' Edited reused body');
        await page.locator('[data-tour=post-publish]').click();
        await page.waitForURL((url) => url.pathname === publicPath);
        await expect(page.locator('.blog-post-content')).toContainText('Edited reused body');
        assert.equal(uploads, 0);
        await open(`${publicPath}/edit`);
        await editor.press('ControlOrMeta+End');
        await editor.evaluate((element, data) => {
            const transfer = new DataTransfer();
            transfer.items.add(
                new File([Uint8Array.from(atob(data), (character) => character.charCodeAt(0))], 'pasted.png', {
                    type: 'image/png'
                })
            );
            element.dispatchEvent(
                new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
            );
        }, image.toString('base64'));
        await expect(editor.locator('img')).toHaveCount(3);
        assert.equal(uploads, 1);
        await page.locator('[data-tour=post-publish]').click();
        await page.waitForURL((url) => url.pathname === publicPath);
    } finally {
        page.off('request', countUpload);
    }
}
