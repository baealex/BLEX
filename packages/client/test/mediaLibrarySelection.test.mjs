import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatFileSize, selectedDeletion } from '../src/features/settings/media-library/media-selection.ts';

test('the delete request and its confirmation only count unused files outside the upload grace period', () => {
    const items = [
        { path: 'images/content/unused-a.png', size: 1024, isUsed: false, isRecent: false },
        { path: 'images/content/now-used.png', size: 4096, isUsed: true, isRecent: false },
        { path: 'images/content/just-uploaded.png', size: 2048, isUsed: false, isRecent: true },
        { path: 'images/content/unused-b.png', size: 512, isUsed: false, isRecent: false },
        { path: 'images/content/not-selected.png', size: 8192, isUsed: false, isRecent: false }
    ];
    const selected = new Set([
        'images/content/unused-a.png',
        'images/content/now-used.png',
        'images/content/just-uploaded.png',
        'images/content/unused-b.png',
        'images/content/other-page.png'
    ]);

    assert.deepEqual(selectedDeletion(items, selected), {
        paths: ['images/content/unused-a.png', 'images/content/unused-b.png'],
        size: 1536
    });
    assert.equal(formatFileSize(1536, 'en'), '1.5 KB');
    assert.equal(formatFileSize(5 * 1024 * 1024, 'ko'), '5 MB');
    assert.equal(formatFileSize(900, 'en'), '900 B');
});
