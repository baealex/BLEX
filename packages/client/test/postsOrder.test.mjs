import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postsOrderFor } from '../src/features/settings/posts/hooks/postsOrder.ts';

test('the scheduled tab asks for its default order instead of a view order it does not offer', () => {
    assert.equal(postsOrderFor('published', '-countViews'), '-countViews');
    assert.equal(postsOrderFor('published', 'countViews'), 'countViews');
    assert.equal(postsOrderFor('scheduled', '-countViews'), '-publishedDate');
    assert.equal(postsOrderFor('scheduled', 'countViews'), '-publishedDate');
    assert.equal(postsOrderFor('scheduled', '-countLikes'), '-countLikes');
});
