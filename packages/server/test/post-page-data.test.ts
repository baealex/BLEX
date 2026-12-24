import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { buildApp } from '../src/app.js';
import { createMigratedDatabase } from './support/database.js';
import {
  insertRow,
  seedEditor,
  seedPost,
  signIn,
  testCipherKey,
  testSecretKey,
  testSiteUrl,
} from './fixtures/migrated-database.js';

interface PostPageData {
  csrfToken: string;
  comments: { csrfToken: string; comments: Array<{ permissions: { canEdit: boolean } }> };
}

function pageData(html: string): PostPageData {
  const match = /<script type="application\/json" id="blex-post-page-data">(.*?)<\/script>/s.exec(html);
  assert.ok(match, 'the post carries its client data');
  assert.doesNotMatch(match[1], /[<>]/, 'embedded JSON cannot close its script');
  return JSON.parse(match[1]) as PostPageData;
}

function subscribeForms(html: string): string[] {
  return [...html.matchAll(/<form\b[^>]*data-blex-engagement-action="subscribe"[^>]*>[\s\S]*?<\/form>/g)].map(
    ([form]) => form,
  );
}

test('a post hydrates from a public view that leaves its body in the server markup', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedEditor(fixture.db, 2, 'commenter');
  fixture.db.prepare('UPDATE "Profile" SET role = ? WHERE userId = ?').run('READER', 2);
  fixture.db.prepare('UPDATE "User" SET email = ? WHERE id = 1').run('writer-private@example.test');
  seedPost(fixture.db, 10, 1, 'with-code');
  seedPost(fixture.db, 11, 1, 'private-post', { isHidden: 1 });
  seedPost(fixture.db, 12, 1, 'scheduled-post', {
    publishedAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  });
  fixture.db
    .prepare('UPDATE "PostContent" SET html = ? WHERE postId = 10')
    .run('<pre><code class="language-python">unique_body_marker = 1</code></pre>');
  insertRow(fixture.db, 'Comment', {
    id: 20,
    postId: 10,
    authorId: 2,
    markdown: 'comment-source-marker',
    html: '<p>closing </script> tag</p>',
  });
  insertRow(fixture.db, 'Notification', { id: 30, userId: 1, key: 'unread', messageParams: '{}' });
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  try {
    const anonymous = await app.inject({ url: '/@writer/with-code', headers: { cookie: 'csrftoken=visitor-token' } });
    assert.match(anonymous.body, /unique_body_marker/, 'the body is readable without JavaScript');
    assert.doesNotMatch(anonymous.body, /data-blex-page-module|data-model=/);
    const data = pageData(anonymous.body);
    const serialized = JSON.stringify(data);
    assert.doesNotMatch(serialized, /unique_body_marker/);
    assert.doesNotMatch(serialized, /writer-private|comment-source-marker|authorId/);
    assert.equal(data.csrfToken, '');
    assert.equal(data.comments.csrfToken, '');
    assert.equal((anonymous.body.match(/data-blex-login-prompt="subscribe"/g) ?? []).length, 2);
    assert.equal(data.comments.comments[0].permissions.canEdit, false);
    assert.match(anonymous.body, /<span[^>]*>commenter<\/span>/);
    assert.doesNotMatch(anonymous.body, /href="\/@commenter"/);

    const commenterHeaders = signIn(fixture.db, 2);
    const commenter = await app.inject({ url: '/@writer/with-code', headers: commenterHeaders });
    assert.equal(commenter.headers['cache-control'], 'private, no-store');
    const commenterData = pageData(commenter.body);
    assert.equal(commenterData.comments.comments[0].permissions.canEdit, true);
    assert.match(commenterData.csrfToken, /\S/);
    assert.deepEqual(
      subscribeForms(commenter.body).map((form) => /aria-pressed="false"/.test(form)),
      [true, true],
    );

    const subscribe = await app.inject({
      method: 'POST',
      url: '/v1/users/@writer/subscription',
      headers: { ...commenterHeaders, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams([
        ['csrfmiddlewaretoken', commenterData.csrfToken],
        ['returnTo', '/@writer/with-code'],
      ]).toString(),
    });
    assert.equal(subscribe.statusCode, 303);
    assert.equal(subscribe.headers.location, '/@writer/with-code');
    const subscriber = await app.inject({ url: '/@writer/with-code', headers: commenterHeaders });
    assert.deepEqual(
      subscribeForms(subscriber.body).map((form) => /aria-pressed="true"/.test(form)),
      [true, true],
    );
    assert.equal((subscriber.body.match(/name="action" value="unsubscribe"/g) ?? []).length, 2);

    const ownerHeaders = signIn(fixture.db, 1);
    const owner = await app.inject({ url: '/@writer/with-code', headers: ownerHeaders });
    assert.doesNotMatch(owner.body, /data-blex-engagement-action="subscribe"|data-blex-login-prompt="subscribe"/);
    const home = await app.inject({ url: '/', headers: ownerHeaders });
    for (const { body } of [owner, home]) assert.match(body, /&quot;unreadCount&quot;:[1-9]/);

    const hidden = await app.inject({
      url: '/@writer/private-post',
      headers: { ...ownerHeaders, 'accept-language': 'en' },
    });
    assert.equal(hidden.statusCode, 200);
    assert.match(hidden.body, /post-action-bar/);
    assert.match(hidden.body, /href="\/@writer\/private-post\/edit"/);
    assert.doesNotMatch(hidden.body, /aria-label="Share post or copy link"/);
    assert.doesNotMatch(hidden.body, /data-copy-link="http:\/\/site\.test\/@writer\/private-post"/);
    assert.doesNotMatch(hidden.body, /post-action-divider/);

    const scheduled = await app.inject({
      url: '/@writer/scheduled-post',
      headers: { ...ownerHeaders, 'accept-language': 'en' },
    });
    assert.equal(scheduled.statusCode, 200);
    assert.match(scheduled.body, /data-copy-link="http:\/\/site\.test\/@writer\/scheduled-post"/);
    assert.match(scheduled.body, /Others can open it after the scheduled time\./);
    assert.doesNotMatch(
      scheduled.body,
      /twitter\.com\/intent\/tweet|threads\.com\/intent\/post|bsky\.app\/intent\/compose|linkedin\.com\/sharing|facebook\.com\/sharer|data-copy-link="http:\/\/site\.test\/@writer\/scheduled-post\.md"/,
    );
  } finally {
    await app.close();
    await fixture.cleanup();
  }
});

