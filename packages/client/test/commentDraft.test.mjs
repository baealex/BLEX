import assert from 'node:assert/strict';
import test from 'node:test';
import { commentDraftKey, readCommentDraft, writeCommentDraft } from '../src/features/engagement/ui/comment-draft.ts';

function memoryStorage() {
    const values = new Map();
    return {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: (key) => values.delete(key)
    };
}

test('a comment draft stays with its reader and post until it is emptied', () => {
    const storage = memoryStorage();
    const key = commentDraftKey('reader', '/@writer/post');
    writeCommentDraft(key, 'Draft', storage);

    assert.equal(readCommentDraft(key, storage), 'Draft');
    assert.equal(readCommentDraft(commentDraftKey('reader', '/@writer/other-post'), storage), '');
    assert.equal(readCommentDraft(commentDraftKey('another-reader', '/@writer/post'), storage), '');

    writeCommentDraft(key, ' \n ', storage);
    assert.equal(readCommentDraft(key, storage), '');
});

test('a full or blocked storage leaves the comment box working', () => {
    const blocked = () => {
        throw new Error('Storage unavailable');
    };
    const storage = { getItem: blocked, setItem: blocked, removeItem: blocked };

    assert.equal(readCommentDraft('key', storage), '');
    assert.doesNotThrow(() => writeCommentDraft('key', 'Draft', storage));
});
