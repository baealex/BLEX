import assert from 'node:assert/strict';
import test from 'node:test';

import { checkTestChanges } from './check-test-changes.mjs';

const browserScript = 'packages/client/scripts/browser-smoke.mjs';
const wait = 'await page.waitForTimeout(1200);';
const expectFocus = 'await expect(search).toBeFocused();';
const browserEvidence = [
  '- **Scenario and outcome** Escape returns focus to the search button.',
  '- **Test layer** Focus moves through the live document and must be checked in a browser.',
  '- **Existing or replacement coverage** The search Escape unit tests decide whether to close or clear.',
  '- **Broken behavior check** Disabling focus restoration makes `toBeFocused` fail.',
  '- **Passing check** The focused browser case passes with focus restoration enabled.',
].join('\n');
const evidence = `### Browser test evidence\n${browserEvidence}`;
const testCoverage = [
  '- **Regression and outcome** A late draft response cannot overwrite the latest list.',
  '- **Existing coverage and gap** The storage cleanup tests never make concurrent draft requests.',
].join('\n');

test('reports each newly added fixed browser wait with its line number', () => {
  const before = wait;
  const after = [`const example = ${JSON.stringify(wait)};`, wait, wait, 'await page["waitForTimeout"](450);'].join(
    '\n',
  );
  const diagnostics = checkTestChanges([{ path: browserScript, before, after }]);

  assert.deepEqual(
    diagnostics.map((message) => message.split(': ').at(0)),
    [`${browserScript}:3`, `${browserScript}:4`],
  );
});

test('accepts browser changes with event-based waits and completed evidence', () => {
  const changes = [{ path: browserScript, before: wait, after: `${wait}\n${expectFocus}` }];
  assert.deepEqual(checkTestChanges(changes, evidence), []);
});

test('rejects blank and placeholder evidence for browser changes', () => {
  const changes = [{ path: browserScript, before: '', after: expectFocus }];

  assert.match(checkTestChanges(changes, '')[0], /Scenario and outcome.*Passing check/);
  const incomplete = evidence.replace('Disabling focus restoration makes `toBeFocused` fail.', 'TBD');
  assert.match(
    checkTestChanges(changes, incomplete)[0],
    /missing fields under Browser test evidence: Broken behavior check/,
  );
  const hidden = evidence.replace(
    'The search Escape unit tests decide whether to close or clear.',
    '<!-- Name an existing test here. -->',
  );
  assert.match(checkTestChanges(changes, hidden)[0], /Existing or replacement coverage/);
  const commentedOut = ['<!--', evidence, '-->'].join('\n');
  assert.match(checkTestChanges(changes, commentedOut)[0], /Scenario and outcome.*Passing check/);
});

test('checks new Playwright imports and requires evidence for removing browser coverage', () => {
  const path = 'packages/client/test/search.test.mjs';
  const source = `import { expect } from '@playwright/test';\n${expectFocus}`;
  assert.equal(checkTestChanges([{ path, before: '', after: source }], '').length, 1);
  assert.equal(checkTestChanges([{ path, before: source, after: '' }], '').length, 1);
});

test('requires evidence for each new scenario in both smoke registries', () => {
  const editorScript = 'packages/client/scripts/editor-publishing-smoke.mjs';
  const changes = [
    {
      path: browserScript,
      before: 'for (const [name, step] of [["existing", keepExisting]]) await step();',
      after: 'for (const [name, step] of [["existing", keepExisting], ["Esc returns focus", focus]]) await step();',
    },
    {
      path: editorScript,
      before: 'function checks() { return [["existing", keepExisting]]; }',
      after: 'function checks() { return [["existing", keepExisting], ["draft survives reload", reloadDraft]]; }',
    },
  ];

  const diagnostics = checkTestChanges(changes, evidence);
  assert.equal(diagnostics.length, 2);
  assert.match(diagnostics[0], /#### Esc returns focus/);
  assert.match(diagnostics[1], /#### draft survives reload/);

  const named = `### Browser test evidence\n#### Esc returns focus\n${browserEvidence}`;
  const missing = checkTestChanges(changes, named);
  assert.equal(missing.length, 1);
  assert.match(missing[0], /#### draft survives reload/);
  const complete = `${named}\n#### draft survives reload\n${browserEvidence}`;
  assert.deepEqual(checkTestChanges(changes, complete), []);
});

test('does not allow added smoke scenarios to reuse an existing name', () => {
  const before = 'for (const [name, step] of [["existing", keepExisting]]) await step();';
  const after = before.replace('["existing", keepExisting]', '["existing", keepExisting], ["existing", another]');
  assert.match(checkTestChanges([{ path: browserScript, before, after }])[0], /unique browser test scenario name/);
});

test('allows extending ordinary unit tests without browser evidence', () => {
  const source = `assert.match(code, "import fake from 'playwright'");`;
  assert.deepEqual(
    checkTestChanges([{ path: 'packages/client/test/search.test.mjs', before: 'check();', after: source }], ''),
    [],
  );
});

test('requires an outcome and a coverage gap for new unit or API test files', () => {
  const path = 'packages/client/test/draftListLoader.test.mjs';
  const after = 'test("keeps the latest list", check);';
  const changes = [{ path, before: '', after }];
  assert.match(checkTestChanges(changes, '')[0], /Test coverage.*Regression and outcome.*Existing coverage and gap/);

  const body = `### Test coverage\n${testCoverage}`;
  assert.deepEqual(checkTestChanges(changes, body), []);
  assert.deepEqual(checkTestChanges([{ path: 'packages/server/test/fixtures/drafts.ts', before: '', after }], ''), []);

  const apiPath = 'packages/server/test/draftList.test.ts';
  const twoFiles = [...changes, { path: apiPath, before: '', after }];
  assert.equal(checkTestChanges(twoFiles, body).length, 2);
  const named = `### Test coverage\n#### ${path}\n${testCoverage}`;
  const missing = checkTestChanges(twoFiles, named);
  assert.equal(missing.length, 1);
  assert.ok(missing[0].includes(`#### ${apiPath}`));
  assert.deepEqual(checkTestChanges(twoFiles, `${named}\n#### ${apiPath}\n${testCoverage}`), []);
});
