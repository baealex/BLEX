const resizableImage = /^\/resources\/media\/images\/(?:content|title)\/.+\.(?:jpe?g|png|webp)$/i;

export function coverThumbnail(url: string): string {
    return resizableImage.test(url) ? `${url}.minify.webp` : url;
}
