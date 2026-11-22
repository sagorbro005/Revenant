import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import { createClaimReport } from '../src/index.ts';
import type { ClaimResult, GateErrorCode } from '../src/index.ts';
import {
  BASELINE_SHA,
  FULL_NAME,
  HEAD_SCOPE,
  HEAD_SHA,
  RATIONALE_EXCERPT,
  RATIONALE_SCOPE,
  RATIONALE_SHA,
  RECORDS,
  STORE,
  withAlteredRecord,
  withEvidence,
} from './fixtures.ts';

function codes(result: ClaimResult): GateErrorCode[] {
  assert.equal(result.status, 'REJECTED');
  return result.status === 'REJECTED' ? result.errors.map((e) => e.code) : [];
}

function assertNoPublishedText(result: ClaimResult): void {
  assert.equal(result.status, 'REJECTED');
  assert.equal('text' in result, false);
  assert.equal('citations' in result, false);
}

describe('STATED: repository record of an import', () => {
  it('reports the exact import line with a citation built from the record', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] });
    assert.equal(result.status, 'STATED');
    if (result.status !== 'STATED') return;
    assert.equal(result.origin, 'repository_record');
    assert.equal(result.text, 'Repository record: src/build.js line 2 imports "node-sass" at revision 3f9c2d7e8b1a.');
    assert.deepEqual(result.citations, [
      {
        evidenceId: 'ev_build_import_node_sass',
        recordId: 'rec_head_build',
        repositoryId: 'R_kgDOrevival',
        snapshotSha: HEAD_SHA,
        sourceKind: 'source_file',
        path: 'src/build.js',
        startLine: 2,
        endLine: 2,
        contentDigest: RECORDS[0]!.contentDigest,
        excerpt: "import sass from 'node-sass';",
        url: `https://github.com/${FULL_NAME}/blob/${HEAD_SHA}/src/build.js#L2`,
      },
    ]);
  });

  it('returns a frozen view', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] });
    assert.equal(Object.isFrozen(result), true);
    if (result.status === 'STATED') assert.equal(Object.isFrozen(result.citations[0]), true);
  });
});

describe('Two questions about the same revision', () => {
  it('the valid import link cannot answer why the compiler was chosen', () => {
    const imported = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] });
    assert.equal(imported.status, 'STATED');

    const why = createClaimReport(HEAD_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: ['ev_build_import_node_sass'] });
    assert.deepEqual(codes(why), ['wrong_source_kind']);
    assertNoPublishedText(why);
  });

  it('NO EVIDENCE: reports what was searched when no decision record states the reason', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: [] });
    assert.equal(result.status, 'NO EVIDENCE');
    if (result.status !== 'NO EVIDENCE') return;
    assert.equal(
      result.text,
      'No documented reason for choosing "node-sass" was found in the 4 records searched at revision 3f9c2d7e8b1a. ' +
        'Only an accepted decision record can state that rationale, and 1 decision record was checked. ' +
        'Search coverage was complete: 4 of 4 selected files at this revision were read.',
    );
    assert.deepEqual(result.searched, {
      repositoryId: 'R_kgDOrevival',
      snapshotSha: HEAD_SHA,
      eligibleSourceKinds: ['decision_record'],
      records: [
        { recordId: 'rec_head_ci', sourceKind: 'ci_config', path: '.github/workflows/ci.yml', result: 'not_eligible' },
        { recordId: 'rec_head_readme', sourceKind: 'documentation', path: 'README.md', result: 'not_eligible' },
        { recordId: 'rec_head_adr_postcss', sourceKind: 'decision_record', path: 'docs/adr/0001-css-postprocessor.md', result: 'no_matching_decision' },
        { recordId: 'rec_head_build', sourceKind: 'source_file', path: 'src/build.js', result: 'not_eligible' },
      ],
      coverage: { partial: false, description: '4 of 4 selected files at this revision were read.' },
    });
  });

  it('NO EVIDENCE says when coverage was partial', () => {
    const scope = { ...HEAD_SCOPE, coverage: { partial: true, description: '4 of 30 selected files were read before the size limit.' } };
    const result = createClaimReport(scope, STORE, { kind: 'selection_rationale', evidenceIds: [] });
    assert.equal(result.status, 'NO EVIDENCE');
    if (result.status !== 'NO EVIDENCE') return;
    assert.match(result.text, /Search coverage was partial: 4 of 30 selected files were read before the size limit\.$/);
    assert.equal(result.searched.coverage.partial, true);
  });
});

