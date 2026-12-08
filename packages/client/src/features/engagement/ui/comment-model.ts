import type { CommentPayload } from '@blex/contracts/engagement';

export interface CommentPage {
    comments: CommentPayload[];
    totalComments: number;
    olderCommentsCursor: number | null;
}

export interface CommentPageState {
    comments: CommentPayload[];
    hiddenCount: number;
    olderCommentsCursor: number | null;
}

export async function loadOlderComments(
    snapshot: CommentPageState,
    requestPage: (before: number) => Promise<CommentPage>,
    updatePage: (update: (current: CommentPageState) => CommentPageState) => void
): Promise<void> {
    if (snapshot.olderCommentsCursor === null) return;
    const page = await requestPage(snapshot.olderCommentsCursor);
    updatePage((current) => {
        const comments = mergeOlderComments(current.comments, page.comments);
        const total = Math.max(page.totalComments, countComments(current.comments) + current.hiddenCount);
        return {
            comments,
            olderCommentsCursor: page.olderCommentsCursor,
            hiddenCount: Math.max(0, total - countComments(comments))
        };
    });
}

const mentionStartBlockers = /[\p{L}\p{N}_@.+\-`*~]/u;
const replyMentionSeparator = /[\s,!?;:()[\]{}]/;

export function isMentionStart(text: string, atIndex: number): boolean {
    const previous = text[atIndex - 1];
    return previous === undefined || !mentionStartBlockers.test(previous);
}

export function isMentionQuery(query: string): boolean {
    return /^[a-z0-9]*$/i.test(query);
}

function isMentionBoundary(text: string, index: number): boolean {
    const next = text[index];
    if (next === undefined) return true;
    if (next === '.') {
        const afterDot = text[index + 1];
        return afterDot === undefined || !/[a-z0-9]/i.test(afterDot);
    }
    return replyMentionSeparator.test(next);
}

export function buildReplySubmissionText(replyText: string, targetAuthor: string | null): string {
    const content = replyText.trim();
    if (!targetAuthor) return content;
    const mention = `@${targetAuthor}`;
    if (content === mention || (content.startsWith(mention) && isMentionBoundary(content, mention.length)))
        return content;
    return content ? `${mention} ${content}` : mention;
}

export function updateCommentInTree(
    comments: CommentPayload[],
    commentId: number,
    updater: (comment: CommentPayload) => CommentPayload
): CommentPayload[] {
    return comments.map((comment) => {
        if (comment.id === commentId) return updater(comment);
        if (!comment.replies?.length) return comment;
        return {
            ...comment,
            replies: updateCommentInTree(comment.replies, commentId, updater)
        };
    });
}

export function mergeCommentInTree(comments: CommentPayload[], updated: CommentPayload): CommentPayload[] {
    return updateCommentInTree(comments, updated.id, (comment) => ({
        ...comment,
        ...updated,
        replies: updated.replies ?? comment.replies
    }));
}

export function appendCommentToTree(comments: CommentPayload[], created: CommentPayload): CommentPayload[] {
    const entry = {
        ...created,
        replies: created.replies ?? []
    };
    if (!created.parentId) return [...comments, entry];
    return updateCommentInTree(comments, created.parentId, (comment) => ({
        ...comment,
        replies: [...(comment.replies ?? []), entry]
    }));
}

export function replyTargetId(thread: CommentPayload[], reply: CommentPayload): number | null {
    let target: number | null = null;
    for (const comment of thread) {
        if (comment.id < reply.id && !comment.isDeleted && comment.author === reply.replyTo) target = comment.id;
    }
    return target;
}

export function findRootParentId(commentId: number, comments: CommentPayload[]): number {
    for (const comment of comments) {
        if (comment.id === commentId || comment.replies?.some((reply) => reply.id === commentId)) return comment.id;
    }
    return commentId;
}

export function commentAuthors(comments: CommentPayload[]): string[] {
    const authors = new Set<string>();
    const collect = (list: CommentPayload[]) => {
        for (const comment of list) {
            if (comment.author && !comment.isDeleted) authors.add(comment.author);
            if (comment.replies?.length) collect(comment.replies);
        }
    };
    collect(comments);
    return [...authors].sort();
}

export function mergeOlderComments(current: CommentPayload[], older: CommentPayload[]): CommentPayload[] {
    const byId = new Map(current.map((comment) => [comment.id, comment]));
    for (const comment of older) {
        const existing = byId.get(comment.id);
        if (!existing) {
            byId.set(comment.id, comment);
            continue;
        }
        const known = new Set((existing.replies ?? []).map((reply) => reply.id));
        const replies = [
            ...(existing.replies ?? []),
            ...(comment.replies ?? []).filter((reply) => !known.has(reply.id))
        ];
        byId.set(comment.id, { ...existing, replies: replies.sort((a, b) => a.id - b.id) });
    }
    return [...byId.values()].sort((a, b) => a.id - b.id);
}

export function countComments(comments: CommentPayload[]): number {
    return comments.reduce((total, comment) => total + 1 + countComments(comment.replies ?? []), 0);
}
