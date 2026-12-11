import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildApp } from '../src/app.js';
import { createMigratedDatabase } from './support/database.js';
import {
  insertRow,
  seedEditor,
  seedPost,
  testCipherKey,
  testSecretKey,
  testSiteUrl,
} from './fixtures/migrated-database.js';

test('the read-only Developer API serves every read route and records nothing', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedPost(fixture.db, 10, 1, 'public-post');
  const token = 'blex_pat_readonly0001_test-secret';
  insertRow(fixture.db, 'DeveloperToken', {
    id: 1,
    name: 'Read token',
    tokenPrefix: 'readonly0001',
    tokenHash: createHash('sha256').update(token, 'utf8').digest('hex'),
    scopes: JSON.stringify(['posts:read']),
    userId: 1,
  });
  const app = await buildApp(fixture.path, testSiteUrl);
  try {
    const headers = { authorization: `Bearer ${token}` };
    for (const path of ['me', 'posts', 'posts/search', 'posts/10', 'tags', 'series']) {
      const response = await app.inject({ url: `/api/developer/v1/${path}`, headers });
      assert.equal(response.statusCode, 200, `${path}: ${response.body}`);
    }
    const write = await app.inject({
      method: 'POST',
      url: '/api/developer/v1/posts',
      headers,
      payload: { title: 'Refused' },
    });
    assert.equal(write.statusCode, 404);
    const logged = fixture.db.prepare('SELECT COUNT(*) AS total FROM "DeveloperRequestLog"').get() as { total: number };
    assert.equal(logged.total, 0);
  } finally {
    await app.close();
    await fixture.cleanup();
  }
});

test('the Developer API updates a draft after its proposed publish time elapses', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  const draftScheduledAt = Date.UTC(2020, 0, 2);
  seedPost(fixture.db, 10, 1, 'past-reservation', { publishedAt: null, draftScheduledAt });
  const token = 'blex_pat_draftupdate1_test-secret';
  insertRow(fixture.db, 'DeveloperToken', {
    name: 'Draft token',
    tokenPrefix: 'draftupdate1',
    tokenHash: createHash('sha256').update(token).digest('hex'),
    scopes: JSON.stringify(['posts:write']),
    userId: 1,
  });
  const app = await buildApp(fixture.path, testSiteUrl, { secretKey: testSecretKey, cipherKey: testCipherKey });
  try {
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/developer/v1/posts/10',
      headers: { authorization: `Bearer ${token}` },
      payload: { title: 'Edited draft' },
    });
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().data.status, 'draft');
    const saved = fixture.db.prepare('SELECT title, publishedAt, draftScheduledAt FROM "Post" WHERE id = 10').get();
    assert.equal(saved?.title, 'Edited draft');
    assert.equal(saved?.publishedAt, null);
    assert.equal(saved?.draftScheduledAt, draftScheduledAt);
  } finally {
    await app.close();
    await fixture.cleanup();
  }
});