describe('STATED: explicit, attributed rationale', () => {
  it('quotes the rationale section of an accepted decision record verbatim', () => {
    const result = createClaimReport(RATIONALE_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: ['ev_adr_compiler_rationale'] });
    assert.equal(result.status, 'STATED');
    if (result.status !== 'STATED') return;
    assert.equal(result.origin, 'maintainer_statement');
    assert.equal(
      result.text,
      `Maintainer statement by Mira Okafor in docs/adr/0002-sass-compiler.md, lines 8-9 at revision 9e8d7c6b5a4f: "${RATIONALE_EXCERPT}"`,
    );
    assert.equal(result.citations[0]!.excerpt, RATIONALE_EXCERPT);
    assert.equal(result.citations[0]!.url, `https://github.com/${FULL_NAME}/blob/${RATIONALE_SHA}/docs/adr/0002-sass-compiler.md#L8-L9`);
  });

  it('rejects a span that is inside the section but not the exact section', () => {
    const store = withEvidence({ id: 'ev_adr_compiler_partial', recordId: 'rec_variant_adr_compiler', startLine: 8, endLine: 8 });
    const result = createClaimReport(RATIONALE_SCOPE, store, { kind: 'selection_rationale', evidenceIds: ['ev_adr_compiler_partial'] });
    assert.deepEqual(codes(result), ['span_mismatch']);
  });

  it('does not answer silently when a matching record exists but was not cited', () => {
    const result = createClaimReport(RATIONALE_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: [] });
    assert.deepEqual(codes(result), ['incomplete_coverage']);
    if (result.status === 'REJECTED') assert.match(result.errors[0]!.detail, /ev_adr_compiler_rationale/);
  });

  it('rejects a decision record that is not accepted', () => {
    const variant = RECORDS.find((r) => r.id === 'rec_variant_adr_compiler')!;
    const content = variant.content.replace('Status: Accepted', 'Status: Proposed');
    const store = {
      records: RECORDS.map((r) => (r.id === variant.id ? { ...r, content, contentDigest: sha256(content) } : r)),
      evidence: STORE.evidence,
    };
    const result = createClaimReport(RATIONALE_SCOPE, store, { kind: 'selection_rationale', evidenceIds: ['ev_adr_compiler_rationale'] });
    assert.deepEqual(codes(result), ['meaning_mismatch']);
  });
});

