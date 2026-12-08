import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendCommentToTree, loadOlderComments, replyTargetId } from '../src/features/engagement/ui/comment-model.ts';

test('an older comment response keeps a comment posted while the request was pending', async () => {
    const response = Promise.withResolvers();
    let page = { comments: [{ id: 3 }], olderCommentsCursor: 3, hiddenCount: 2 };
    const loading = loadOlderComments(
        page,
        () => response.promise,
        (update) => {
            page = update(page);
        }
    );

    page = { ...page, comments: appendCommentToTree(page.comments, { id: 4 }) };
    response.resolve({ comments: [{ id: 2 }], olderCommentsCursor: 2, totalComments: 3 });
    await loading;

    assert.deepEqual(
        page.comments.map(({ id }) => id),
        [2, 3, 4]
    );
    assert.equal(page.olderCommentsCursor, 2);
    assert.equal(page.hiddenCount, 1);
});

test('a reply points to the latest earlier comment by the person it answers', () => {
    const thread = [
        { id: 1, author: 'conor', isDeleted: false },
        { id: 2, author: 'julian', isDeleted: false },
        { id: 3, author: 'julian', isDeleted: true },
        { id: 4, author: 'conor', isDeleted: false, replyTo: 'julian' },
        { id: 5, author: 'julian', isDeleted: false }
    ];
    assert.equal(replyTargetId(thread, thread[3]), 2);
    assert.equal(replyTargetId(thread, { id: 6, author: 'julian', replyTo: 'nobody' }), null);
});
