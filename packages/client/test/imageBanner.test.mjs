import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { imageBannerHtml, readImageBanner } from '../src/features/settings/shared/imageBanner.ts';

const image = '/resources/media/images/content/2026/12/2/banner.webp';

describe('image banners stored as HTML', () => {
    test('reopen with the image, description, and link they were saved with', () => {
        const linked = {
            imageUrl: image,
            imageAlt: '봄 세일 & <30%> "할인"',
            linkUrl: 'https://example.com/sale?a=1&b="2"'
        };
        const unlinked = { imageUrl: image, imageAlt: '배너', linkUrl: '' };

        assert.equal(
            imageBannerHtml(linked),
            `<a class="image-banner" href="https://example.com/sale?a=1&amp;b=&quot;2&quot;"><img src="${image}" alt="봄 세일 &amp; &lt;30%&gt; &quot;할인&quot;"></a>`
        );
        assert.equal(imageBannerHtml(unlinked), `<div class="image-banner"><img src="${image}" alt="배너"></div>`);
        assert.deepEqual(readImageBanner(imageBannerHtml(linked)), linked);
        assert.deepEqual(readImageBanner(imageBannerHtml(unlinked)), unlinked);
    });

    test('reopen as image banners after the server sanitizes them', () => {
        assert.deepEqual(
            readImageBanner(
                `<a class="image-banner" href="https://example.com/?a=1&amp;b=2"><img src="${image}" alt="세일 &amp; 이벤트" /></a>`
            ),
            { imageUrl: image, imageAlt: '세일 & 이벤트', linkUrl: 'https://example.com/?a=1&b=2' }
        );
        assert.deepEqual(readImageBanner(`<a class="image-banner"><img src="${image}" alt="배너" /></a>`), {
            imageUrl: image,
            imageAlt: '배너',
            linkUrl: ''
        });
    });

    test('leave hand-written HTML to the HTML editor so saving cannot drop any of it', () => {
        const handWritten = [
            `<img src="${image}" alt="배너">`,
            `<a class="image-banner promo" href="/sale"><img src="${image}" alt="배너"></a>`,
            `<a class="image-banner" href="/sale" target="_blank"><img src="${image}" alt="배너"></a>`,
            `<a class="image-banner" href="/sale"><img src="${image}" alt="배너" width="640"></a>`,
            `<a class="image-banner" href="/sale"><img src="${image}" alt="배너"> 지금 보기</a>`,
            `<div class="image-banner"><img src="${image}" alt="배너"></div><p>안내</p>`,
            `<div class="image-banner" href="/sale"><img src="${image}" alt="배너"></div>`,
            `<a class="image-banner" href="/sale"><img src="${image}" alt="&nbsp;배너"></a>`,
            '<a class="image-banner" href="/sale"><img src="" alt="배너"></a>'
        ];

        for (const html of handWritten) assert.equal(readImageBanner(html), null, html);
    });
});