describe('INFERRED: bounded runtime-mismatch relation', () => {
  it('states the relation, its limits and what would weaken it', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'runtime_mismatch', evidenceIds: ['ev_ci_runtime', 'ev_readme_runtime'] });
    assert.equal(result.status, 'INFERRED');
    if (result.status !== 'INFERRED') return;
    assert.equal(result.relation, 'documented_runtime_differs');
    assert.equal(
      result.text,
      'Inference: the documentation declares Node 20 (README.md line 5) and the CI configuration declares Node 24 ' +
        '(.github/workflows/ci.yml line 10) at revision 3f9c2d7e8b1a. ' +
        'These records declare different runtimes. They do not show that any build failed or that the difference causes a failure.',
    );
    assert.doesNotMatch(result.text, /build failure|mismatch behind/);
    assert.deepEqual(result.uncertainty, {
      establishes: 'The cited documentation declares Node 20 and the cited CI configuration declares Node 24 at this revision.',
      doesNotEstablish: 'That any build failed, or that the declared runtime difference causes a failure.',
      weakenedBy: [
        'A measured run on Node 20 that behaves the same as a run on Node 24.',
        'Documentation or configuration at this revision that declares Node 24 as supported.',
      ],
    });
    assert.deepEqual(result.citations.map((c) => c.evidenceId), ['ev_readme_runtime', 'ev_ci_runtime']);
  });

  it('rejects incomplete coverage of the relation', () => {
    const one = createClaimReport(HEAD_SCOPE, STORE, { kind: 'runtime_mismatch', evidenceIds: ['ev_readme_runtime'] });
    assert.deepEqual(codes(one), ['incomplete_coverage']);
  });

  it('rejects a genuine source that is not a runtime declaration', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'runtime_mismatch', evidenceIds: ['ev_readme_runtime', 'ev_build_import_node_sass'] });
    assert.deepEqual(codes(result), ['wrong_source_kind']);
    const prose = createClaimReport(HEAD_SCOPE, STORE, { kind: 'runtime_mismatch', evidenceIds: ['ev_readme_intro', 'ev_ci_runtime'] });
    assert.deepEqual(codes(prose), ['meaning_mismatch']);
  });

  it('rejects the relation when the runtimes agree', () => {
    const ci = RECORDS.find((r) => r.id === 'rec_head_ci')!;
    const content = ci.content.replace('node-version: 24', 'node-version: 20');
    const store = { records: RECORDS.map((r) => (r.id === ci.id ? { ...r, content, contentDigest: sha256(content) } : r)), evidence: STORE.evidence };
    const result = createClaimReport(HEAD_SCOPE, store, { kind: 'runtime_mismatch', evidenceIds: ['ev_readme_runtime', 'ev_ci_runtime'] });
    assert.deepEqual(codes(result), ['relation_not_satisfied']);
  });
});

describe('Evidence that resolves but does not support the claim', () => {
  it('genuine but irrelevant import', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_build_import_postcss'] });
    assert.deepEqual(codes(result), ['meaning_mismatch']);
    assertNoPublishedText(result);
  });

  it('genuine decision record about a different subject', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: ['ev_adr_postcss_rationale'] });
    assert.deepEqual(codes(result), ['meaning_mismatch']);
  });

  it('genuine documentation prose offered as a rationale', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: ['ev_readme_intro'] });
    assert.deepEqual(codes(result), ['wrong_source_kind']);
  });

  it('wrong repository', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_other_repo_import'] });
    assert.deepEqual(codes(result), ['wrong_repository']);
  });

  it('wrong revision', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_baseline_import'] });
    assert.deepEqual(codes(result), ['wrong_snapshot']);
    if (result.status === 'REJECTED') assert.match(result.errors[0]!.detail, new RegExp(BASELINE_SHA));
  });

  it('altered bytes after ingestion', () => {
    const store = withAlteredRecord('rec_head_build', { content: RECORDS[0]!.content.replace("'node-sass'", "'sass'") });
    const result = createClaimReport(HEAD_SCOPE, store, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] });
    assert.deepEqual(codes(result), ['digest_mismatch']);

    const forged = withAlteredRecord('rec_head_build', { content: `${RECORDS[0]!.content}// appended\n` });
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, forged, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'] })), ['digest_mismatch']);
  });

  it('altered decision record is reported as an integrity failure in the search', () => {
    const store = withAlteredRecord('rec_head_adr_postcss', { content: 'Subject: node-sass\n' });
    const result = createClaimReport(HEAD_SCOPE, store, { kind: 'selection_rationale', evidenceIds: [] });
    assert.equal(result.status, 'NO EVIDENCE');
    if (result.status !== 'NO EVIDENCE') return;
    assert.equal(result.searched.records.find((r) => r.recordId === 'rec_head_adr_postcss')!.result, 'integrity_failed');
    assert.equal(result.searched.coverage.partial, true);
    assert.match(result.searched.coverage.description, /docs\/adr\/0001-css-postprocessor\.md/);
    assert.match(result.text, /Search coverage was partial: .*failed the integrity check/);
  });

  it('keeps complete coverage when every decision record digest verifies', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: [] });
    assert.equal(result.status === 'NO EVIDENCE' && result.searched.coverage.partial, false);
  });

  it('invalid spans', () => {
    const bad = [
      { id: 'ev_span_past_end', recordId: 'rec_head_build', startLine: 2, endLine: 99 },
      { id: 'ev_span_zero', recordId: 'rec_head_build', startLine: 0, endLine: 2 },
      { id: 'ev_span_reversed', recordId: 'rec_head_build', startLine: 3, endLine: 2 },
      { id: 'ev_span_fraction', recordId: 'rec_head_build', startLine: 1.5, endLine: 2 },
    ];
    const store = withEvidence(...bad);
    for (const item of bad) {
      const result = createClaimReport(HEAD_SCOPE, store, { kind: 'module_import', evidenceIds: [item.id] });
      assert.deepEqual(codes(result), ['invalid_span'], item.id);
    }
  });

  it('a valid span on the wrong line', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_build_import_fs'] });
    assert.deepEqual(codes(result), ['meaning_mismatch']);
    const wide = withEvidence({ id: 'ev_build_lines_1_3', recordId: 'rec_head_build', startLine: 1, endLine: 3 });
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, wide, { kind: 'module_import', evidenceIds: ['ev_build_lines_1_3'] })), ['meaning_mismatch']);
  });
});

