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
        const fileChooserReady = page.waitForEvent('filechooser');
        await page.getByRole('button', { name: '이미지 이미지 업로드', exact: true }).click();
        await (await fileChooserReady).setFiles({ name: 'body-direct.png', mimeType: 'image/png', buffer: image });
        await expect(editor.locator('img')).toHaveAttribute('src', bodyUrl);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        page.on('request', countUpload);
        await page.getByRole('button', { name: /커버 이미지 추가/ }).click();
        const picker = page.getByRole('dialog');
        await expect(picker.getByRole('heading', { name: '커버 이미지 선택', exact: true })).toBeVisible();
        await expect(picker.getByRole('tab', { name: '업로드', exact: true })).toHaveAttribute('aria-selected', 'true');
        await picker.getByRole('tab', { name: '업로드한 커버', exact: true }).click();
        await picker.getByRole('textbox', { name: '글 제목으로 커버 찾기' }).fill(sourceTitle);
        await expect(picker.locator(`img[src="${bodyUrl}"]`)).toHaveCount(0);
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
