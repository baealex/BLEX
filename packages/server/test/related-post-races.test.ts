import assert from 'node:assert/strict';
import test from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { relatedPosts } from '../src/features/authors/public-activity.js';
import { createMigratedDatabase, openPrisma } from './support/database.js';
import { insertRow, seedEditor, seedPost } from './fixtures/migrated-database.js';

for (const mutation of ['hidden', 'draft', 'scheduled', 'trash', 'delete', 'inactive'] as const) {
  test(`related posts omit a winner made ${mutation} between ranking and details`, async () => {
    const fixture = await createMigratedDatabase();
    const db = openPrisma(fixture.path, { pooled: true });
    try {
      seedEditor(fixture.db, 1, 'writer');
      seedEditor(fixture.db, 2, 'other-writer');
      seedPost(fixture.db, 1, 1, 'source');
      seedPost(fixture.db, 2, 2, 'changing');
      seedPost(fixture.db, 3, 1, 'unchanged');
      insertRow(fixture.db, 'Tag', { id: 1, name: 'shared' });
      for (const id of [1, 2, 3]) insertRow(fixture.db, '_PostToTag', { A: id, B: 1 });
      assert.equal((await relatedPosts(db, 1, 1)).length, 2);

      let changed = false;
      const concurrent = db.$extends({
        query: {
          post: {
            async findMany({ args, query }) {
              if (!changed && args.select?.slug) {
                changed = true;
                switch (mutation) {
                  case 'hidden':
                    await db.post.update({ where: { id: 2 }, data: { isHidden: true } });
                    break;
                  case 'draft':
                    await db.post.update({ where: { id: 2 }, data: { publishedAt: null } });
                    break;
                  case 'scheduled':
                    await db.post.update({ where: { id: 2 }, data: { publishedAt: new Date('2999-01-01') } });
                    break;
                  case 'trash':
                    await db.post.update({ where: { id: 2 }, data: { deletedAt: new Date() } });
                    break;
                  case 'delete':
                    await db.post.delete({ where: { id: 2 } });
                    break;
                  case 'inactive':
                    await db.user.update({ where: { id: 2 }, data: { isActive: false } });
                    break;
                }
              }
              return query(args);
            },
          },
        },
      });
      const rows = await relatedPosts(concurrent as unknown as PrismaClient, 1, 1);
      assert.equal(changed, true);
      assert.deepEqual(
        rows.map(({ slug }) => slug),
        ['unchanged'],
      );
    } finally {
      await db.$disconnect();
      await fixture.cleanup();
    }
  });
}

test('related posts omit members of the visible source series and keep ungrouped candidates eligible', async () => {
  const fixture = await createMigratedDatabase();
  const db = openPrisma(fixture.path, { pooled: true });
  try {
    seedEditor(fixture.db, 1, 'writer');
    seedEditor(fixture.db, 2, 'other-writer');
    insertRow(fixture.db, 'Series', { id: 1, ownerId: 1, name: 'Visible series', slug: 'visible-series' });
    insertRow(fixture.db, 'Series', { id: 2, ownerId: 2, name: 'Other series', slug: 'other-series' });
    seedPost(fixture.db, 1, 1, 'source', { seriesId: 1 });
    seedPost(fixture.db, 2, 1, 'same-series-one', { seriesId: 1 });
    seedPost(fixture.db, 3, 1, 'same-series-two', { seriesId: 1 });
    seedPost(fixture.db, 4, 1, 'other-series-post', { seriesId: 2 });
    for (let id = 5; id <= 11; id++) seedPost(fixture.db, id, 1, `without-series-${id}`);
    let commentId = 1;
    for (const postId of [2, 3]) {
      for (let index = 0; index < 10; index++)
        insertRow(fixture.db, 'Comment', {
          id: commentId++,
          authorId: 2,
          postId,
          markdown: 'comment',
          html: '<p>comment</p>',
        });
    }
    insertRow(fixture.db, 'Tag', { id: 1, name: 'shared' });
    for (let id = 1; id <= 11; id++) insertRow(fixture.db, '_PostToTag', { A: id, B: 1 });

    const visibleSeriesResults = await relatedPosts(db, 1, 1);
    const visibleSlugs = visibleSeriesResults.map(({ slug }) => slug);
    assert.equal(visibleSlugs.length, 8);
    assert.ok(visibleSlugs.includes('other-series-post'));
    assert.ok(visibleSlugs.some((slug) => slug.startsWith('without-series-')));
    assert.equal(visibleSlugs.includes('same-series-one'), false);
    assert.equal(visibleSlugs.includes('same-series-two'), false);

    await db.series.update({ where: { id: 1 }, data: { isHidden: true } });
    const hiddenSeriesResults = await relatedPosts(db, 1, 1);
    const hiddenSlugs = hiddenSeriesResults.map(({ slug }) => slug);
    assert.equal(hiddenSlugs.length, 8);
    assert.ok(hiddenSlugs.includes('same-series-one'));
    assert.ok(hiddenSlugs.includes('same-series-two'));
  } finally {
    await db.$disconnect();
    await fixture.cleanup();
  }
});