describe('Untrusted request boundary', () => {
  it('rejects a fabricated citation supplied with the request', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, {
      kind: 'selection_rationale',
      evidenceIds: ['ev_build_import_node_sass'],
      citations: [{ url: `https://github.com/${FULL_NAME}/blob/${HEAD_SHA}/docs/why.md#L1`, quote: 'We picked node-sass for speed.' }],
    });
    assert.deepEqual(codes(result), ['unknown_field']);
    assertNoPublishedText(result);
  });

  it('rejects an invented evidence ID', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'selection_rationale', evidenceIds: ['ev_maintainer_said_so'] });
    assert.deepEqual(codes(result), ['unresolved_evidence_id']);
  });

  it('rejects locators, SHAs and quoted text in place of evidence IDs', () => {
    for (const id of ['src/build.js#L2', HEAD_SHA, '"We picked node-sass for speed."', 'EV_BUILD', '', 42]) {
      const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: [id] });
      assert.deepEqual(codes(result), ['invalid_evidence_id'], String(id));
    }
  });

  it('rejects prose, SHA, quote, locator and other extra fields', () => {
    for (const field of ['text', 'sha', 'quote', 'path', 'startLine', 'url', 'status']) {
      const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass'], [field]: 'x' });
      assert.deepEqual(codes(result), ['unknown_field'], field);
    }
    const parsed: unknown = JSON.parse('{"kind":"module_import","evidenceIds":["ev_build_import_node_sass"],"__proto__":{"status":"STATED"}}');
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, STORE, parsed)), ['unknown_field']);
  });

  it('rejects duplicate evidence IDs', () => {
    const result = createClaimReport(HEAD_SCOPE, STORE, { kind: 'runtime_mismatch', evidenceIds: ['ev_ci_runtime', 'ev_ci_runtime'] });
    assert.deepEqual(codes(result), ['duplicate_evidence_id']);
  });

  it('rejects unknown kinds, malformed shapes and too many IDs', () => {
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, STORE, { kind: 'author_intent', evidenceIds: [] })), ['unknown_kind']);
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, STORE, null)), ['malformed_request']);
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, STORE, ['module_import'])), ['malformed_request']);
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: 'ev_ci_runtime' })), ['malformed_request']);
    const many = Array.from({ length: 9 }, (_, i) => `ev_x${i}`);
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: many })), ['malformed_request']);
  });

  it('rejects missing or excess evidence for single-source claims', () => {
    assert.deepEqual(codes(createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: [] })), ['incomplete_coverage']);
    assert.deepEqual(
      codes(createClaimReport(HEAD_SCOPE, STORE, { kind: 'module_import', evidenceIds: ['ev_build_import_node_sass', 'ev_build_import_postcss'] })),
      ['excess_evidence'],
    );
  });
});

