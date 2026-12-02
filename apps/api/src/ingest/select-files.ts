// Deterministic, two-stage file selection.
// Stage 1 chooses files that do not depend on file contents and always includes package.json first.
// Stage 2 runs only after package.json was fetched and validated, and adds its main/bin entry points,
// index files, and framework source conventions.

import type { FileKind, OmissionReason } from '@revenant/contracts';
import { z } from 'zod';
import type { Limits } from '../config.ts';
import { displayPath, isSafePath } from './paths.ts';

export interface TreeEntry {
  readonly path: string;
  readonly mode: string;
  readonly type: string;
  readonly sha: string;
  readonly size?: number | undefined;
}

export interface Candidate {
  readonly path: string;
  readonly sha: string;
  readonly size: number | null;
  readonly kind: FileKind;
  readonly rule: string;
}

export interface Omission {
  readonly path: string;
  readonly reason: OmissionReason;
  readonly size: number | null;
  readonly gitBlobSha: string | null;
}

export interface Selection {
  readonly selected: Candidate[];
  readonly omissions: Omission[];
}

interface Match {
  readonly rank: number;
  readonly kind: FileKind;
  readonly rule: string;
}

const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']);
const RUNTIME_PINS = new Set(['.nvmrc', '.node-version', '.tool-versions']);
const ROOT_CI = new Set(['.travis.yml', 'appveyor.yml']);
/** Root Python manifests. Their presence enables the Python source stage. */
export const PYTHON_MANIFESTS: ReadonlySet<string> = new Set(['requirements.txt', 'pyproject.toml']);
const CODE_EXTENSIONS = ['.js', '.cjs', '.mjs', '.ts', '.mts', '.cts', '.jsx', '.tsx'];

