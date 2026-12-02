// Deterministic, fail-closed readers for root Python projects. Text only: nothing here imports, evaluates or runs code.
// The gate uses readPythonImport and pythonTopLevelLines to re-derive meaning from cited bytes. The dependency readers
// only choose which questions to ask; they never support a claim on their own.

export const PYTHON_PATH = /\.py$/;

const IDENT = '[A-Za-z_][A-Za-z0-9_]*';
const DOTTED = `${IDENT}(?:\\.${IDENT})*`;
const ALIAS = `(?:[ \\t]+as[ \\t]+${IDENT})?`;
const TAIL = '[ \\t]*(?:#.*)?$';
/** `import a.b` or `import a.b as c`, one module, at column 0. */
const IMPORT = new RegExp(`^import[ \\t]+(${DOTTED})${ALIAS}${TAIL}`);
/** `from a.b import x`, `from a import x as y, z`, `from a import *`, or `from a import (` opening a list. Absolute only. */
const FROM = new RegExp(
  `^from[ \\t]+(${DOTTED})[ \\t]+import[ \\t]+(?!\\([ \\t]*\\)${TAIL})(?:\\*|${IDENT}${ALIAS}(?:[ \\t]*,[ \\t]*${IDENT}${ALIAS})*|\\((?:[ \\t]*${IDENT}${ALIAS}[ \\t]*,?)*[ \\t]*\\)?)${TAIL}`,
);

export interface PythonImport {
  /** The dotted module as written, e.g. "langchain.text_splitter". */
  readonly module: string;
  /** Its top-level package, e.g. "langchain". */
  readonly top: string;
}

/**
 * The module a single Python import line loads, or null. The line must start at column 0 (an indented import is
 * conditional, inside try, or inside a function or class), name exactly one absolute module, and contain nothing
 * but the statement and an optional comment. Relative imports, `;` chains and `import a, b` are refused.
 */
export function readPythonImport(line: string): PythonImport | null {
  const m = IMPORT.exec(line) ?? FROM.exec(line);
  if (m === null) return null;
  const module = m[1]!;
  return { module, top: module.split('.')[0]! };
}

/** PEP 503 normalization: case-insensitive, runs of "-", "_" and "." are one "-". */
export function normalizePythonName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

/**
 * For each line, whether it starts as a top-level Python statement: outside any triple-quoted string (docstring),
 * bracket nesting and backslash continuation. Deliberately narrow. It gives up (every later line is false) on an
 * unterminated single-quoted string, a backslash outside a string that does not end the line, or unbalanced closers.
 */
export function pythonTopLevelLines(lines: readonly string[]): boolean[] {
  const out: boolean[] = [];
  let triple: string | null = null;
  let depth = 0;
  let continued = false;
  let unknown = false;
  for (const line of lines) {
    out.push(!unknown && triple === null && depth === 0 && !continued);
    continued = false;
    let i = 0;
    while (i < line.length && !unknown) {
      if (triple !== null) {
        const end = indexOfUnescaped(line, triple, i);
        if (end < 0) {
          i = line.length;
          break;
        }
        triple = null;
        i = end + 3;
        continue;
      }
      const ch = line[i]!;
      if (ch === '#') break;
      if (ch === "'" || ch === '"') {
        if (line.startsWith(ch.repeat(3), i)) {
          triple = ch.repeat(3);
          i += 3;
          continue;
        }
        const end = endOfSingleQuoted(line, i);
        if (end < 0) unknown = true;
        else i = end + 1;
        continue;
      }
      if (ch === '\\') {
        if (i === line.length - 1) continued = true;
        else unknown = true;
        i += 1;
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') {
        depth -= 1;
        if (depth < 0) unknown = true;
      }
      i += 1;
    }
  }
  return out;
}

function indexOfUnescaped(line: string, needle: string, from: number): number {
  for (let j = from; j <= line.length - needle.length; j++) {
    if (line[j] === '\\') {
      j += 1;
      continue;
    }
    if (line.startsWith(needle, j)) return j;
  }
  return -1;
}