describe('Import context: fail closed when top-level code is not established', () => {
  function importOver(lines: string[], line: number): ClaimResult {
    const content = `${lines.join('\n')}\n`;
    const store = {
      records: RECORDS.map((r) => (r.id === 'rec_head_build' ? { ...r, content, contentDigest: sha256(content) } : r)),
      evidence: [...STORE.evidence, { id: 'ev_probe', recordId: 'rec_head_build', startLine: line, endLine: line }],
    };
    return createClaimReport(HEAD_SCOPE, store, { kind: 'module_import', evidenceIds: ['ev_probe'] });
  }
  const IMPORT = "import sass from 'node-sass';";

  it('accepts an import after a closed block comment and a line comment', () => {
    assert.equal(importOver(['/* header', "import sass from 'node-sass';", '*/', '// note', IMPORT], 5).status, 'STATED');
    assert.equal(importOver(['/* a */', IMPORT], 2).status, 'STATED');
    assert.equal(importOver(['#!/usr/bin/env node', IMPORT], 2).status, 'STATED');
  });

  it('rejects a matching line inside a multiline block comment', () => {
    const result = importOver(['/*', IMPORT, '*/'], 2);
    assert.deepEqual(codes(result), ['meaning_mismatch']);
    assertNoPublishedText(result);
  });

  it('rejects a matching line inside a multiline template string', () => {
    assert.deepEqual(codes(importOver(['const doc = `', IMPORT, '`;'], 2)), ['meaning_mismatch']);
  });

  it('rejects a matching line inside a multiline quoted string or a nested block', () => {
    assert.deepEqual(codes(importOver(["const s = 'a \\", IMPORT, "b';"], 2)), ['meaning_mismatch']);
    assert.deepEqual(codes(importOver(['function f() {', IMPORT, '}'], 2)), ['meaning_mismatch']);
    assert.deepEqual(codes(importOver(['foo(', IMPORT, ')'], 2)), ['meaning_mismatch']);
  });

  it('rejects when an earlier construct cannot be classified', () => {
    assert.deepEqual(codes(importOver(['const re = /[/*]/;', IMPORT], 2)), ['meaning_mismatch']);
    assert.deepEqual(codes(importOver(['const t = `${x}`;', IMPORT], 2)), ['meaning_mismatch']);
    assert.deepEqual(codes(importOver(["const u = 'unterminated;", IMPORT], 2)), ['meaning_mismatch']);
    assert.deepEqual(codes(importOver(['}', IMPORT], 2)), ['meaning_mismatch']);
  });

  it('a template that closes before the import does not hide it', () => {
    assert.equal(importOver(['const doc = `', 'text', '`;', IMPORT], 4).status, 'STATED');
  });
});

describe('Documented runtime: whole affirmative requirement only', () => {
  function runtimeWith(readmeLine: string): ClaimResult {
    const content = `${readmeLine}\n`;
    const store = {
      records: RECORDS.map((r) => (r.id === 'rec_head_readme' ? { ...r, content, contentDigest: sha256(content) } : r)),
      evidence: [...STORE.evidence, { id: 'ev_readme_probe', recordId: 'rec_head_readme', startLine: 1, endLine: 1 }],
    };
    return createClaimReport(HEAD_SCOPE, store, { kind: 'runtime_mismatch', evidenceIds: ['ev_readme_probe', 'ev_ci_runtime'] });
  }

  it('accepts a whole requirement line', () => {
    for (const line of ['Requires Node.js 20.', 'requires node 20', '- Supports Node 22', 'Requires Node v20.11.1']) {
      assert.equal(runtimeWith(line).status, 'INFERRED', line);
    }
  });

  it('rejects negated, qualified, ranged or surrounded statements', () => {
    for (const line of [
      'Does not support Node 20.',
      'This project no longer requires Node 20.',
      'Requires Node 20 or newer.',
      'Requires Node 20+',
      'Requires Node 18 or Node 20.',
      'Requires Node 20 and npm 10.',
      'Requires Node 20 (not 24).',
      'We once said it requires Node 20.',
    ]) {
      assert.deepEqual(codes(runtimeWith(line)), ['meaning_mismatch'], line);
    }
  });
});

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}