/** Stage 1 rules. Returns null when a path matches no rule. */
export function matchStage1(path: string): Match | null {
  if (path === 'package.json') return { rank: 1, kind: 'manifest', rule: 'root package.json' };
  if (PYTHON_MANIFESTS.has(path)) return { rank: 1, kind: 'manifest', rule: 'root Python manifest' };
  if (LOCKFILES.has(path)) return { rank: 2, kind: 'lockfile', rule: 'root lockfile' };
  if (RUNTIME_PINS.has(path)) return { rank: 3, kind: 'runtime_pin', rule: 'root runtime pin' };
  if (ROOT_CI.has(path) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return { rank: 4, kind: 'ci_config', rule: 'CI configuration' };
  if (/^(readme|changelog)(\.[a-z0-9]+)*$/i.test(path)) return { rank: 5, kind: 'documentation', rule: 'root README or CHANGELOG' };
  if (/^(license|licence|copying)([._-][A-Za-z0-9._-]*)?$/i.test(path)) return { rank: 6, kind: 'license', rule: 'root license' };
  if (path === 'tsconfig.json') return { rank: 7, kind: 'config', rule: 'root tsconfig.json' };
  if (/^(docs\/adr|doc\/adr|docs\/decisions|adr)\/.+\.md$/i.test(path)) return { rank: 8, kind: 'decision_record', rule: 'decision record directory' };
  return null;
}

function byRankThenPath(a: { rank: number; path: string }, b: { rank: number; path: string }): number {
  return a.rank - b.rank || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/** Returns the reason a tree entry cannot be fetched as a regular file, or null if it can. */
function entryProblem(entry: TreeEntry): OmissionReason | null {
  if (entry.type === 'commit') return 'submodule';
  if (entry.mode === '120000') return 'symlink';
  return null;
}

function omission(entry: TreeEntry, reason: OmissionReason): Omission {
  return { path: displayPath(entry.path), reason, size: entry.size ?? null, gitBlobSha: entry.sha };
}

function isFetchable(entry: TreeEntry): boolean {
  return entry.type === 'blob' && (entry.mode === '100644' || entry.mode === '100755');
}

/**
 * Applies per-entry omissions, the per-file size limit and the file-count cap to ranked matches.
 * `slots` is how many files may still be selected.
 */
function finalize(
  ranked: Array<{ entry: TreeEntry; match: Match }>,
  limits: Limits,
  slots: number,
): Selection {
  const selected: Candidate[] = [];
  const omissions: Omission[] = [];
  for (const { entry, match } of ranked) {
    if (!isSafePath(entry.path)) {
      omissions.push(omission(entry, 'unsafe_path'));
      continue;
    }
    const problem = entryProblem(entry);
    if (problem !== null) {
      omissions.push(omission(entry, problem));
      continue;
    }
    if (!isFetchable(entry)) continue;
    if (entry.size !== undefined && entry.size > limits.fileBytes) {
      omissions.push(omission(entry, 'too_large'));
      continue;
    }
    if (selected.length >= slots) {
      omissions.push(omission(entry, 'file_limit'));
      continue;
    }
    selected.push({ path: entry.path, sha: entry.sha, size: entry.size ?? null, kind: match.kind, rule: match.rule });
  }
  return { selected, omissions };
}

/** Stage 1: contents-independent selection. Never looks at package.json contents. */
export function selectStage1(entries: readonly TreeEntry[], limits: Limits): Selection {
  const ranked: Array<{ entry: TreeEntry; match: Match; rank: number; path: string }> = [];
  for (const entry of entries) {
    if (entry.type === 'tree') continue;
    const match = matchStage1(entry.path);
    if (match !== null) ranked.push({ entry, match, rank: match.rank, path: entry.path });
  }
  ranked.sort(byRankThenPath);
  return finalize(ranked, limits, limits.files);
}

const ManifestSchema = z.object({ main: z.unknown().optional(), bin: z.unknown().optional() });

export interface ManifestEntryPoints {
  /** Safe, normalized `main` and `bin` strings in manifest order. Lookup keys only. */
  readonly declared: readonly string[];
}

export type ManifestResult =
  | { readonly ok: true; readonly entryPoints: ManifestEntryPoints }
  | { readonly ok: false };

/** Validates fetched package.json text. Produces lookup keys only. */
export function readManifest(text: string): ManifestResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false };
  const parsed = ManifestSchema.safeParse(json);
  if (!parsed.success) return { ok: false };
  const declared: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value !== 'string') return;
    const normalized = value.replace(/^\.\//, '');
    if (isSafePath(normalized) && !declared.includes(normalized)) declared.push(normalized);
  };
  add(parsed.data.main);
  const bin = parsed.data.bin;
  if (typeof bin === 'string') add(bin);
  else if (typeof bin === 'object' && bin !== null && !Array.isArray(bin)) {
    for (const key of Object.keys(bin).sort()) add((bin as Record<string, unknown>)[key]);
  }
  return { ok: true, entryPoints: { declared } };
}

function resolveDeclared(value: string, byPath: Map<string, TreeEntry>): TreeEntry | null {
  const attempts = [value, `${value}.js`, `${value}.cjs`, `${value}.mjs`, `${value}.ts`, `${value}/index.js`];
  for (const attempt of attempts) {
    const entry = byPath.get(attempt);
    if (entry !== undefined && entry.type === 'blob') return entry;
  }
  return null;
}

