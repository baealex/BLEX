const blockTags = /<(?:p|li|h[1-6]|blockquote|hr|img|table|tr)\b/gi;
const preformatted = /<pre\b[^>]*>([\s\S]*?)<\/pre>/gi;
const characterReference = /&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/gi;
const wideCharacter = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/;

export function isLongIntroduction(html: string): boolean {
    let lines = html.match(blockTags)?.length ?? 0;
    for (const [, code] of html.matchAll(preformatted)) lines += code.trim().split('\n').length;
    const text = html
        .replace(/<[^>]*>/g, '')
        .replace(characterReference, '_')
        .trim();
    let width = 0;
    for (const character of text) width += wideCharacter.test(character) ? 2 : 1;
    return lines > 4 || width > 280;
}
