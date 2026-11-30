import assert from 'node:assert/strict';
import test from 'node:test';

import { commentRanges } from './check-comments.mjs';

function commentsIn(path, text) {
  return commentRanges(path, text).map(({ start, end }) => text.slice(start, end));
}

test('checks script comments without matching strings, regular expressions, or JSX text', () => {
  const source = [
    '/** @returns A label. */',
    'const url = "https://blex.me/*"; // trailing',
    'const regex = /[/*]/;',
    `const template = \`/* text */ \${1 /* template expression */}\`;`,
    'const label = <p title="/**/">// text {/* JSX comment */}</p>;',
    '// end of file',
  ].join('\n');

  assert.deepEqual(commentsIn('label.tsx', source), [
    '/** @returns A label. */',
    '// trailing',
    '/* template expression */',
    '/* JSX comment */',
    '// end of file',
  ]);
});

test('checks style comments while preserving quoted content and URLs', () => {
  const source = [
    'a { background: url(https://blex.me/a.svg); content: "/* text */"; }',
    '.button { color: var(/* inline */ --text); }',
    '// Sass comment',
  ].join('\n');

  assert.deepEqual(commentsIn('page.scss', source), ['/* inline */', '// Sass comment']);
  assert.deepEqual(commentsIn('page.css', source), ['/* inline */']);
});

test('checks Prisma and SQLite comments while preserving quoted values', () => {
  assert.deepEqual(commentsIn('schema.prisma', 'provider = "https://blex.me"\n/// description'), ['/// description']);
  assert.deepEqual(commentsIn('migration.sql', "SELECT 'it''s -- text', [/* column */]; -- note\n/* block */"), [
    '-- note',
    '/* block */',
  ]);
});

test('checks JSONC comments without matching string contents', () => {
  const source = '{"url": "https://blex.me", /* inline */ "value": true} // trailing';
  assert.deepEqual(commentsIn('biome.jsonc', source), ['/* inline */', '// trailing']);
});