const FRAMEWORK_SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
const FRAMEWORK_EXCLUDED = /(?:^|\/)(?:node_modules|dist|build|\.next)\//;
/** Framework-convention source groups, in this order: src/app, app, src/pages, pages, src/main.*, other top-level src files. */
const FRAMEWORK_GROUPS: readonly RegExp[] = [/^src\/app\//, /^app\//, /^src\/pages\//, /^pages\//, /^src\/main\.[^/]+$/, /^src\/[^/]+$/];
/** Deterministic framework source fallback: tree order is ignored; each group is sorted by path. Reads paths only. */
export function frameworkSources(entries: readonly TreeEntry[]): TreeEntry[] {
  const candidates = entries.filter(
    (e) => e.type === 'blob' && !FRAMEWORK_EXCLUDED.test(e.path) && FRAMEWORK_SOURCE_EXTENSIONS.some((x) => e.path.endsWith(x)),
  );
  const out: TreeEntry[] = [];
  const seen = new Set<string>();
  for (const group of FRAMEWORK_GROUPS) {
    const members = candidates.filter((e) => group.test(e.path) && !seen.has(e.path)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    for (const e of members) {
      seen.add(e.path);
      out.push(e);
    }
  }
  return out;
}
const PYTHON_ENTRY_FILES = ['app.py', 'main.py', 'manage.py', 'wsgi.py', 'asgi.py', 'logic.py'];
const PYTHON_EXCLUDED = /(?:^|\/)(?:__pycache__|\.venv|venv|tests)\//;
/** Python source groups in order: named entry files, other top-level .py, src/*.py, app/*.py. setup.py is a manifest of another form and is not read. */
const PYTHON_GROUPS: readonly RegExp[] = [/^[^/]+\.py$/, /^src\/[^/]+\.py$/, /^app\/[^/]+\.py$/];
/** Deterministic Python source convention. Reads paths only. */
export function pythonSources(entries: readonly TreeEntry[]): TreeEntry[] {
  const candidates = entries.filter((e) => e.type === 'blob' && e.path.endsWith('.py') && !PYTHON_EXCLUDED.test(e.path) && e.path !== 'setup.py');
  const byPath = (a: TreeEntry, b: TreeEntry) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const out: TreeEntry[] = [];
  const seen = new Set<string>();
  const add = (e: TreeEntry) => {
    if (seen.has(e.path)) return;
    seen.add(e.path);
    out.push(e);
  };
  for (const name of PYTHON_ENTRY_FILES) {
    const e = candidates.find((c) => c.path === name);
    if (e !== undefined) add(e);
  }
  for (const group of PYTHON_GROUPS) for (const e of candidates.filter((c) => group.test(c.path)).sort(byPath)) add(e);
  return out;
}
/**
 * Python stage: runs only when a root requirements.txt or pyproject.toml is in the tree. Contents-independent.
 * `taken` lists paths already selected. Overflow past the slot cap is a file_limit omission.
 */
export function selectPythonSources(entries: readonly TreeEntry[], taken: ReadonlySet<string>, limits: Limits, slots: number): Selection {
  if (!entries.some((e) => e.type === 'blob' && PYTHON_MANIFESTS.has(e.path))) return { selected: [], omissions: [] };
  const ranked = pythonSources(entries)
    .filter((e) => !taken.has(e.path))
    .map((entry) => ({ entry, match: { rank: 10, kind: 'source_file' as const, rule: 'root Python source convention' } }));
  return finalize(ranked, limits, Math.max(0, slots));
}
/**
 * Stage 2: entry points from a validated manifest, then root `index.*` and `src/index.*`,
 * then framework source conventions (see frameworkSources). Overflow past the slot cap is a file_limit omission.
 * `taken` lists paths already selected in stage 1. `slots` is the number of files still allowed.
 */
export function selectStage2(
  entries: readonly TreeEntry[],
  manifest: ManifestEntryPoints,
  taken: ReadonlySet<string>,
  limits: Limits,
  slots: number,
): Selection {
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const ranked: Array<{ entry: TreeEntry; match: Match }> = [];
  const seen = new Set(taken);
  const push = (entry: TreeEntry, rule: string): void => {
    if (seen.has(entry.path)) return;
    seen.add(entry.path);
    ranked.push({ entry, match: { rank: 9, kind: 'source_file', rule } });
  };
  for (const declared of manifest.declared) {
    const entry = resolveDeclared(declared, byPath);
    if (entry !== null) push(entry, 'package.json main or bin');
  }
  const fallbacks = entries
    .filter((e) => e.type === 'blob' && /^(src\/)?index\.[a-z]+$/.test(e.path) && CODE_EXTENSIONS.some((x) => e.path.endsWith(x)))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const entry of fallbacks) push(entry, 'root or src index file');
  // Framework layouts (Next.js app/pages routers, Vite src/main.*) often declare no main or bin.
  for (const entry of frameworkSources(entries)) push(entry, 'framework source convention');
  return finalize(ranked, limits, Math.max(0, slots));
}
