// Collection analysis (deliverable B). All records here are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCollection, computeContentDigest, createClaimReport, evidenceId } from '../src/index.ts';
import type { AnalysisInput, SourceRecord } from '../src/index.ts';

const SHA = 'b'.repeat(40);
const REPO = 'github:777';
let n = 0;
function rec(kind: SourceRecord['kind'], path: string, content: string, author: string | null = null): SourceRecord {
  n += 1;
  return { id: `rec_${String(n).padStart(24, '0')}`, repositoryId: REPO, snapshotSha: SHA, kind, path, author, content, contentDigest: computeContentDigest(content) };
}

const BUILD = ["'use strict';", "var sass = require('node-sass'),", "    path = require('path');", "const postcss = require('postcss');", ''].join('\n');
const README = ['# demo', '', 'Requires Node.js 20.', '', 'Works with node and sass.', ''].join('\n');
const CI = ['jobs:', '  build:', '    steps:', '      - uses: actions/setup-node@v4', '        with:', '          node-version: 24', ''].join('\n');
const MANIFEST = JSON.stringify({ name: 'demo', dependencies: { 'node-sass': '^9.0.0', postcss: '^8.0.0', 'left-pad': '1.0.0' } });

function input(records: SourceRecord[], manifestText: string | null = MANIFEST): AnalysisInput {
  return {
    repositoryId: REPO,
    repositoryFullName: 'synthetic/demo',
    snapshotSha: SHA,
    records,
    manifestText,
    coverage: { partial: true, description: 'Bounded synthetic collection.' },
    notCollected: ['issues', 'pull_requests', 'ci_runs'],
  };
}

describe('analyzeCollection: fixture-shaped repository', () => {
  const records = [rec('source_file', 'src/build.js', BUILD), rec('documentation', 'README.md', README), rec('ci_config', '.github/workflows/ci.yml', CI)];
  const a = analyzeCollection(input(records));

  it('publishes STATED imports for declared dependencies that are imported, in manifest order', () => {
    const imports = a.findings.filter((f) => f.kind === 'module_import');
    assert.deepEqual(imports.map((f) => (f.status === 'STATED' ? [f.citations[0]!.path, f.citations[0]!.startLine, f.citations[0]!.excerpt] : null)), [
      ['src/build.js', 2, "var sass = require('node-sass'),"],
      ['src/build.js', 4, "const postcss = require('postcss');"],
    ]);
    assert.ok(imports.every((f) => f.status === 'STATED' && f.origin === 'repository_record'));
  });

  it('asks the rationale question only for imported dependencies, and answers NO EVIDENCE with the search scope', () => {
    const r = a.findings.filter((f) => f.kind === 'selection_rationale');
    assert.deepEqual(r.map((f) => f.status), ['NO EVIDENCE', 'NO EVIDENCE']);
    const first = r[0]!;
    assert.ok(first.status === 'NO EVIDENCE');
    if (first.status === 'NO EVIDENCE') {
      assert.equal(first.searched.records.length, 3);
      assert.deepEqual(first.searched.eligibleSourceKinds, ['decision_record']);
      assert.equal(first.searched.coverage.partial, true);
    }
    assert.equal(a.subjects.includes('left-pad'), true);
    assert.equal(r.length, 2, 'left-pad is declared but not imported in the stored files, so no question is asked about it');
  });

  it('publishes one INFERRED runtime mismatch between README line 3 and CI line 6, with its limits', () => {
    const m = a.findings.filter((f) => f.kind === 'runtime_mismatch');
    assert.equal(m.length, 1);
    const f = m[0]!;
    assert.ok(f.status === 'INFERRED');
    if (f.status === 'INFERRED') {
      assert.deepEqual(f.citations.map((c) => [c.path, c.startLine]), [['README.md', 3], ['.github/workflows/ci.yml', 6]]);
      assert.match(f.uncertainty.doesNotEstablish, /failed/);
    }
  });

  it('counts gate rejections and skipped candidates separately, without listing them', () => {
    // README line 5 ("Works with node and sass.") is sent to the gate twice and rejected both times: paired with the
    // CI line (no single runtime declaration), and paired with the node-sass import as an adapter question (not an
    // affirmative "uses/requires ..." line).
    assert.equal(a.unlistedRejectionCount, 2);
    // "path" (line 3, a continuation declarator) is not a declared dependency, so it is never sent to the gate.
    assert.equal(a.skippedCandidateCount, 1);
    assert.equal(a.suppressed.length, 0);
  });

  it('every published finding is exactly what a fresh gate call returns', () => {
    for (const f of a.findings) {
      const ids = f.status === 'NO EVIDENCE' ? [] : f.citations.map((c) => c.evidenceId);
      const evidence = f.status === 'NO EVIDENCE' ? [] : f.citations.map((c) => ({ id: c.evidenceId, recordId: c.recordId, startLine: c.startLine, endLine: c.endLine }));
      const subject = f.kind === 'runtime_mismatch' ? 'node' : f.status === 'STATED' ? /"([^"]+)"/.exec(f.text)![1]! : /about ([^ ]+) |"([^"]+)"/.exec(f.text)?.[1] ?? '';
      if (f.kind === 'selection_rationale') continue; // its subject is not in the text; covered by the determinism test
      const again = createClaimReport(
        { repositoryId: REPO, repositoryFullName: 'synthetic/demo', snapshotSha: SHA, subjectModule: subject, coverage: { partial: true, description: 'Bounded synthetic collection.' } },
        { records, evidence },
        { kind: f.kind, evidenceIds: ids },
      );
      assert.deepEqual(again, f);
    }
  });

  it('is deterministic, with server-issued evidence IDs derived from record and span', () => {
    assert.deepEqual(analyzeCollection(input(records)), a);
    const imp = a.findings.find((f) => f.kind === 'module_import');
    assert.ok(imp !== undefined && imp.status === 'STATED');
    if (imp?.status === 'STATED') assert.equal(imp.citations[0]!.evidenceId, evidenceId(records[0]!.id, 2, 2));
  });

  it('orders recovery steps: reproduce first, then the runtime decision, then rationale, then history', () => {
    assert.deepEqual(a.steps.map((s) => s.id.replace(/-\d+$/, '')), ['reproduce', 'runtime', 'rationale', 'rationale', 'history']);
    assert.equal(a.steps[0]!.availability, 'not_available');
    assert.match(a.steps[0]!.availabilityNote, /static analysis only/);
    const runtime = a.steps[1]!;
    assert.deepEqual(runtime.basis, [{ type: 'finding', index: a.findings.findIndex((f) => f.kind === 'runtime_mismatch') }]);
    assert.ok(a.steps.every((s, i) => s.order === i + 1));
    assert.ok(a.steps.every((s) => s.availability !== ('executed' as never)));
  });
});

