import assert from 'node:assert/strict';
import { test } from 'node:test';
import { styleUnitViolations } from './check-style-units.mjs';

test('accepts rem font sizes, pixel dimensions, and content-relative styles', () => {
  const source = [
    '@theme { --text-small: 0.875rem; --spacing: 4px; }',
    '.post { font-size: clamp(1rem, 0.9rem + 1vw, 2rem); line-height: 1.5; gap: 16px; }',
    '.post::before { content: "1rem"; width: 1lh; background: url(/assets/icon-1rem.svg); }',
    '.post img { max-width: 100%; min-height: calc(100vh - 16px); opacity: var(--name-1rem); }',
    '@media (width >= 640px) { .post { border-radius: 12px; } }',
    '.caption { font: italic calc(2rem / 2)/1.5 system-ui; }',
  ].join('\n');
  assert.deepEqual(styleUnitViolations('post.scss', source), []);
});

test('reports fixed font sizes, rem geometry, and rem breakpoints by line', () => {
  const source = [
    '.post { font-size: 15px; }',
    '.post { font: 15px/1.6 system-ui; }',
    '.post { padding: clamp(8px, 3vw, 1.5rem); }',
    '@media (width >= 40rem) { .post { width: 50%; } }',
    '@container (width > 30rem) { .post { width: 50%; } }',
    '@theme { --text-small--line-height: 1.25rem; }',
    '@theme { --text-shadow-md: 0 0 1rem black; }',
    '@theme { --text-small: 14px; }',
    '.caption { font: 1rem/1.5rem system-ui; }',
    '.close { line-height: 44px; }',
    '.caption { font: 1rem/24px system-ui; }',
    '@theme { --leading-small: 24px; }',
  ].join('\n');
  const violations = styleUnitViolations('post.css', source);
  assert.deepEqual(
    violations.map(({ line }) => line),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );
  assert.match(violations[2].message, /padding in \.post/);
  assert.match(violations[9].message, /unitless line height/);
});

test('checks the actual declarations from generated Tailwind selectors', () => {
  const source = String.raw`
    .text-\[1rem\]{font-size:1rem}
    .text-\[15px\]{font-size:15px}
    .w-\[2rem\]{width:2rem}
    @media(width>=40rem){.min-\[40rem\]\:block{display:block}}
  `;
  assert.deepEqual(
    styleUnitViolations('tailwind.css', source).map(({ line }) => line),
    [3, 4, 5],
  );
});

test('checks React style objects and ignores unrelated strings and objects', () => {
  const source = [
    'const text = "A 2rem font size scales with the root";',
    "const content = { fontSize: '15px', width: '2rem' };",
    "const good: CSSProperties = { fontSize: '1rem', width: '16px', lineHeight: 1.5 };",
    "const bad = { fontSize: '15px' } satisfies React.CSSProperties;",
    '<div style={{ fontSize: large ? 18 : 14, width: small ? "2rem" : "16px" }} />;',
    `<div style={{ bottom: \`calc(\${raised ? "7rem" : "24px"} + env(safe-area-inset-bottom))\` }} />;`,
    '<div style={{ lineHeight: "24px" }} />;',
  ].join('\n');
  assert.deepEqual(
    styleUnitViolations('post.tsx', source).map(({ line }) => line),
    [4, 5, 5, 6, 7],
  );
});

test('checks CSS embedded in React stylesheets', () => {
  const source = [
    'const css = `',
    '  .post { font-size: 1rem; padding: 1rem; }',
    '`;',
    `<style>{\`.post { min-height: \${height}; font-size: 15px; }\`}</style>;`,
  ].join('\n');
  assert.deepEqual(
    styleUnitViolations('post.tsx', source).map(({ line }) => line),
    [2, 4],
  );
});