test('a post loads its media lazily and its cover in a small size without changing the stored content', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  const cover = 'images/content/2026/1/1/cover.png';
  seedPost(fixture.db, 10, 1, 'illustrated', { image: cover });
  const photo = '/resources/media/images/content/2026/1/1/photo.jpg';
  const content = [
    `<figure><img src="${photo}" alt="Photo" style="object-fit:cover" /></figure>`,
    `<p><img src="${photo}" alt="Sized" width="300" /></p>`,
    `<p><img src="${photo}" alt="Short" style="height:200px" /></p>`,
    '<p><img src="https://images.example/remote.png" alt="Remote" /></p>',
    '<video autoplay muted loop playsinline><source src="/resources/media/clip.mp4" type="video/mp4"></source></video>',
  ].join('');
  seedPost(fixture.db, 11, 1, 'without-cover');
  fixture.db.prepare('UPDATE "PostContent" SET html = ? WHERE postId IN (10, 11)').run(content);
  await mkdir(join(fixture.mediaRoot, 'images/content/2026/1/1'), { recursive: true });
  const picture = sharp({ create: { width: 1600, height: 900, channels: 3, background: '#0077ff' } });
  await writeFile(join(fixture.mediaRoot, cover), await picture.clone().png().toBuffer());
  const rotated = await picture.clone().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  await writeFile(join(fixture.mediaRoot, photo.slice('/resources/media/'.length)), rotated);
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  try {
    const { body } = await app.inject('/@writer/illustrated');
    const tag = (alt: string) => new RegExp(`<img[^>]*alt="${alt}"[^>]*>`).exec(body)?.[0] ?? '';
    assert.match(tag('Photo'), /loading="lazy" width="900" height="1600"/);
    for (const alt of ['Sized', 'Short', 'Remote']) assert.match(tag(alt), /loading="lazy"/);
    assert.match(tag('Sized'), /width="300"/);
    for (const alt of ['Sized', 'Short', 'Remote']) assert.doesNotMatch(tag(alt), /width="900"|height="1600"/);
    assert.match(body, /<video loading="lazy"/);
    const withoutCover = await app.inject('/@writer/without-cover');
    assert.deepEqual(
      [...withoutCover.body.matchAll(/<img[^>]*alt="(?:Photo|Sized|Short|Remote)"[^>]*>/g)].map(([image]) =>
        image.includes('loading="lazy"'),
      ),
      [false, true, true, true],
      'an image that opens a post without a cover is not delayed',
    );

    const editing = await app.inject({
      url: '/v1/users/@writer/posts/illustrated?mode=edit',
      headers: signIn(fixture.db, 1),
    });
    assert.equal(editing.json().body.contentHtml, content);

    const listed = await app.inject('/@writer/posts');
    const listedCover = /<img[^>]*src="([^"]*cover\.png[^"]*)"/.exec(listed.body)?.[1] ?? '';
    const small = await app.inject(listedCover);
    assert.equal((await sharp(small.rawPayload).metadata()).width, 750);
  } finally {
    await app.close();
    await fixture.cleanup();
  }
});

