import type { FastifyRequest } from 'fastify';

const previewClients =
  /facebookexternalhit|facebot|discordbot|slackbot|telegrambot|twitterbot|linkedinbot|kakaotalk-scrap|skypeuripreview|googlebot|bingbot|applebot|yeti/i;

/** Link previews, crawlers, and browser prefetches, which visit a page without a reader opening it. */
export function isPreviewRequest(request: FastifyRequest): boolean {
  return (
    /prefetch/i.test(`${request.headers['sec-purpose']} ${request.headers.purpose}`) ||
    previewClients.test(request.headers['user-agent'] ?? '')
  );
}
