import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import ts from 'typescript';

const stylesheet = /\.s?css$/;
const script = /\.[jt]sx?$/;
const stylesheetLiteral = /\{\s*[\w-]+\s*:/;
const layoutQuery = /^(?:media|container|custom-media)$/i;
const fontSizeToken = /^--text-(?!shadow(?:-|$))[a-z\d]+(?:-[a-z\d]+)*$/;
const lineHeightToken = /^--(?:leading-[\w-]+|text-[\w-]+--line-height)$/;
const cssValues =
  /url\((?:\\[\s\S]|[^)\\])*\)|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|--[\w-]+|(?<![\w.#])(?:\d*\.)?\d+(?:e[+-]?\d+)?(rem|px)(?![\w-])/gi;

function hasUnit(value, unit) {
  return [...value.matchAll(cssValues)].some(([, matchedUnit]) => matchedUnit?.toLowerCase() === unit);
}

function fontShorthandSeparator(value) {
  let nesting = 0;
  for (const { 0: token, index } of value.matchAll(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[()/]/g)) {
    if (token === '(') nesting += 1;
    if (token === ')') nesting -= 1;
    if (token === '/' && nesting === 0) return index;
  }
  return value.length;
}

function checkCss(path, source, report) {
  const css = postcss.parse(source, { from: path });
  css.walkDecls(({ prop, value, parent, source }) => {
    const name = prop.toLowerCase();
    const context = parent.type === 'rule' ? `${prop} in ${parent.selector}` : prop;
    if (name === 'font-size' || fontSizeToken.test(name)) {
      if (hasUnit(value, 'px')) report(source.start.line, `Use rem for font size (${context}).`);
    } else if (name === 'line-height' || lineHeightToken.test(name)) {
      if (hasUnit(value, 'px') || hasUnit(value, 'rem')) {
        report(source.start.line, `Use a unitless line height (${context}).`);
      }
    } else if (name === 'font') {
      const separator = fontShorthandSeparator(value);
      if (hasUnit(value.slice(0, separator), 'px')) report(source.start.line, `Use rem for font size (${context}).`);
      const lineHeightAndFamily = value.slice(separator + 1);
      if (hasUnit(lineHeightAndFamily, 'px') || hasUnit(lineHeightAndFamily, 'rem')) {
        report(source.start.line, `Use a unitless line height (${context}).`);
      }
    } else if (hasUnit(value, 'rem')) {
      report(source.start.line, `Use rem only for font size (${context}).`);
    }
  });
  css.walkAtRules(({ name, params, source }) => {
    if (layoutQuery.test(name) && hasUnit(params, 'rem')) {
      report(source.start.line, `Use px for fixed breakpoints (@${name} ${params}).`);
    }
  });
}

function usesStyleUnit(node, unit, implicitPixels = false) {
  if (ts.isStringLiteralLike(node)) return hasUnit(node.text, unit);
  if (ts.isNumericLiteral(node)) return implicitPixels && Number(node.text) !== 0;
  if (ts.isConditionalExpression(node)) {
    return usesStyleUnit(node.whenTrue, unit, implicitPixels) || usesStyleUnit(node.whenFalse, unit, implicitPixels);
  }
  if (ts.isParenthesizedExpression(node)) return usesStyleUnit(node.expression, unit, implicitPixels);
  if (ts.isTemplateExpression(node)) {
    return (
      hasUnit(node.head.text, unit) ||
      node.templateSpans.some(
        ({ expression, literal }) => hasUnit(`0${literal.text}`, unit) || usesStyleUnit(expression, unit),
      )
    );
  }
  return false;
}

function checkScript(path, source, report) {
  const script = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false);
  const lineAt = (node) => script.getLineAndCharacterOfPosition(node.getStart(script)).line + 1;
  const styleObjects = new Set();

  function checkInlineStyle(node) {
    if (ts.isObjectLiteralExpression(node)) styleObjects.add(node);
    if (ts.isConditionalExpression(node)) {
      checkInlineStyle(node.whenTrue);
      checkInlineStyle(node.whenFalse);
    }
    if (ts.isParenthesizedExpression(node)) checkInlineStyle(node.expression);
  }

  function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(script) === 'style') {
      if (node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        checkInlineStyle(node.initializer.expression);
      }
    }
    if (
      (ts.isVariableDeclaration(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) &&
      /^(?:React\.)?CSSProperties$/.test(node.type?.getText(script) ?? '')
    ) {
      const expression = ts.isVariableDeclaration(node) ? node.initializer : node.expression;
      if (expression) checkInlineStyle(expression);
    }
    const css = ts.isStringLiteralLike(node)
      ? node.text
      : ts.isTemplateExpression(node)
        ? node.head.text + node.templateSpans.map(({ literal }) => `0${literal.text}`).join('')
        : '';
    if (stylesheetLiteral.test(css) && /\d(?:px|rem)\b/i.test(css)) {
      checkCss(path, css, (line, message) => report(lineAt(node) + line - 1, message));
    }
    ts.forEachChild(node, visit);
  }

  visit(script);
  for (const { properties } of styleObjects) {
    for (const property of properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = property.name.getText(script).replace(/^['"]|['"]$/g, '');
      const value = property.initializer;
      if (name === 'fontSize') {
        if (usesStyleUnit(value, 'px', true)) report(lineAt(property), 'Use rem for fontSize.');
      } else if (name === 'lineHeight') {
        if (usesStyleUnit(value, 'px') || usesStyleUnit(value, 'rem')) {
          report(lineAt(property), 'Use a unitless lineHeight.');
        }
      } else if (usesStyleUnit(value, 'rem')) {
        report(lineAt(property), `Use rem only for font size (${name}).`);
      }
    }
  }
}

export function styleUnitViolations(path, source) {
  const violations = [];
  const report = (line, message) => violations.push({ line, message });
  if (stylesheet.test(path)) checkCss(path, source, report);
  else if (script.test(path)) checkScript(path, source, report);
  return violations.sort((a, b) => a.line - b.line);
}

function sourceStyles(root) {
  const files = execFileSync(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'packages/client/src',
      'packages/client/styles',
    ],
    { cwd: root, encoding: 'utf8' },
  ).split('\0');
  return [...new Set(files)].filter(
    (path) =>
      (stylesheet.test(path) || script.test(path)) && !path.startsWith('packages/client/styles/fonts/pretendard/'),
  );
}

function builtStyles(root) {
  const output = 'packages/server/dist/client/';
  const manifest = JSON.parse(readFileSync(resolve(root, output, '.vite/manifest.json'), 'utf8'));
  const styles = manifest['src/appearance/site-client.ts']?.css;
  if (!styles?.length) throw new Error('Missing shared theme stylesheet. Run pnpm build:client first.');
  return styles.map((file) => output + file);
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files = process.argv.includes('--built') ? builtStyles(root) : sourceStyles(root);
  for (const path of files) {
    const filename = resolve(root, path);
    if (!lstatSync(filename, { throwIfNoEntry: false })?.isFile()) continue;
    const source = readFileSync(filename, 'utf8');
    for (const { line, message } of styleUnitViolations(path, source)) {
      console.error(`${path}:${line}: ${message}`);
      process.exitCode = 1;
    }
  }
}