describe('analyzeCollection: what must not become a finding', () => {
  it('a CI matrix expression gives no runtime finding', () => {
    const ci = CI.replace('node-version: 24', 'node-version: ${{ matrix.node }}');
    const a = analyzeCollection(input([rec('documentation', 'README.md', README), rec('ci_config', '.github/workflows/ci.yml', ci)]));
    assert.equal(a.findings.filter((f) => f.kind === 'runtime_mismatch').length, 0);
  });

  it('matching runtimes are listed as checked but not published', () => {
    const a = analyzeCollection(input([rec('documentation', 'README.md', README), rec('ci_config', '.github/workflows/ci.yml', CI.replace('24', '20'))]));
    assert.equal(a.findings.length, 0);
    assert.deepEqual(a.suppressed.map((s) => [s.kind, s.errors.map((e) => e.code)]), [['runtime_mismatch', ['relation_not_satisfied']]]);
  });

  it('an import of an undeclared module is not a finding', () => {
    const a = analyzeCollection(input([rec('source_file', 'src/build.js', BUILD)], JSON.stringify({ dependencies: {} })));
    assert.equal(a.findings.length, 0);
    assert.match(a.notes.join(' '), /declares no runtime dependencies/);
  });

  it('a require inside a comment block is checked, suppressed with the gate reason, and not published', () => {
    const src = ['/*', "var sass = require('node-sass'),", '*/', ''].join('\n');
    const a = analyzeCollection(input([rec('source_file', 'src/old.js', src)]));
    assert.equal(a.findings.length, 0);
    assert.deepEqual(a.suppressed.map((s) => [s.subject, s.errors.map((e) => e.code), s.pointers[0]!.startLine]), [['node-sass', ['meaning_mismatch'], 2]]);
  });

  it('an accepted ADR without an author is suppressed, not published as a rationale, and not answered as NO EVIDENCE', () => {
    const adr = ['# ADR 1', '', 'Subject: node-sass', 'Status: Accepted', '', '## Rationale', '', 'We picked it for speed.', ''].join('\n');
    const a = analyzeCollection(input([rec('source_file', 'src/build.js', BUILD), rec('decision_record', 'docs/adr/0001.md', adr)]));
    const rationale = a.findings.filter((f) => f.kind === 'selection_rationale');
    assert.deepEqual(rationale.map((f) => f.status), ['NO EVIDENCE'], 'only postcss gets NO EVIDENCE');
    const s = a.suppressed.find((x) => x.kind === 'selection_rationale')!;
    assert.equal(s.subject, 'node-sass');
    assert.match(s.errors[0]!.detail, /no recorded author/);
    assert.deepEqual(s.pointers.map((p) => [p.path, p.startLine, p.endLine]), [['docs/adr/0001.md', 8, 8]]);
  });

  it('tampered bytes publish nothing from that record and are surfaced as an integrity failure', () => {
    const good = rec('source_file', 'src/build.js', BUILD);
    const tampered = { ...good, content: BUILD.replace('postcss', 'p0stcss') };
    const a = analyzeCollection(input([tampered]));
    assert.equal(a.findings.filter((f) => f.kind === 'module_import').length, 0);
    assert.ok(a.suppressed.length >= 1);
    assert.ok(a.suppressed.every((s) => s.errors.some((e) => e.code === 'digest_mismatch')));
    assert.ok(a.suppressed.every((s) => /integrity/.test(s.why)));
  });

  it('a hostile or invalid package.json asks no dependency questions', () => {
    for (const m of ['{ nope', '[]', '{"dependencies": ["node-sass"]}', null]) {
      const a = analyzeCollection(input([rec('source_file', 'src/build.js', BUILD)], m));
      assert.equal(a.findings.length, 0, String(m));
      assert.match(a.notes.join(' '), /No valid package\.json/);
    }
    const weird = analyzeCollection(input([rec('source_file', 'src/build.js', BUILD)], JSON.stringify({ dependencies: { '../../etc': '1', 'node-sass': '1', 'A B': '1' } })));
    assert.deepEqual(weird.subjects, ['node-sass']);
  });

  it('records from another repository or revision are never cited', () => {
    const other = { ...rec('source_file', 'src/build.js', BUILD), snapshotSha: 'c'.repeat(40) };
    const a = analyzeCollection(input([other]));
    assert.equal(a.findings.filter((f) => f.kind === 'module_import').length, 0);
  });
});
describe('analyzeCollection: Next.js layout without main or bin (BuyWise-AI audit, SYNTHETIC)', () => {
  const NEXT_MANIFEST = JSON.stringify({ name: 'next-app', private: true, scripts: { dev: 'next dev' }, dependencies: { next: '15.0.0', react: '19.0.0', 'react-dom': '19.0.0' } });
  const PAGE = ["'use client';", "import React from 'react';", "import Link from 'next/link';", '', 'export default function Page() {', '  return null;', '}', ''].join('\n');
  it('publishes a STATED module_import citing src/app/page.tsx for a declared dependency', () => {
    const a = analyzeCollection(input([rec('source_file', 'src/app/page.tsx', PAGE)], NEXT_MANIFEST));
    const react = a.findings.filter((f) => f.kind === 'module_import' && f.status === 'STATED' && f.citations[0]!.path === 'src/app/page.tsx' && f.citations[0]!.excerpt === "import React from 'react';");
    assert.equal(react.length, 1, JSON.stringify(a.findings.filter((f) => f.kind === 'module_import')));
    assert.equal(react[0]!.status === 'STATED' ? react[0]!.citations[0]!.startLine : null, 2);
  });
  it('publishes no module_import when no source file is stored, even though dependencies are declared', () => {
    const a = analyzeCollection(input([rec('documentation', 'README.md', '# next-app\n')], NEXT_MANIFEST));
    assert.equal(a.findings.filter((f) => f.kind === 'module_import').length, 0);
  });
  it('does not cite an unrelated stored source file that imports nothing declared', () => {
    const a = analyzeCollection(input([rec('source_file', 'src/app/util.ts', "import fs from 'node:fs';\nexport const x = fs;\n")], NEXT_MANIFEST));
    assert.equal(a.findings.filter((f) => f.kind === 'module_import').length, 0);
  });
});
