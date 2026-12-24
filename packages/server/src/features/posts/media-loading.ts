import { DomUtils, parseDocument } from 'htmlparser2';
import { readImageSize } from '../media/services/image-size.js';
import type { PublicPost } from './public-post.js';

const fixedHeight = /(?:^|;)\s*(?:min-|max-)?height\s*:\s*(?!auto\b)/i;

export async function loadMediaLazily(
  { contentHtml: html, image: cover, coverLayout }: Pick<PublicPost, 'contentHtml' | 'image' | 'coverLayout'>,
  mediaRoot?: string,
): Promise<string> {
  if (!/<(?:img|video)[\s/>]/.test(html)) return html;
  const document = parseDocument(html, { withStartIndices: true });
  const elements = DomUtils.getElementsByTagName((name) => name === 'img' || name === 'video', document.children);
  const opensWithCover = Boolean(cover) && coverLayout !== 'none';
  const openingImage = opensWithCover ? undefined : elements.find(({ name }) => name === 'img');
  const additions = await Promise.all(
    elements.map(async (element) => {
      const { name, attribs } = element;
      const lazy = attribs.loading || element === openingImage ? '' : ' loading="lazy"';
      if (name !== 'img' || !mediaRoot || !attribs.src) return lazy;
      if (attribs.width || attribs.height || fixedHeight.test(attribs.style ?? '')) return lazy;
      const size = await readImageSize(mediaRoot, attribs.src);
      return size ? `${lazy} width="${size.width}" height="${size.height}"` : lazy;
    }),
  );
  let result = '';
  let cursor = 0;
  for (const [index, element] of elements.entries()) {
    const offset = (element.startIndex ?? 0) + element.name.length + 1;
    result += html.slice(cursor, offset) + additions[index];
    cursor = offset;
  }
  return result + html.slice(cursor);
}
