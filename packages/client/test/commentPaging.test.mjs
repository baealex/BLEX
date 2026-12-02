import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendCommentToTree, loadOlderComments } from '../src/features/engagement/ui/comment-model.ts';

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
