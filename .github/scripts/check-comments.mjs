import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const scriptFile = /\.(?:[cm]?[jt]s|[jt]sx|jsonc)$/;
const styleFile = /\.s?css$/;
const schemaFile = /\.prisma$/;
const sqlFile = /\.sql$/;
const quotedStrings = String.raw`"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'`;
const blockComment = String.raw`/\*[\s\S]*?(?:\*/|$)`;
const slashComment = String.raw`//[^\r\n]*`;
const unquotedStyleUrl = String.raw`(?<![-\w])url\(\s*(?!["'\s])(?:\\[\s\S]|[^)\\])*\)`;
const sqlStrings = /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]/;

const excludedFiles = new Set([
  'packages/client/src/routeTree.gen.ts',
  'packages/client/styles/fonts/pretendard/pretendardvariable-dynamic-subset.css',
  'packages/server/prisma/legacy/django-3.14.sql',
  'packages/server/prisma/migrations/0001_init/migration.sql',
  'packages/server/prisma/migrations/0002_comment_deleted_at/migration.sql',
  'packages/server/prisma/migrations/0003_visit_counts/migration.sql',
]);

function checkableFile(path) {
  if (excludedFiles.has(path) || path.startsWith('packages/server/data/swagger-ui/')) return false;
  return [scriptFile, styleFile, schemaFile, sqlFile].some((extension) => extension.test(path));
}

function scriptComments(path, text) {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    false,
    path.endsWith('.jsonc') ? ts.ScriptKind.JSON : undefined,
  );
  const comments = new Map();

  function visit(node) {
    if (ts.isJSDoc(node) || ts.isJsxText(node)) return;
    if (!ts.isToken(node)) {
      node.getChildren(source).forEach(visit);
      return;
    }

    const fullStart = node.getFullStart();
    const start = node.getStart(source);
    if (start === fullStart) return;
    const trailing = ts.getTrailingCommentRanges(text, fullStart) ?? [];
    const leading = ts.getLeadingCommentRanges(text, fullStart) ?? [];
    for (const { pos, end } of [...trailing, ...leading]) {
      if (end <= start) comments.set(pos, { start: pos, end });
    }
  }

  visit(source);
  return [...comments.values()];
}

export function commentRanges(path, text) {
  if (scriptFile.test(path)) return scriptComments(path, text);

  let tokens;
  if (styleFile.test(path)) {
    const comments = path.endsWith('.scss') ? `${blockComment}|${slashComment}` : blockComment;
    tokens = new RegExp(`${unquotedStyleUrl}|${quotedStrings}|\\\\[\\s\\S]|(?<comment>${comments})`, 'gi');
  } else if (schemaFile.test(path)) {
    tokens = new RegExp(`${quotedStrings}|(?<comment>${slashComment})`, 'g');
  } else if (sqlFile.test(path)) {
    tokens = new RegExp(`${sqlStrings.source}|(?<comment>--[^\\r\\n]*|${blockComment})`, 'g');
  } else {
    return [];
  }

  const comments = [];
  for (const match of text.matchAll(tokens)) {
    if (match.groups.comment !== undefined) comments.push({ start: match.index, end: match.index + match[0].length });
  }
  return comments;
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
  }).split('\0');

  for (const path of new Set(files.filter(checkableFile))) {
    const filename = resolve(root, path);
    if (!lstatSync(filename, { throwIfNoEntry: false })?.isFile()) continue;
    const text = readFileSync(filename, 'utf8');
    for (const { start } of commentRanges(path, text)) {
      const line = text.slice(0, start).split(/\r\n|[\r\n\u2028\u2029]/).length;
      console.error(
        `${path}:${line}: Remove the source comment. Put rationale in documentation or the PR description.`,
      );
      process.exitCode = 1;
    }
  }
}