test('post content cannot forge the page data script', async () => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedPost(fixture.db, 10, 1, 'forged', { title: 'Real title' });
  fixture.db
    .prepare('UPDATE "PostContent" SET html = ? WHERE postId = 10')
    .run(
      '<p id="blex-post-page-data">{"title":"forged"}</p>' +
        '<script type="application/json" id="blex-post-page-data">{"title":"forged"}</script>',
    );
  const app = await buildApp(
    fixture.path,
    testSiteUrl,
    { secretKey: testSecretKey, cipherKey: testCipherKey },
    fixture.mediaRoot,
  );
  try {
    const { body } = await app.inject('/@writer/forged');
    assert.equal(body.match(/<script[^>]*id="blex-post-page-data"/g)?.length, 1);
    assert.match(body, /<\/div><\/div><script type="application\/json" id="blex-post-page-data">/);
    assert.equal((pageData(body) as PostPageData & { title: string }).title, 'Real title');
  } finally {
    await app.close();
    await fixture.cleanup();
  }
});

test('stored posts keep their writing classes and drop unrelated classes on every output', async (t) => {
  const fixture = await createMigratedDatabase();
  seedEditor(fixture.db, 1, 'writer');
  seedPost(fixture.db, 10, 1, 'classy');
  insertRow(fixture.db, 'SiteSetting', { id: 1, aeoEnabled: 1 });
  const token = 'blex_pat_postclasses1_test-secret';
  insertRow(fixture.db, 'DeveloperToken', {
    name: 'Read token',
    tokenPrefix: 'postclasses1',
    tokenHash: createHash('sha256').update(token).digest('hex'),
    scopes: JSON.stringify(['posts:read']),
    userId: 1,
  });
  const expected = [
    '<div>Stored legacy block</div>',
    '<pre class="hljs"><code class="language-js hljs"><span class="hljs-keyword">const</span> <span class="hljs-title function_">name</span></code></pre>',
    '<p><sup id="fnref:1"><a class="footnote-ref" href="#fn:1">1</a></sup></p>',
    '<div class="footnote"><ol><li id="fn:1">Note <a class="footnote-backref" href="#fnref:1">↩</a></li></ol></div>',
    '<ul class="task-list"><li class="task-list-item" data-checked="true">Done</li><li class="checkbox checked">Legacy task</li></ul>',
    '<ol class="task-list"><li class="task-list-item" data-checked="false">Next</li></ol>',
    '<aside class="post-callout" data-callout="info"><p>Callout</p></aside>',
    ...[1, 2, 3].map(
      (columns) =>
        `<figure class="col-${columns}" data-align="center"><img src="/photo-${columns}.png" alt="Photo" /><figcaption>Caption</figcaption></figure>`,
    ),
    '<p><a class="post-link" href="/@writer/classy">Related</a></p>',
  ].join('\n');
  fixture.db
    .prepare('UPDATE "PostContent" SET html = ? WHERE postId = 10')
    .run(
      expected
        .replace('<div>', '<div class="fixed inset-0 z-50">')
        .replace('language-js hljs', 'language-js fixed hljs'),
    );
  const app = await buildApp(fixture.path, testSiteUrl);
  try {
    await t.test('post page', async () => {
      const response = await app.inject('/@writer/classy');
      assert.equal(response.statusCode, 200);
      assert.doesNotMatch(response.body, /class="fixed inset-0 z-50"|language-js fixed/);
      const [opening, ...others] = expected.split('<img ');
      const displayed = `${opening}<img ${others.join('<img loading="lazy" ')}`;
      assert.ok(response.body.includes(displayed), 'the post preserves its supported HTML');
    });
    for (const url of ['/rss', '/rss/@writer']) {
      await t.test(url, async () => {
        const response = await app.inject(url);
        assert.equal(response.statusCode, 200);
        assert.doesNotMatch(response.body, /fixed inset-0 z-50|language-js fixed/);
        assert.match(response.body, /&lt;div&gt;Stored legacy block&lt;\/div&gt;/);
        assert.match(response.body, /language-js hljs/);
      });
    }
    await t.test('Markdown export', async () => {
      const response = await app.inject('/@writer/classy.md');
      assert.equal(response.statusCode, 200);
      assert.doesNotMatch(response.body, /fixed inset-0 z-50/);
      assert.match(response.body, /Stored legacy block/);
      assert.match(response.body, /```js\n/);
    });
    await t.test('Developer API post detail', async () => {
      const response = await app.inject({
        url: '/api/developer/v1/posts/10',
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(response.statusCode, 200);
      const { content, content_html, rendered_html } = response.json().data;
      for (const html of [content, content_html, rendered_html]) assert.equal(html, expected);
    });
  } finally {
    await app.close();
    await fixture.cleanup();
  }
});
