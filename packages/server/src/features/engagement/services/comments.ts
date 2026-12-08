import { authorPath, editorProfile } from '../../authors/services/profile.js';
import { systemMessage } from '../../../platform/messages.js';
import type { CommentPayload } from '@blex/contracts/engagement';
import type { Prisma, PrismaClient } from '@prisma/client';
import { timeSince } from '../../../platform/date-format.js';
import { publicPostWhere } from '../../posts/data/visibility.js';
import { sanitizeCommentHtml } from '../../posts/post-html.js';
import { absoluteMediaUrl } from '../shared.js';
import {
  leadingMention,
  linkCommentMentions,
  type MentionTargets,
  mentionedUsernames,
  readMentionTargets,
} from './comment-mentions.js';
import { defaultAvatarPath } from '../../../platform/avatar.js';

export interface CommentRow {
  id: number;
  html: string;
  isEdited: boolean;
  createdAt: Date;
  authorId: number | null;
  username: string | null;
  avatar: string | null;
  authorProfileUrl: string | null;
  parentId: number | null;
  likeCount: number;
  isLiked: boolean;
  postId: number;
  postBlockComment: boolean;
}

interface PostCommentRow extends CommentRow {
  markdown: string;
  postUsername: string;
  postTitle: string;
  postSlug: string;
}

export type { CommentPayload };

const deletedCommentText = () => systemMessage('<p>This comment has been deleted.</p>');

export const commentBodyLimit = 128 * 1024;
export const MAX_COMMENT_LENGTH = 10_000;

export function commentTooLong(text: string): boolean {
  return text.replace(/\r\n/g, '\n').replace(/^@[^\s@]{1,64}\s/, '').length > MAX_COMMENT_LENGTH;
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#x27;',
      })[character] ?? character,
  );
}

export function commentHtml(text: string): string {
  if (!text) return '';
  const paragraphs = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  return paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('\n\n');
}

function commentSelect(viewerId: number | null) {
  return {
    id: true,
    html: true,
    isEdited: true,
    createdAt: true,
    deletedAt: true,
    authorId: true,
    parentId: true,
    postId: true,
    author: { select: { username: true, isActive: true, profile: { select: { avatar: true, role: true } } } },
    likes: { where: { userId: viewerId ?? -1 }, select: { userId: true } },
    _count: { select: { likes: true } },
  } satisfies Prisma.CommentSelect;
}

type SelectedComment = Prisma.CommentGetPayload<{ select: ReturnType<typeof commentSelect> }>;

function commentRow(comment: SelectedComment, postBlockComment: boolean): CommentRow {
  const author = comment.deletedAt ? null : comment.author;
  const profile = author && editorProfile(author);
  return {
    id: comment.id,
    html: comment.html,
    isEdited: comment.isEdited,
    createdAt: comment.createdAt,
    authorId: comment.deletedAt ? null : comment.authorId,
    username: author?.username ?? null,
    avatar: profile?.avatar ?? null,
    authorProfileUrl: author && profile ? authorPath(author.username) : null,
    parentId: comment.parentId,
    likeCount: comment._count.likes,
    isLiked: comment.likes.length > 0,
    postId: comment.postId,
    postBlockComment,
  };
}

export async function commentForViewer(
  db: PrismaClient,
  id: number,
  viewerId: number | null,
  requirePublicPost = false,
): Promise<PostCommentRow | null> {
  const comment = await db.comment.findUnique({
    where: { id, post: requirePublicPost ? publicPostWhere() : undefined },
    select: {
      ...commentSelect(viewerId),
      markdown: true,
      post: {
        select: { title: true, slug: true, commentsBlocked: true, author: { select: { username: true } } },
      },
    },
  });
  if (!comment) return null;
  const { post } = comment;
  return {
    ...commentRow(comment, post.commentsBlocked),
    markdown: comment.markdown,
    postTitle: post.title,
    postSlug: post.slug,
    postUsername: post.author.username,
  };
}

const COMMENT_PAGE_ROWS = 100;
const COMMENT_PAGE_BYTES = 512 * 1024;
const COMMENT_PAGE_ENVELOPE_BYTES = 256;
const COMMENT_BATCH_ROWS = 20;

export interface PublicCommentPage {
  canComment: boolean;
  comments: CommentPayload[];
  totalComments: number;
  olderCommentsCursor: number | null;
}

