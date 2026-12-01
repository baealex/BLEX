import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const scriptFile = /\.[cm]?[jt]sx?$/;
const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const browserScript = /^packages\/client\/scripts\/[^/]*(?:browser|smoke)[^/]*$/;
const playwrightModules = new Set(['@playwright/test', 'playwright']);
const browserEvidenceFields = [
  'Scenario and outcome',
  'Test layer',
  'Existing or replacement coverage',
  'Broken behavior check',
  'Passing check',
];
const testCoverageFields = ['Regression and outcome', 'Existing coverage and gap'];

function isTestScript(path) {
  return (
    scriptFile.test(path) &&
    (path.startsWith('packages/client/scripts/') || /(?:^|\/)(?:test|tests|e2e)\//.test(path) || testFile.test(path))
  );
}

function inspectScript(path, text) {
  let usesPlaywright = false;
  const waits = [];
  const scenarios = new Map();
  const isSmokeScript = browserScript.test(path);
  if (!isSmokeScript && !text.includes('playwright') && !text.includes('waitForTimeout')) {
    return { usesPlaywright, waits, scenarios };
  }
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);

  function inspectScenarioList(node) {
    if (
      !ts.isArrayLiteralExpression(node) ||
      (!ts.isForOfStatement(node.parent) && !ts.isReturnStatement(node.parent))
    ) {
      return;
    }
    for (const entry of node.elements) {
      if (!ts.isArrayLiteralExpression(entry) || entry.elements.length !== 2) continue;
      const [title, run] = entry.elements;
      if (!ts.isStringLiteralLike(title) || (!ts.isIdentifier(run) && !ts.isFunctionLike(run))) continue;
      scenarios.set(title.text, (scenarios.get(title.text) ?? 0) + 1);
    }
  }

  function inspectImport(specifier) {
    if (specifier && ts.isStringLiteralLike(specifier) && playwrightModules.has(specifier.text)) usesPlaywright = true;
  }

  function visit(node) {
    if (isSmokeScript) inspectScenarioList(node);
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
  return { usesPlaywright, waits, scenarios };
}

function readEvidence(body, heading) {
  const sections = new Map();
  const lines = body.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const start = lines.findIndex((line) => line.trimEnd() === heading);
  if (start === -1) return sections;
  let section = [];
  sections.set('', section);
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3}\s/.test(line)) break;
    if (line.startsWith('#### ')) {
      section = [];
      sections.set(line.slice(5).trim(), section);
    } else {
      section.push(line);
    }
  }
  return sections;
}

function missingEvidence(lines, fields) {
  return fields.filter((field) => {
    const prefix = `- **${field}**`;
    const line = lines?.find((item) => item.startsWith(prefix));
    const answer = line
      ?.slice(prefix.length)
      .replace(/^[\s:–—-]+/, '')
      .trim();
    return !answer || /^(?:n\/?a|tbd|todo|none|[-–—.]+)[.!]?$/i.test(answer);
  });
}

export function checkTestChanges(changes, pullRequestBody) {
  const diagnostics = [];
  const addedScenarios = [];
  const newTestFiles = [];
  let browserChanged = false;

  for (const { path, before, after } of changes) {
    if (!isTestScript(path) || before === after) continue;
    const original = inspectScript(path, before);
    const edited = inspectScript(path, after);
    if (!browserScript.test(path) && !original.usesPlaywright && !edited.usesPlaywright) {
      if (!before && testFile.test(path)) newTestFiles.push(path);
      continue;
    }
    browserChanged = true;

    for (const [title, count] of edited.scenarios) {
      if (count <= (original.scenarios.get(title) ?? 0)) continue;
      if (count > 1) diagnostics.push(`${path}: Use a unique browser test scenario name for "${title}".`);
      addedScenarios.push({ path, title });
    }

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

  if (pullRequestBody === undefined) return diagnostics;

  if (browserChanged) {
    const sections = readEvidence(pullRequestBody, '### Browser test evidence');
    if (addedScenarios.length === 0) {
      const missing = missingEvidence(sections.get(''), browserEvidenceFields);
      if (missing.length)
        diagnostics.push(`Fill the missing fields under Browser test evidence: ${missing.join(', ')}.`);
    }
    for (const { path, title } of addedScenarios) {
      const missing = missingEvidence(sections.get(title), browserEvidenceFields);
      if (missing.length) {
        diagnostics.push(`${path}: Under Browser test evidence, add "#### ${title}" with ${missing.join(', ')}.`);
      }
    }
  }

  if (newTestFiles.length > 0) {
    const sections = readEvidence(pullRequestBody, '### Test coverage');
    const singleFile = newTestFiles.length === 1;
    for (const path of newTestFiles) {
      const lines = sections.get(path) ?? (singleFile ? sections.get('') : undefined);
      const missing = missingEvidence(lines, testCoverageFields);
      if (missing.length) {
        diagnostics.push(
          `${path}: Under Test coverage, ${singleFile ? 'fill in' : `add "#### ${path}" with`} ${missing.join(', ')}.`,
        );
      }
    }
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
