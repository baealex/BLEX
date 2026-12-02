export interface ImageBannerContent {
    imageUrl: string;
    imageAlt: string;
    linkUrl: string;
}

const escapes: Record<string, string> = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' };
const entities: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>' };
const attributeValue = '((?:[^"&<>]|&(?:amp|quot|lt|gt);)*)';
const imageBannerPattern = new RegExp(
    `^\\s*<(a|div) class="image-banner"(?: href="${attributeValue}")?>\\s*<img src="${attributeValue}" alt="${attributeValue}"\\s*/?>\\s*</\\1>\\s*$`
);

const escapeAttribute = (value: string) => value.replace(/[&"<>]/g, (character) => escapes[character] ?? character);

const decodeAttribute = (value: string) =>
    value.replace(/&(?:amp|quot|lt|gt);/g, (entity) => entities[entity] ?? entity);

export const imageBannerHtml = ({ imageUrl, imageAlt, linkUrl }: ImageBannerContent) => {
    const image = `<img src="${escapeAttribute(imageUrl)}" alt="${escapeAttribute(imageAlt)}">`;
    return linkUrl
        ? `<a class="image-banner" href="${escapeAttribute(linkUrl)}">${image}</a>`
        : `<div class="image-banner">${image}</div>`;
};

export const readImageBanner = (html: string): ImageBannerContent | null => {
    const match = imageBannerPattern.exec(html);
    if (!match) return null;
    const [, tag, link, source, alt] = match;
    if (!source || (tag === 'div' && link !== undefined)) return null;
    return {
        imageUrl: decodeAttribute(source),
        imageAlt: decodeAttribute(alt),
        linkUrl: link ? decodeAttribute(link) : ''
    };
};
