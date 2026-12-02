// Proves stored collections feed the existing, unchanged evidence gate.
// The evidence items below are built by this test. Milestone 1 itself creates no claims and no evidence IDs.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeContentDigest, createClaimReport } from '@revenant/domain';
import type { EvidenceItem, ReportScope, SourceRecord } from '@revenant/domain';
import { toGateRecords } from '../src/db/store.ts';
import { memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub } from './support/synthetic-github.ts';

async function imported() {
  const db = memoryDb();
  const github = new SyntheticGitHub();
  const view = await runImport(db, github);
  const records = toGateRecords(db, view.id);
  const scope: ReportScope = {
    repositoryId: 'github:4242',
    repositoryFullName: 'synthetic-org/synthetic-app',
    snapshotSha: github.headSha(),
    subjectModule: 'node-sass',
    coverage: { partial: true, description: `Bounded collection ${view.id}: ${records.length} gate-eligible files.` },
  };
  return { db, view, records, scope };
}

const evidenceFor = (records: readonly SourceRecord[], path: string, line: number, id: string): EvidenceItem => ({
  id,
  recordId: records.find((r) => r.path === path)!.id,
  startLine: line,
  endLine: line,
});

describe('toGateRecords', () => {
  it('returns only the kinds the gate knows (manifests and runtime pins included, lockfiles and licenses not), with null authors and verified digests', async () => {
    const { records, view } = await imported();
    assert.deepEqual(
      records.map((r) => [r.path, r.kind]),
      [
        ['package.json', 'manifest'],
        ['.github/workflows/ci.yml', 'ci_config'],
        ['README.md', 'documentation'],
        ['docs/adr/0001-compiler.md', 'decision_record'],
        ['lib/main.js', 'source_file'],
        ['bin/cli.js', 'source_file'],
        ['src/index.js', 'source_file'],
      ],
    );
    for (const r of records) {
      assert.equal(r.author, null, r.path);
      assert.equal(r.contentDigest, computeContentDigest(r.content), r.path);
      assert.equal(r.repositoryId, 'github:4242');
      assert.equal(r.snapshotSha, view.pinnedSha);
    }
  });

  it('is accepted by the unchanged gate: an import in imported code is STATED, bounded by the source line', async () => {
    const { records, scope } = await imported();
    const store = { records, evidence: [evidenceFor(records, 'lib/main.js', 1, 'ev_main_import')] };
    const result = createClaimReport(scope, store, { kind: 'module_import', evidenceIds: ['ev_main_import'] });
    assert.equal(result.status, 'STATED');
    if (result.status === 'STATED') {
      assert.equal(result.origin, 'repository_record');
      assert.equal(result.citations[0]?.path, 'lib/main.js');
      assert.equal(result.citations[0]?.excerpt, "import sass from 'node-sass';");
      assert.equal(result.citations[0]?.url, `https://github.com/synthetic-org/synthetic-app/blob/${scope.snapshotSha}/lib/main.js#L1`);
    }
  });

  it('cannot turn an imported decision record into a maintainer rationale while authors are unknown', async () => {
    const { records, scope } = await imported();
    const adr = records.find((r) => r.kind === 'decision_record')!;
    assert.match(adr.content, /Status: Accepted/);
    const store = { records, evidence: [evidenceFor(records, adr.path, 8, 'ev_adr_rationale')] };
    const result = createClaimReport(scope, store, { kind: 'selection_rationale', evidenceIds: ['ev_adr_rationale'] });
    // The ADR text is well formed, but nothing establishes who wrote or approved it. The gate must not publish it.
    assert.notEqual(result.status, 'STATED');
    assert.equal(result.status, 'REJECTED');
  });

  it('rejects a record whose stored bytes no longer match the recorded digest', async () => {
    const { db, view, scope } = await imported();
    db.exec('DROP TRIGGER source_records_no_update'); // test-only tamper on a scratch database
    db.prepare("UPDATE source_records SET content = ? WHERE path = 'lib/main.js'").run("import sass from 'sass';\n");
    const records = toGateRecords(db, view.id);
    const store = { records, evidence: [evidenceFor(records, 'lib/main.js', 1, 'ev_main_import')] };
    const result = createClaimReport(scope, store, { kind: 'module_import', evidenceIds: ['ev_main_import'] });
    assert.equal(result.status, 'REJECTED');
    if (result.status === 'REJECTED') assert.deepEqual(result.errors.map((e) => e.code), ['digest_mismatch']);
  });
});
