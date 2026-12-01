import assert from 'node:assert/strict';
import test from 'node:test';

import { checkTestChanges } from './check-test-changes.mjs';

const browserScript = 'packages/client/scripts/browser-smoke.mjs';
const wait = 'await page.waitForTimeout(1200);';
const expectFocus = 'await expect(search).toBeFocused();';
const evidence = [
  '### Browser test evidence',
  '- **Scenario and outcome** Escape returns focus to the search button.',
  '- **Test layer** Focus moves through the live document and must be checked in a browser.',
  '- **Broken behavior check** Disabling focus restoration makes `toBeFocused` fail.',
  '- **Passing check** The focused browser case passes with focus restoration enabled.',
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
});

test('checks new Playwright imports and requires evidence for removing browser coverage', () => {
  const path = 'packages/client/test/search.test.mjs';
  const source = `import { expect } from '@playwright/test';\n${expectFocus}`;
  assert.equal(checkTestChanges([{ path, before: '', after: source }], '').length, 1);
  assert.equal(checkTestChanges([{ path, before: source, after: '' }], '').length, 1);
});

test('allows ordinary unit tests without browser evidence', () => {
  const source = `assert.match(code, "import fake from 'playwright'");`;
  assert.deepEqual(
    checkTestChanges([{ path: 'packages/client/test/search.test.mjs', before: '', after: source }], ''),
    [],
  );
});
