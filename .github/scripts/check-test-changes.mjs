import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const scriptFile = /\.[cm]?[jt]sx?$/;
const browserScript = /^packages\/client\/scripts\/[^/]*(?:browser|smoke)[^/]*$/;
const playwrightModules = new Set(['@playwright/test', 'playwright']);
const evidenceFields = ['Scenario and outcome', 'Test layer', 'Broken behavior check', 'Passing check'];

function isTestScript(path) {
  return (
    scriptFile.test(path) &&
    (path.startsWith('packages/client/scripts/') ||
      /(?:^|\/)(?:test|tests|e2e)\//.test(path) ||
      /\.(?:test|spec)\./.test(path))
  );
}

function inspectScript(path, text) {
  let usesPlaywright = false;
  const waits = [];
  if (!text.includes('playwright') && !text.includes('waitForTimeout')) return { usesPlaywright, waits };
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);

  function inspectImport(specifier) {
    if (specifier && ts.isStringLiteralLike(specifier) && playwrightModules.has(specifier.text)) usesPlaywright = true;
  }

  function visit(node) {
    if (ts.isImportDeclaration(node)) inspectImport(node.moduleSpecifier);
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) {
        inspectImport(node.arguments[0]);
      }
      const name = ts.isPropertyAccessExpression(callee)
        ? callee.name.text
        : ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression)
          ? callee.argumentExpression.text
          : undefined;
      if (name === 'waitForTimeout') {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        waits.push({ text: node.getText(source), line });
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return { usesPlaywright, waits };
}

function missingEvidence(body) {
  const heading = /^### Browser test evidence[\t ]*$/m.exec(body);
  if (!heading) return evidenceFields;
  const section = body
    .slice(heading.index + heading[0].length)
    .split(/^#{1,3} /m, 1)[0]
    .split(/\r?\n/);
  return evidenceFields.filter((field) => {
    const prefix = `- **${field}**`;
    const line = section.find((item) => item.startsWith(prefix));
    const answer = line
      ?.slice(prefix.length)
      .replace(/^[\s:–—-]+/, '')
      .trim();
    return !answer || /^(?:n\/?a|tbd|todo|none|[-–—.]+)$/i.test(answer);
  });
}

export function checkTestChanges(changes, pullRequestBody) {
  const diagnostics = [];
  let browserChanged = false;

  for (const { path, before, after } of changes) {
    if (!isTestScript(path) || before === after) continue;
    const original = inspectScript(path, before);
    const edited = inspectScript(path, after);
    if (!browserScript.test(path) && !original.usesPlaywright && !edited.usesPlaywright) continue;
    browserChanged = true;

    const previous = new Map();
    for (const wait of original.waits) previous.set(wait.text, (previous.get(wait.text) ?? 0) + 1);
    for (const wait of edited.waits) {
      const count = previous.get(wait.text) ?? 0;
      if (count > 0) {
        previous.set(wait.text, count - 1);
      } else {
        diagnostics.push(`${path}:${wait.line}: Replace waitForTimeout() with a wait for a response or visible state.`);
      }
    }
  }

  if (browserChanged && pullRequestBody !== undefined) {
    const missing = missingEvidence(pullRequestBody);
    if (missing.length) diagnostics.push(`Fill the missing fields under Browser test evidence: ${missing.join(', ')}.`);
  }

  return diagnostics;
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const base = git('rev-parse', '--verify', '--end-of-options', `${process.argv[2] ?? 'HEAD'}^{commit}`).trim();
  const entries = git('diff', '--name-status', '--no-renames', '-z', '--diff-filter=ADMT', base, '--').split('\0');
  const changes = new Map();
  for (let index = 0; index + 1 < entries.length; index += 2) {
    changes.set(entries[index + 1], entries[index]);
  }
  for (const path of git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)) {
    if (!changes.has(path)) changes.set(path, 'A');
  }

  const sources = [];
  for (const [path, mode] of changes) {
    if (!isTestScript(path)) continue;
    const filename = resolve(root, path);
    const before = mode === 'A' ? '' : git('show', `${base}:${path}`);
    const after =
      mode !== 'D' && lstatSync(filename, { throwIfNoEntry: false })?.isFile() ? readFileSync(filename, 'utf8') : '';
    sources.push({ path, before, after });
  }

  const body =
    process.env.GITHUB_EVENT_NAME === 'pull_request'
      ? (JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')).pull_request.body ?? '')
      : undefined;
  const diagnostics = checkTestChanges(sources, body);
  for (const diagnostic of diagnostics) console.error(diagnostic);
  if (diagnostics.length) process.exitCode = 1;
}
