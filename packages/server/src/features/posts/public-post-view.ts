import { renderPage } from '../../platform/views.js';
import type { HeaderViewer } from '../../platform/views.js';
import { postOutline } from './post-html.js';
import type { PostPresentation, PublicPost } from './public-post.js';
import type { RelatedPost } from '../authors/public-activity.js';
import type { ReaderPostView } from '../engagement/index.js';
import type { ViewTicket } from '@blex/contracts/visits';

export function renderPublicPostPage(
  post: PublicPost,
  presentation: PostPresentation,
  siteUrl: URL,
  reader: ReaderPostView | null = null,
  csrfToken = '',
  canManage = false,
  viewer: HeaderViewer | null = null,
  related: RelatedPost[] = [],
  previewAuthor?: { bio: string; homepage: string },
  hasTimelapse = false,
  viewTicket: ViewTicket | null = null,
): string {
  return renderPage('@{$username}/{$slug}/index', {
    post,
    siteUrl,
    presentation,
    hasTimelapse,
    viewer,
    csrfToken,
    canManage,
    reader,
    previewAuthor,
    related,
    outline: postOutline(post.contentHtml),
    viewTicket,
  });
}
