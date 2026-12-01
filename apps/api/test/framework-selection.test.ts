// Framework source fallback and unread-blob disclosure (BuyWise-AI audit, December 1). All repositories are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FindingsResponseSchema } from '@revenant/contracts';
import { DEFAULT_LIMITS } from '../src/config.ts';
import { collectionFindings } from '../src/findings.ts';
import { UNREAD_PHRASE, unreadBlobCount } from '../src/ingest/collect.ts';
import { frameworkSources, selectStage2 } from '../src/ingest/select-files.ts';
import type { TreeEntry } from '../src/ingest/select-files.ts';
import { listCollectionRecords } from '../src/db/store.ts';
import { memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub, defaultRepo } from './support/synthetic-github.ts';

const NEXT_MANIFEST = JSON.stringify({ name: 'next-app', private: true, scripts: { dev: 'next dev', build: 'next build' }, dependencies: { next: '15.0.0', react: '19.0.0', 'react-dom': '19.0.0' } }, null, 2) + '\n';
const PAGE = "'use client';\nimport React from 'react';\nimport Link from 'next/link';\n\nexport default function Page() {\n  return null;\n}\n";
/** Shaped like BuyWise-AI: a root Next.js app router project with no main or bin, plus files no rule selects. */
function nextApp() {
  return [
    { path: 'package.json', content: NEXT_MANIFEST },
    { path: 'README.md', content: '# next-app\n' },
    { path: 'tsconfig.json', content: '{}\n' },
    { path: 'src/app/page.tsx', content: PAGE },
    { path: 'src/app/layout.tsx', content: 'export default function Layout() { return null; }\n' },
    { path: 'src/app/styles.css', content: 'body{}\n' },
    { path: 'src/components/Button.tsx', content: 'export const Button = null;\n' },
    { path: 'tests/page.test.ts', content: 'export {};\n' },
    { path: 'scripts/seed.js', content: 'console.log(1);\n' },
    { path: 'public/logo.svg', content: '<svg/>\n' },
    { path: '.next/server/app/page.js', content: 'compiled\n' },
    { path: 'node_modules/react/index.js', content: 'vendored\n' },
    { path: 'src/app/dist/out.js', content: 'built\n' },
  ];
}
const blob = (path: string): TreeEntry => ({ path, mode: '100644', type: 'blob', sha: 'a'.repeat(40), size: 10 });

describe('Framework source convention (stage 2 fallback)', () => {
  it('orders groups src/app, app, src/pages, pages, src/main.*, other top-level src files, each sorted by path', () => {
    const entries = ['src/z.ts', 'pages/index.jsx', 'src/main.tsx', 'app/b.tsx', 'src/pages/a.tsx', 'src/app/z/page.tsx', 'src/app/a.tsx', 'app/a.ts', 'src/lib/deep.ts'].map(blob);
    assert.deepEqual(frameworkSources(entries).map((e) => e.path), [
      'src/app/a.tsx', 'src/app/z/page.tsx', 'app/a.ts', 'app/b.tsx', 'src/pages/a.tsx', 'pages/index.jsx', 'src/main.tsx', 'src/z.ts',
    ]);
    assert.deepEqual(frameworkSources([...entries].reverse()).map((e) => e.path), frameworkSources(entries).map((e) => e.path), 'tree order does not matter');
  });
  it('excludes node_modules, dist, build and .next at any depth, non-code extensions, and non-blobs', () => {
    const entries = [
      'node_modules/x/src/app/a.ts', 'src/app/node_modules/x.js', 'app/dist/a.js', 'dist/src/main.js', 'src/app/build/x.ts', 'build/app/a.ts',
      '.next/app/page.js', 'app/.next/x.js', 'src/app/a.css', 'src/app/a.d.mts', 'src/main.py', 'src/app/ok.mjs',
    ].map(blob);
    entries.push({ path: 'src/app/link.ts', mode: '120000', type: 'blob', sha: 'b'.repeat(40) }, { path: 'app/sub', mode: '160000', type: 'commit', sha: 'c'.repeat(40) });
    assert.deepEqual(frameworkSources(entries).map((e) => e.path), ['src/app/link.ts', 'src/app/ok.mjs'], 'the symlink is listed here and becomes a symlink omission in finalize');
    const s = selectStage2(entries, { declared: [] }, new Set(), DEFAULT_LIMITS, 30);
    assert.deepEqual(s.selected.map((c) => c.path), ['src/app/ok.mjs']);
    assert.deepEqual(s.omissions.map((o) => [o.path, o.reason]), [['src/app/link.ts', 'symlink']]);
  });
  it('ranks after main/bin and index files, does not repeat them, and labels the rule', () => {
    const entries = ['lib/main.js', 'src/index.ts', 'src/app/page.tsx', 'src/other.ts'].map(blob);
    const s = selectStage2(entries, { declared: ['lib/main.js'] }, new Set(), DEFAULT_LIMITS, 30);
    assert.deepEqual(s.selected.map((c) => [c.path, c.rule]), [
      ['lib/main.js', 'package.json main or bin'],
      ['src/index.ts', 'root or src index file'],
      ['src/app/page.tsx', 'framework source convention'],
      ['src/other.ts', 'framework source convention'],
    ]);
  });
  it('respects the slot cap (overflow is file_limit) and the per-file size limit (too_large)', () => {
    const entries = [blob('src/app/a.tsx'), blob('src/app/b.tsx'), { ...blob('src/app/c.tsx'), size: 5000 }, blob('src/app/d.tsx')];
    const s = selectStage2(entries, { declared: [] }, new Set(), { ...DEFAULT_LIMITS, fileBytes: 1000 }, 2);
    assert.deepEqual(s.selected.map((c) => c.path), ['src/app/a.tsx', 'src/app/b.tsx']);
    assert.deepEqual(s.omissions.map((o) => [o.path, o.reason]), [['src/app/c.tsx', 'too_large'], ['src/app/d.tsx', 'file_limit']]);
  });
});