export async function publicComments(
  db: PrismaClient,
  slug: string,
  viewerId: number | null,
  before: number | null = null,
  targetId: number | null = null,
): Promise<PublicCommentPage> {
  const post = await db.post.findFirst({
    where: { slug, ...publicPostWhere() },
    select: { id: true, commentsBlocked: true },
  });
  if (!post) return { canComment: false, comments: [], totalComments: 0, olderCommentsCursor: null };

  const blocked = post.commentsBlocked;
  const where: Prisma.CommentWhereInput = {
    postId: post.id,
    OR: [{ parentId: null }, { parent: { postId: post.id, parentId: null } }],
  };
  const select = commentSelect(viewerId);
  const totalComments = await db.comment.count({ where });
  const loaded = new Map<number, { payload: CommentPayload; createdAt: Date }>();
  const mentions = new Map<string, string | null>();
  const findMentions = (comments: SelectedComment[]) =>
    readMentionTargets(
      db,
      comments.flatMap(({ html }) => mentionedUsernames(html)),
      mentions,
    );
  const serialize = (comment: SelectedComment) => {
    const payload = serializeComment(commentRow(comment, blocked), viewerId, !blocked, mentions);
    if (comment.parentId === null) payload.replies = [];
    return { payload, createdAt: comment.createdAt };
  };
  let bytes = COMMENT_PAGE_ENVELOPE_BYTES;
  let rows = 0;
  let cursor = before;
  let hasOlder = false;

  pages: do {
    const batch = await db.comment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: COMMENT_BATCH_ROWS + 1,
      ...(cursor === null ? {} : { cursor: { id: cursor }, skip: 1 }),
      select,
    });
    hasOlder = batch.length > COMMENT_BATCH_ROWS;
    const page = batch.slice(0, COMMENT_BATCH_ROWS);
    const parentById = new Map(page.map((comment) => [comment.id, comment]));
    const parentIds = new Set(
      page.flatMap(({ parentId }) =>
        parentId !== null && !loaded.has(parentId) && !parentById.has(parentId) ? [parentId] : [],
      ),
    );
    if (parentIds.size) {
      const parents = await db.comment.findMany({ where: { id: { in: [...parentIds] }, postId: post.id }, select });
      for (const parent of parents) parentById.set(parent.id, parent);
    }
    await findMentions([...parentById.values()]);
    for (const comment of page) {
      const parent = comment.parentId === null ? undefined : parentById.get(comment.parentId);
      const additions = (parent ? [parent, comment] : [comment]).filter(({ id }) => !loaded.has(id)).map(serialize);
      const addedBytes = additions.reduce(
        (size, { payload }) => size + Buffer.byteLength(JSON.stringify(payload)) + 1,
        0,
      );
      if (rows > 0 && bytes + addedBytes > COMMENT_PAGE_BYTES) {
        hasOlder = true;
        break pages;
      }
      for (const entry of additions) loaded.set(entry.payload.id, entry);
      bytes += addedBytes;
      rows += 1;
      cursor = comment.id;
    }
  } while (hasOlder && rows < COMMENT_PAGE_ROWS && bytes < COMMENT_PAGE_BYTES);

  if (targetId !== null && !loaded.has(targetId)) {
    const target = await db.comment.findFirst({ where: { ...where, id: targetId }, select });
    if (target) {
      const parent =
        target.parentId !== null && !loaded.has(target.parentId)
          ? await db.comment.findFirst({ where: { ...where, id: target.parentId }, select })
          : null;
      await findMentions(parent ? [target, parent] : [target]);
      loaded.set(target.id, serialize(target));
      if (parent) loaded.set(parent.id, serialize(parent));
    }
  }

  const ordered = [...loaded.values()].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.payload.id - b.payload.id,
  );
  for (const { payload } of ordered) {
    if (payload.parentId !== undefined) loaded.get(payload.parentId)?.payload.replies?.push(payload);
  }
  return {
    canComment: !blocked,
    comments: ordered.flatMap(({ payload }) => (payload.parentId === undefined ? [payload] : [])),
    totalComments,
    olderCommentsCursor: hasOlder ? cursor : null,
  };
}

export function serializeComment(
  comment: CommentRow,
  viewerId: number | null,
  canAcceptReplies: boolean,
  mentions: MentionTargets = new Map(),
): CommentPayload {
  const deleted = comment.authorId === null;
  const mine = viewerId !== null && comment.authorId === viewerId;
  const canLike = viewerId !== null && !mine && !deleted;
  const canEdit = mine && !deleted;
  const canDelete = mine && !deleted;
  const canReply = viewerId !== null && !deleted && canAcceptReplies;
  const html = deleted ? '' : sanitizeCommentHtml(comment.html);
  const content = deleted ? deletedCommentText() : linkCommentMentions(html, mentions);
  const replyTo = comment.parentId === null ? null : leadingMention(html, mentions);
  return {
    id: comment.id,
    author: deleted ? 'Ghost' : (comment.username ?? 'Ghost'),
    authorImage: deleted ? null : (absoluteMediaUrl(comment.avatar) ?? defaultAvatarPath(comment.username)),
    ...(comment.authorProfileUrl ? { authorProfileUrl: comment.authorProfileUrl } : {}),
    isMine: mine,
    isEdited: comment.isEdited,
    isDeleted: deleted,
    renderedContent: content,
    createdDate: timeSince(comment.createdAt),
    countLikes: comment.likeCount,
    isLiked: comment.isLiked,
    permissions: { canEdit, canDelete, canLike, canReply },
    ...(comment.parentId === null ? {} : { parentId: comment.parentId }),
    ...(replyTo ? { replyTo } : {}),
  };
}
