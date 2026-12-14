import assert from 'node:assert/strict';
import { expect } from '@playwright/test';

export async function checkHangulTagInput(page, input) {
    await input.dispatchEvent('compositionstart', { data: '션' });
    await input.fill('패션');
    await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: true });
    await expect(input).toHaveValue('패션');
    await expect(page.getByRole('button', { name: /패션.*태그/ })).toHaveCount(0);
    await input.dispatchEvent('compositionend', { data: '션' });
    await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: false });
    await expect(input).toHaveValue('패션');
    await input.press('Enter');
    const tag = page.getByRole('button', { name: /패션.*태그/ });
    await expect(tag).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^션.*태그/ })).toHaveCount(0);
    await expect(input).toHaveValue('');
    await expect(input).toBeFocused();
}

const image = {
    name: 'writing-journey.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHElEQVQokWNoIBEwjGogAjAQowgZjGogBtA+lAAlhIAQFdpNuQAAAABJRU5ErkJggg==',
        'base64'
    )
};

export function editorPublishingChecks({ page, open, username, password }) {
    const title = `Writing journey ${Date.now()}`;
    const subtitle = '저장한 부제도 그대로 유지되어야 합니다.';
    const body = '임시 저장부터 발행까지 이 본문과 이미지가 보존되어야 합니다. 😀';
    const editedTitle = `${title} updated`;
    const addedText = '새로고침 후 복구한 수정 내용도 저장되어야 합니다.';
    const paragraphs = [body];
    const longCode = `const writingJourney = [${Array.from({ length: 24 }, (_, index) => `'line-${index}'`).join(', ')}];`;
    const editor = page.locator('.ProseMirror');
    let postPath;
    let imageSrc;
    let coverSrc;

    const assertFormatting = async (content) => {
        await expect(content.locator('aside.post-callout')).toHaveAttribute('data-callout', 'danger');
        await expect(content.locator('mark')).toHaveCSS('background-color', 'rgb(220, 252, 231)');
        await expect(content.locator('span[style*="--post-text-purple"]')).toHaveCSS('color', 'rgb(107, 33, 168)');
    };

    const codeBlockBox = (content) =>
        content.locator('pre').evaluate((element) => ({
            height: Math.round(element.getBoundingClientRect().height),
            scrollWidth: element.scrollWidth
        }));

    const assertEditorContent = async (expectedTitle, edited = false) => {
        await expect(page.getByPlaceholder('제목을 입력하세요')).toHaveValue(expectedTitle);
        await expect(page.locator('input[name=subtitle]')).toHaveValue(subtitle);
        for (const paragraph of paragraphs) await expect(editor).toContainText(paragraph);
        if (edited) await expect(editor).toContainText(addedText);
        await expect(editor.getByRole('checkbox', { name: /Review/ })).toBeChecked();
        await expect(editor.getByRole('checkbox', { name: /Review/ })).toHaveCSS('appearance', 'none');
        await expect(editor.locator('aside.post-callout')).toContainText('참고 박스 본문');
        await assertFormatting(editor);
        await expect(editor.locator('details')).toContainText('접기 본문');
        await expect(editor.locator('img')).toHaveAttribute('src', imageSrc);
    };

    const assertPublishedContent = async (expectedTitle, edited = false) => {
        await expect(page.getByRole('heading', { name: expectedTitle, exact: true })).toBeVisible();
        const content = page.locator('.blog-post-content');
        for (const paragraph of paragraphs) await expect(content).toContainText(paragraph);
        if (edited) await expect(content).toContainText(addedText);
        await expect(content.locator('aside.post-callout')).toContainText('참고 박스 본문');
        await expect(content.locator('.callout-type-trigger')).toHaveCount(0);
        await assertFormatting(content);
        await expect(content.locator('details')).toContainText('접기 본문');
        await expect(content.locator('li[data-checked=true]')).toContainText('Review');
        await expect(content.locator('img')).toHaveAttribute('src', imageSrc);
        await expect.poll(() => content.locator('img').evaluate((element) => element.naturalWidth)).toBeGreaterThan(0);
        const cover = page.locator('img[itemprop=image]');
        await expect(cover).toBeVisible();
        coverSrc ??= await cover.getAttribute('src');
        assert.ok(coverSrc);
        await expect(cover).toHaveAttribute('src', coverSrc);
        await expect.poll(() => cover.evaluate((element) => element.naturalWidth)).toBeGreaterThan(0);
    };

    const saveAndReloadDraft = async () => {
        await page.setViewportSize({ width: 375, height: 812 });
        await open('/write');
        await page.getByPlaceholder('제목을 입력하세요').fill(title);
        await page.locator('input[name=subtitle]').fill(subtitle);
        const origin = new URL(page.url()).origin;
        const csrf = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
        assert.ok(csrf);
        const template = await page.request.post(`${origin}/v1/forms`, {
            headers: { origin, 'x-csrftoken': csrf },
            data: { title: 'Writing test', content: `${body}\n\n- [ ] Review\n\n\`\`\`js\n${longCode}\n\`\`\`\n\nEnd` }
        });
        assert.equal((await template.json()).status, 'DONE');
        await page.getByRole('button', { name: '서식으로 시작' }).click();
        await page.getByRole('button', { name: /Writing test/ }).click();
        await editor.getByRole('checkbox', { name: /Review/ }).check();
        await expect(editor.getByRole('checkbox', { name: /Review/ })).toBeChecked();
        for (const [command, selector] of [
            ['참고 박스', 'aside.post-callout'],
            ['접기', 'details']
        ]) {
            await editor.getByText('End', { exact: true }).click();
            await page.keyboard.press('End');
            await page.keyboard.press('Enter');
            await page.keyboard.press('/');
            await page.getByRole('button', { name: new RegExp('^' + command) }).click();
            await expect(editor.locator(selector)).toBeVisible();
            await editor.locator(selector).locator('p').first().click();
            await page.keyboard.insertText(command + ' 본문');
            await expect(editor.locator(selector)).toContainText(command + ' 본문');
        }
        await editor.getByRole('combobox', { name: '박스 유형: 참고' }).selectOption('warning');
        await expect(editor.locator('aside.post-callout')).toHaveAttribute('data-callout', 'warning');
        await editor.getByRole('combobox', { name: '박스 유형: 주의' }).selectOption('danger');

        const paragraph = editor.getByText(body, { exact: true });
        await paragraph.click();
        await paragraph.evaluate((element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        });
        await page.getByRole('button', { name: '형광펜', exact: true }).click();
        const highlight = page.getByRole('group', { name: '형광펜 색상' });
        await expect(highlight.getByRole('button', { name: '파랑' })).toBeVisible();
        await highlight.getByRole('button', { name: '초록' }).click();
        await page.getByRole('button', { name: '글자색', exact: true }).click();
        await page.getByRole('group', { name: '글자색' }).getByRole('button', { name: '보라' }).click();
        await assertFormatting(editor);

        const end = editor.getByText('End', { exact: true });
        await end.click();
        await expect
            .poll(() =>
                editor.evaluate((element) => {
                    const { selection } = element.editor.state;
                    return selection.empty && selection.$from.parent.textContent === 'End';
                })
            )
            .toBe(true);
        await page.keyboard.press('End');
        await page.keyboard.press('Enter');
        await page.locator('input[type=file][multiple][accept*="image/"]').setInputFiles(image);
        await expect(editor.locator('img')).toBeVisible();
        imageSrc = await editor.locator('img').getAttribute('src');
        assert.ok(imageSrc);
        await page.getByRole('button', { name: /커버 이미지 추가/ }).click();
        const imageDialog = page.getByRole('dialog', { name: '커버 이미지 선택' });
        await imageDialog.locator('input[type=file]').setInputFiles(image);
        await imageDialog.getByRole('button', { name: '커버로 사용', exact: true }).click();
        await expect(imageDialog).toBeHidden();

        await expect(editor.locator('aside.post-callout')).toContainText('참고 박스 본문');
        const save = page.getByRole('button', { name: '임시 저장', exact: true });
        await expect(save).toBeEnabled();
        const response = page.waitForResponse(
            (result) =>
                /^\/v1\/drafts(?:\/[^/]+)?$/.test(new URL(result.url()).pathname) &&
                ['POST', 'PUT'].includes(result.request().method())
        );
        await save.click();
        const saved = await (await response).json();
        assert.equal(saved.status, 'DONE');
        await expect(page.getByText('임시 저장되었습니다.', { exact: true })).toBeVisible();
        await expect(page).toHaveURL((url) => url.searchParams.get('draft') === saved.body.url);
        postPath = `/@${encodeURIComponent(username)}/${encodeURIComponent(saved.body.url)}`;

        await page.reload({ waitUntil: 'networkidle' });
        await assertEditorContent(title);
        await page.getByRole('button', { name: '임시 포스트', exact: true }).click();
        const drafts = page.getByRole('dialog', { name: '임시 포스트' });
        await expect(drafts.getByText(title, { exact: true })).toBeVisible();
        await drafts.getByRole('button', { name: '닫기' }).click();
        await page.getByRole('button', { name: '포스트 미리보기', exact: true }).click();
        const preview = page.getByRole('dialog');
        await preview.getByRole('button', { name: '모바일', exact: true }).click();
        const previewFrame = preview.frameLocator('iframe');
        await expect(previewFrame.locator('li[data-checked=true]')).toContainText('Review');
        await assertFormatting(previewFrame.locator('.blog-post-content'));
        await preview.getByRole('button', { name: '미리보기 닫기' }).click();
    };

    const saveWhileTyping = async () => {
        const autosavedText = '자동 저장으로 남겨야 하는 문장입니다.';
        const latestText = '앞선 저장을 기다리는 동안 추가한 내용도 남아야 합니다.';
        const draftPath = `/v1/drafts/${new URL(page.url()).searchParams.get('draft')}`;
        const draftRequest = (url) => url.pathname === draftPath;
        const { promise: released, resolve: release } = Promise.withResolvers();
        let waiting = false;
        await page.route(draftRequest, async (route) => {
            if (!waiting && route.request().method() === 'PUT') {
                waiting = true;
                await released;
            }
            await route.continue();
        });
        try {
            await editor.press('ControlOrMeta+End');
            await page.keyboard.press('Enter');
            await page.keyboard.insertText(autosavedText);
            await expect.poll(() => waiting, { timeout: 10000 }).toBe(true);
            await page.keyboard.press('Enter');
            await page.keyboard.insertText(latestText);
            const saved = page.waitForResponse(
                (response) =>
                    new URL(response.url()).pathname === draftPath &&
                    response.request().method() === 'PUT' &&
                    response.request().postData()?.includes(latestText),
                { timeout: 15000 }
            );
            release();
            assert.equal((await (await saved).json()).status, 'DONE');
            paragraphs.push(autosavedText, latestText);
            await page.reload({ waitUntil: 'networkidle' });
            await assertEditorContent(title);
        } finally {
            release();
            await page.unroute(draftRequest);
        }
    };

    const publishSavedDraft = async () => {
        await page.locator('[data-tour=post-publish]').click();
        await page.getByRole('button', { name: '확인 후 발행', exact: true }).click();
        await page.waitForURL((url) => url.pathname === postPath);
        await assertPublishedContent(title);

        await open('/settings/posts');
        await expect(page.getByRole('link', { name: new RegExp(title) })).toBeVisible();
    };

    const recoverAndUpdatePost = async () => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await open(`${postPath}/edit`);
        await assertEditorContent(title);
        await page.getByRole('button', { name: '게시 설정', exact: true }).click();
        const settings = page.getByRole('dialog', { name: '게시 설정' });
        await expect(
            settings.getByText('발행했거나 예약한 포스트의 주소는 바꿀 수 없어요.', { exact: true })
        ).toBeVisible();
        await settings.getByRole('button', { name: '닫기', exact: true }).click();
        const editorCodeBlock = await codeBlockBox(editor);
        assert.ok(editorCodeBlock.scrollWidth > 0);
        await page.getByPlaceholder('제목을 입력하세요').fill(editedTitle);
        await editor.press('ControlOrMeta+End');
        await page.keyboard.press('Enter');
        await page.keyboard.insertText(addedText);
        await page.reload({ waitUntil: 'networkidle' });

        const recovery = page.locator('[data-post-edit-recovery]');
        await expect(recovery).toBeVisible();
        await expect(page.getByPlaceholder('제목을 입력하세요')).toHaveValue(title);
        const original = await page.request.get(new URL(postPath, page.url()).href);
        assert.ok(original.ok());
        assert.ok(!(await original.text()).includes(addedText), 'Unsaved edits changed the published post');
        await recovery.getByRole('button', { name: '복구', exact: true }).click();
        await assertEditorContent(editedTitle, true);
        await page.locator('[data-tour=post-publish]').click();
        await page.waitForURL((url) => url.pathname === postPath);
        await assertPublishedContent(editedTitle, true);
        assert.deepEqual(
            await codeBlockBox(page.locator('.blog-post-content')),
            editorCodeBlock,
            'The code block has a different size in the editor and on the published post'
        );

        await open(`${postPath}/edit`);
        await assertEditorContent(editedTitle, true);
        await expect(recovery).toHaveCount(0);

        const pendingCoverText = 'The text is backed up while the selected cover stays on this device.';
        const pendingCoverFile = {
            name: 'pending-cover.png',
            mimeType: 'image/png',
            buffer: Buffer.concat([image.buffer, Buffer.from('pending cover')])
        };
        await page.locator('[data-post-cover-picker]').first().click();
        const coverDialog = page.getByRole('dialog', { name: '커버 이미지 선택', exact: true });
        await coverDialog.locator('input[type=file]').setInputFiles(pendingCoverFile);
        await coverDialog.getByRole('button', { name: '커버로 사용', exact: true }).click();
        const autosave = page.locator('[data-tour=post-autosave]');
        await expect(autosave).toContainText('바뀐 내용 있음');
        const recoveryPrefix = `blex:post-edit-recovery:v1:${encodeURIComponent(username)}:`;
        const readRecoverySnapshot = () =>
            page.evaluate((prefix) => {
                const entry = Object.entries(localStorage).find(([key]) => key.startsWith(prefix));
                return entry ? JSON.parse(entry[1]).snapshot : null;
            }, recoveryPrefix);
        assert.equal(await readRecoverySnapshot(), null);
        await editor.press('ControlOrMeta+End');
        await page.keyboard.press('Enter');
        await page.keyboard.insertText(pendingCoverText);
        await expect(autosave).toContainText('새 커버만 보관 안 됨');
        const recoverySnapshot = await readRecoverySnapshot();
        assert.equal(recoverySnapshot?.coverFilePending, true);
        assert.equal(recoverySnapshot?.coverImageUrl, undefined);

        await page.reload({ waitUntil: 'networkidle' });
        await expect(recovery).toBeVisible();
        await recovery.getByRole('button', { name: '복구', exact: true }).click();
        await expect(editor).toContainText(pendingCoverText);
        await expect(
            page.getByText('수정 내용은 복구했습니다. 새 커버는 다시 골라 주세요.', { exact: true })
        ).toBeVisible();
        await expect(page.locator('form article > section').first().locator('img')).toHaveAttribute('src', coverSrc);

        await page.locator('[data-post-cover-picker]').first().click();
        const reselectedCoverDialog = page.getByRole('dialog', { name: '커버 이미지 선택', exact: true });
        await reselectedCoverDialog.locator('input[type=file]').setInputFiles(pendingCoverFile);
        await reselectedCoverDialog.getByRole('button', { name: '커버로 사용', exact: true }).click();
        await page.locator('[data-tour=post-publish]').click();
        await page.waitForURL((url) => url.pathname === postPath);
        await expect(page.locator('.blog-post-content')).toContainText(pendingCoverText);
        coverSrc = await page.locator('img[itemprop=image]').getAttribute('src');
        await assertPublishedContent(editedTitle, true);
    };

    const trashAndRestorePost = async () => {
        await page.setViewportSize({ width: 375, height: 812 });
        await open('/settings/posts');
        await page.getByRole('button', { name: `${editedTitle} 포스트 메뉴 열기`, exact: true }).click();
        await page.getByRole('menuitem', { name: '휴지통으로 이동', exact: true }).click();
        await page.getByRole('dialog').getByRole('button', { name: '휴지통으로 이동', exact: true }).click();
        await expect(page.getByRole('link', { name: new RegExp(editedTitle) })).toHaveCount(0);

        await open('/settings/posts?tab=trash');
        await page.getByRole('button', { name: `${editedTitle} 휴지통 메뉴 열기`, exact: true }).click();
        await page.getByRole('menuitem', { name: '복원', exact: true }).click();
        await page
            .getByRole('dialog', { name: '포스트 복원' })
            .getByRole('button', { name: '복원', exact: true })
            .click();
        await expect(page.getByRole('heading', { name: editedTitle, exact: true })).toHaveCount(0);
        await open('/settings/posts');
        await expect(page.getByRole('link', { name: new RegExp(editedTitle) })).toBeVisible();
        await open(postPath);
        await assertPublishedContent(editedTitle, true);
    };

    const keepFailureFeedback = async () => {
        const origin = new URL(page.url()).origin;
        let publishedPath;
        let publishedTitle;
        for (const width of [375, 1280]) {
            await page.setViewportSize({ width, height: 900 });
            await open('/write');
            const title = `Save feedback ${width} ${Date.now()}`;
            const content = Array.from(
                { length: 16 },
                (_, index) => `Keep paragraph ${index} after a failed save.`
            ).join('\n\n');
            const drafts = /\/v1\/drafts(?:\/[^/?]+)?$/;
            await page.route(drafts, (route) =>
                ['POST', 'PUT'].includes(route.request().method()) ? route.abort('connectionrefused') : route.continue()
            );
            const details = page.getByRole('region', { name: '저장 오류 안내', exact: true });
            try {
                await page.getByPlaceholder('제목을 입력하세요').fill(title);
                await editor.fill(content);
                await expect(details).toBeVisible({ timeout: 10000 });
                await expect(details).toContainText('서버에 연결하지 못했습니다.');
                await expect(editor).toBeFocused();
                await editor.press('ControlOrMeta+End');
                await expect(details).toBeInViewport();
                await details.getByRole('button', { name: '저장 오류 안내 접기', exact: true }).click();
                const failure = page.getByRole('button', { name: '저장 실패', exact: true });
                await expect(failure).toBeVisible();
                await expect(failure).toBeFocused();
                await failure.press('Enter');
                await expect(details).toBeVisible();
                await details.getByRole('button', { name: '저장 오류 안내 접기', exact: true }).focus();
                await page.keyboard.press('Escape');
                await expect(failure).toBeFocused();
            } finally {
                await page.unroute(drafts);
            }
            await page.getByRole('button', { name: '저장 실패', exact: true }).click();
            await details.getByRole('button', { name: '다시 저장', exact: true }).click();
            await expect(details).toHaveCount(0);
            const saved = page.locator('[data-tour=post-autosave] time[data-server-saved]');
            await expect(saved).toBeVisible();
            const savedAt = await saved.getAttribute('datetime');
            assert.ok(Number.isFinite(Date.parse(savedAt)));
            await page.reload({ waitUntil: 'networkidle' });
            await expect(saved).toHaveAttribute('datetime', savedAt);
            await expect(page.getByPlaceholder('제목을 입력하세요')).toHaveValue(title);
            await expect(editor).toContainText('Keep paragraph 15');
            const rejection = '발행 서버가 잠시 응답하지 않습니다. 다시 시도해 주세요.';
            await page.route('**/v1/posts', (route) =>
                route.fulfill({ status: 503, json: { status: 'ERROR', errorMessage: rejection } })
            );
            try {
                await page.locator('[data-tour=post-publish]').click();
                await page.getByRole('button', { name: '확인 후 발행', exact: true }).click();
                await expect(details).toBeVisible();
                await expect(details).toContainText(rejection);
                await expect(page.getByPlaceholder('제목을 입력하세요')).toHaveValue(title);
                await expect(editor).toContainText('Keep paragraph 15');
            } finally {
                await page.unroute('**/v1/posts');
            }
            await details.getByRole('button', { name: '다시 발행', exact: true }).click();
            await page.getByRole('button', { name: '확인 후 발행', exact: true }).click();
            await page.waitForURL((url) => url.pathname.startsWith(`/@${username}/`));
            publishedPath = new URL(page.url()).pathname;
            publishedTitle = title;
            await expect(page.locator('.blog-post-content')).toContainText('Keep paragraph 15');
        }

        await open(`${publishedPath}/edit`);
        const endpoint = `${origin}/v1/users/@${username}/posts/${publishedPath.split('/').at(-1)}`;
        const restoreStorage = await page.evaluateHandle(() => {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (key.startsWith('blex:post-edit-recovery:'))
                    throw new DOMException('Storage is full', 'QuotaExceededError');
                return original.call(this, key, value);
            };
            return () => {
                Storage.prototype.setItem = original;
            };
        });
        const details = page.getByRole('region', { name: '저장 오류 안내', exact: true });
        try {
            await page.getByPlaceholder('제목을 입력하세요').fill(`${publishedTitle} edited`);
            await expect(details).toContainText('페이지를 닫으면 수정 내용이 사라질 수 있습니다.');
            const original = await page.request.get(`${endpoint}?mode=view`);
            assert.equal((await original.json()).body.title, publishedTitle);
        } finally {
            await restoreStorage.evaluate((restore) => restore());
            await restoreStorage.dispose();
        }
        await details.getByRole('button', { name: '다시 보관', exact: true }).click();
        await expect(details).toHaveCount(0);
        await expect(page.locator('[data-tour=post-autosave]')).toContainText('이 브라우저에만 보관됨');
        const rejection = '수정 요청을 처리하지 못했습니다. 다시 시도해 주세요.';
        await page.route(endpoint, (route) =>
            route.request().method() === 'POST'
                ? route.fulfill({ status: 400, json: { status: 'ERROR', errorMessage: rejection } })
                : route.continue()
        );
        try {
            await page.locator('[data-tour=post-publish]').click();
            await expect(details).toContainText(rejection);
            await expect(page.getByPlaceholder('제목을 입력하세요')).toHaveValue(`${publishedTitle} edited`);
        } finally {
            await page.unroute(endpoint);
        }
        await details.getByRole('button', { name: '다시 저장', exact: true }).click();
        await page.waitForURL(`${origin}${publishedPath}`);
        await expect(page.getByRole('heading', { name: `${publishedTitle} edited`, exact: true })).toBeVisible();
    };

    const writeAfterSessionRefresh = async () => {
        const origin = new URL(page.url()).origin;
        const title = `Session refresh ${Date.now()}`;
        const body = 'Drafts and publishing keep the content after another sign-in.';
        const updatedTitle = `${title} updated`;
        const refreshSession = async () => {
            const before = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
            assert.ok(before);
            const response = await page.request.post(`${origin}/v1/login`, {
                headers: { origin, 'x-csrftoken': before },
                data: { username, password }
            });
            assert.equal((await response.json()).status, 'DONE');
            const after = (await page.context().cookies()).find((cookie) => cookie.name === 'csrftoken')?.value;
            assert.ok(after);
            assert.notEqual(after, before);
            await expect(page.locator('[name=csrfmiddlewaretoken]').first()).toHaveValue(before);
        };
        await page.setViewportSize({ width: 1280, height: 900 });
        await open('/write');
        await page.getByPlaceholder('제목을 입력하세요').fill(title);
        await editor.click();
        await page.keyboard.insertText(body);
        await refreshSession();
        const savedResponse = page.waitForResponse(
            (response) =>
                /^\/v1\/drafts(?:\/[^/]+)?$/.test(new URL(response.url()).pathname) &&
                ['POST', 'PUT'].includes(response.request().method())
        );
        await page.getByRole('button', { name: '임시 저장', exact: true }).click();
        const saved = await savedResponse;
        assert.equal(saved.status(), 200);
        assert.equal((await saved.json()).status, 'DONE');
        await expect(page).toHaveURL((url) => Boolean(url.searchParams.get('draft')));
        await page.reload({ waitUntil: 'networkidle' });
        await expect(page.getByPlaceholder('제목을 입력하세요')).toHaveValue(title);
        await expect(editor).toContainText(body);
        await refreshSession();
        const publishedResponse = page.waitForResponse(
            (response) => new URL(response.url()).pathname === '/v1/posts' && response.request().method() === 'POST'
        );
        await page.locator('[data-tour=post-publish]').click();
        await page.getByRole('button', { name: '확인 후 발행', exact: true }).click();
        const published = await publishedResponse;
        assert.equal(published.status(), 200);
        await page.waitForURL((url) => url.pathname.startsWith(`/@${encodeURIComponent(username)}/`));
        const path = new URL(page.url()).pathname;
        const postUrl = decodeURIComponent(path.split('/').at(-1));
        await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
        await expect(page.locator('.blog-post-content')).toContainText(body);
        await open(`${path}/edit`);
        await page.getByPlaceholder('제목을 입력하세요').fill(updatedTitle);
        await refreshSession();
        const updatedResponse = page.waitForResponse(
            (response) =>
                new URL(response.url()).pathname === `/v1/users/@${username}/posts/${postUrl}` &&
                response.request().method() === 'POST'
        );
        await page.locator('[data-tour=post-publish]').click();
        const updated = await updatedResponse;
        assert.equal(updated.status(), 200);
        await page.waitForURL(`${origin}${path}`);
        await page.reload({ waitUntil: 'networkidle' });
        await expect(page.getByRole('heading', { name: updatedTitle, exact: true })).toBeVisible();
        await expect(page.locator('.blog-post-content')).toContainText(body);
    };

    return [
        ['draft content and images survive a reload', saveAndReloadDraft],
        ['autosave preserves edits typed while an earlier save is pending', saveWhileTyping],
        ['a saved draft publishes with its content and images', publishSavedDraft],
        ['unsaved edits recover after a reload and persist after updating', recoverAndUpdatePost],
        ['trashing and restoring keeps the post content and images', trashAndRestorePost],
        ['draft saving, publishing, and editing survive a refreshed sign-in session', writeAfterSessionRefresh],
        ['editor failures stay visible near the actions and retries preserve the post', keepFailureFeedback]
    ];
}