describe('Next.js layout without main or bin (BuyWise-AI shape, SYNTHETIC)', () => {
  it('stores src/app/page.tsx by framework convention and publishes a STATED import of a declared dependency', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: nextApp() })));
    assert.equal(view.status, 'completed', JSON.stringify(view.error));
    const stored = listCollectionRecords(db, view.id).map((r) => [r.path, r.kind]);
    assert.deepEqual(stored, [
      ['package.json', 'manifest'], ['README.md', 'documentation'], ['tsconfig.json', 'config'],
      ['src/app/layout.tsx', 'source_file'], ['src/app/page.tsx', 'source_file'],
    ]);
    const files = view.coverage.find((c) => c.source === 'files')!;
    assert.equal(files.state, 'complete');
    // 13 blobs: 5 stored, 8 unread (styles.css, Button.tsx, tests, scripts, public, .next, node_modules, src/app/dist).
    assert.match(files.note, /^5 selected files stored \(8 other tree blobs did not match selection rules and were not read\)\. The listed tree has 13 file blobs; this coverage state counts rule-matched files only, not every file in the tree\.$/);
    assert.equal(unreadBlobCount(files.note), 8);
    const r = collectionFindings(db, view.id);
    assert.equal(r.kind, 'ok');
    if (r.kind !== 'ok') return;
    const f = FindingsResponseSchema.parse(r.body);
    const react = f.findings.filter((x) => x.kind === 'module_import' && x.status === 'STATED' && x.citations[0]!.path === 'src/app/page.tsx' && x.citations[0]!.startLine === 2);
    assert.equal(react.length, 1, JSON.stringify(f.findings.map((x) => [x.kind, x.status])));
    assert.ok(f.notes.includes('Findings cover only the 5 stored file(s), not the whole repository. 8 tree file(s) matched no selection rule and were not read.'), JSON.stringify(f.notes));
    assert.ok(!f.notes.some((n) => n.includes('No source files were stored')), 'source files were stored');
  });
});

describe('Unread tree blob disclosure (SYNTHETIC)', () => {
  it('counts blobs no rule matched, separately from omissions, when selection stops short of all blobs', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: nextApp() })), { limits: { files: 4 } });
    const files = view.coverage.find((c) => c.source === 'files')!;
    assert.equal(files.state, 'partial');
    assert.equal(files.returned, 4);
    assert.deepEqual(view.omissions.map((o) => [o.path, o.reason]), [['src/app/page.tsx', 'file_limit']]);
    assert.match(files.note, /^4 selected files stored \(8 other tree blobs did not match selection rules and were not read\)\. 1 omitted \(file_limit 1\)\./, 'the capped file is an omission, not an unread blob');
  });
  it('says nothing about unread blobs when every blob was stored', async () => {
    const db = memoryDb();
    const all = [{ path: 'package.json', content: '{"name":"x","main":"index.js"}\n' }, { path: 'index.js', content: 'module.exports = 1;\n' }, { path: 'README.md', content: '# x\n' }];
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: all })));
    const files = view.coverage.find((c) => c.source === 'files')!;
    assert.equal(files.note, '3 selected files stored.');
    assert.equal(unreadBlobCount(files.note), 0);
    const r = collectionFindings(db, view.id);
    assert.ok(r.kind === 'ok' && !r.body.notes.some((n) => n.startsWith('Findings cover only')), 'no scope note when nothing was left unread');
  });
  it('flags zero stored source files despite a valid root package.json', async () => {
    const db = memoryDb();
    const noSource = [{ path: 'package.json', content: NEXT_MANIFEST }, { path: 'README.md', content: '# x\n' }, { path: 'lib/deep/thing.ts', content: "import React from 'react';\n" }];
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: noSource })));
    const r = collectionFindings(db, view.id);
    assert.equal(r.kind, 'ok');
    if (r.kind !== 'ok') return;
    assert.equal(r.body.findings.filter((x) => x.kind === 'module_import').length, 0);
    assert.ok(
      r.body.notes.includes(
        'Findings cover only the 2 stored file(s), not the whole repository. 1 tree file(s) matched no selection rule and were not read. No source files were stored, so imports were not checked in any source code; an empty module_import list does not mean the repository imports nothing.',
      ),
      JSON.stringify(r.body.notes),
    );
  });
  it('the phrase read back by findings is the one the collector writes', () => {
    assert.equal(unreadBlobCount(`1 selected files stored (12 ${UNREAD_PHRASE}).`), 12);
    assert.equal(unreadBlobCount('1 selected files stored. 12 other things.'), 0);
  });
});