function endOfSingleQuoted(line: string, start: number): number {
  const quote = line[start];
  for (let j = start + 1; j < line.length; j++) {
    if (line[j] === '\\') {
      if (j === line.length - 1) return -1; // continues on the next line
      j += 1;
    } else if (line[j] === quote) return j;
  }
  return -1;
}

const MAX_SUBJECTS = 50;
const NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const SPEC = '(?:===|==|!=|~=|>=|<=|>|<)\\s*[A-Za-z0-9.*+!_-]+';
/** One PEP 508 requirement without a URL: name, optional extras, optional version specifiers, optional marker. */
const REQUIREMENT = new RegExp(`^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\\s*(?:\\[[A-Za-z0-9._,\\s-]*\\])?\\s*(?:${SPEC}(?:\\s*,\\s*${SPEC})*)?\\s*(?:;.*)?$`);

function requirementName(text: string): string | null {
  const t = text.trim();
  if (t === '' || t.includes('://') || t.includes('@')) return null;
  const m = REQUIREMENT.exec(t);
  return m === null || !NAME.test(m[1]!) ? null : normalizePythonName(m[1]!);
}

function splitLines(content: string): string[] {
  const out = content.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (out[out.length - 1] === '') out.pop();
  return out;
}

/**
 * Normalized names declared in an untrusted requirements.txt. Options (-r, -e, --index-url), URLs, direct references,
 * local paths, continued lines and lines that are not a plain requirement are ignored, never guessed.
 */
export function readPythonRequirements(text: string): string[] {
  const names = new Set<string>();
  let skipNext = false;
  for (const raw of splitLines(text)) {
    const continued = raw.trimEnd().endsWith('\\');
    if (skipNext || continued) {
      skipNext = continued;
      continue;
    }
    const line = raw.replace(/(?:^|\s)#.*$/, '').trim();
    if (line === '' || line.startsWith('-') || line.startsWith('.') || line.startsWith('/')) continue;
    const name = requirementName(line);
    if (name !== null) names.add(name);
  }
  return [...names].sort().slice(0, MAX_SUBJECTS);
}

/**
 * Normalized names in `[project].dependencies` of an untrusted pyproject.toml. Returns null when the table or the
 * array cannot be read with certainty (multi-line strings, a second [project] table, an unterminated array).
 * Optional dependencies and tool-specific tables (Poetry and others) are not read.
 */
export function readPyprojectDependencies(text: string): string[] | null {
  const lines = splitLines(text);
  if (lines.some((l) => l.includes('"""') || l.includes("'''"))) return null;
  const headers = lines.map((l, i) => ({ l: l.trim(), i })).filter((x) => /^\[\[?[^\]]*\]\]?\s*(?:#.*)?$/.test(x.l));
  const project = headers.filter((h) => /^\[project\]\s*(?:#.*)?$/.test(h.l));
  if (project.length !== 1) return project.length === 0 ? [] : null;
  const start = project[0]!.i;
  const end = headers.find((h) => h.i > start)?.i ?? lines.length;
  const body = lines.slice(start + 1, end);
  const at = body.findIndex((l) => /^dependencies\s*=/.test(l));
  if (at === -1) return [];
  if (body.slice(at + 1).some((l) => /^dependencies\s*=/.test(l))) return null;
  let joined = '';
  let closed = false;
  for (const l of body.slice(at)) {
    joined += `${l.replace(/\s#.*$/, '')}\n`;
    if (/\]\s*$/.test(l.replace(/\s#.*$/, ''))) {
      closed = true;
      break;
    }
  }
  const m = /^dependencies\s*=\s*\[([\s\S]*)\]\s*$/.exec(joined.trim());
  if (!closed || m === null) return null;
  const items = [...m[1]!.matchAll(/"([^"\\]*)"|'([^'\\]*)'/g)].map((x) => x[1] ?? x[2] ?? '');
  const leftover = m[1]!.replace(/"[^"\\]*"|'[^'\\]*'/g, '').replace(/[\s,]/g, '');
  if (leftover !== '') return null;
  const names = new Set<string>();
  for (const item of items) {
    const name = requirementName(item);
    if (name !== null) names.add(name);
  }
  return [...names].sort().slice(0, MAX_SUBJECTS);
}
