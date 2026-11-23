// observed_failure claims and the restored verdict (deliverable C). Records are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeContentDigest, createClaimReport, observeFailure, runLogRecord, verdictFor } from '../src/index.ts';
import type { ClaimResult, RunSummary, SourceRecord } from '../src/index.ts';

const SNAP = 'd'.repeat(40);
const REPO = 'synthetic:revival-sass-demo';
const SCOPE = { repositoryId: REPO, repositoryFullName: null, snapshotSha: SNAP, subjectModule: 'sass', coverage: { partial: false, description: 'All fixture files.' } };
const RUN = 'run_' + 'a'.repeat(24);
const BUILD = [
  "'use strict';", "const fs = require('fs');", "const path = require('path');", "const util = require('util');", "const sass = require('sass');", '',
  'function buildTheme(name, outDir) {', '  const input = name;', '  if (!util.isString(name)) {', "    throw new TypeError('x');", '  }', '}', '',
].join('\n');
const src = (content = BUILD, path = 'scripts/build-theme.js'): SourceRecord => ({
  id: 'rec_' + 'b'.repeat(24), repositoryId: REPO, snapshotSha: SNAP, kind: 'source_file', path, author: null, content, contentDigest: computeContentDigest(content),
});
const LOG = [
  '+ npm run build', '', '> revival-sass-demo@1.0.0 build', '> node scripts/build-theme.js', '',
  '/home/node/app/scripts/build-theme.js:9', '  if (!util.isString(name)) {', '            ^', '',
  'TypeError: util.isString is not a function', '    at buildTheme (/home/node/app/scripts/build-theme.js:9:13)', '    at Object.<anonymous> (/home/node/app/scripts/build-theme.js:30:5)', '',
].join('\n');
const log = (over: Partial<Parameters<typeof runLogRecord>[0]> = {}) =>
  runLogRecord({ runId: RUN, step: 'build', exitCode: 1, appRoot: '/home/node/app', log: LOG, repositoryId: REPO, snapshotSha: SNAP, ...over });
const codes = (r: ClaimResult | null) => (r !== null && r.status === 'REJECTED' ? r.errors.map((e) => e.code) : []);

function ask(records: SourceRecord[], logLines: [number, number], srcLine: number): ClaimResult {
  const l = records.find((r) => r.kind === 'run_log')!;
  const s = records.find((r) => r.kind === 'source_file')!;
  return createClaimReport(SCOPE, {
    records,
    evidence: [{ id: 'ev_log', recordId: l.id, startLine: logLines[0], endLine: logLines[1] }, { id: 'ev_src', recordId: s.id, startLine: srcLine, endLine: srcLine }],
  }, { kind: 'observed_failure', evidenceIds: ['ev_log', 'ev_src'] });
}

describe('observed_failure', () => {
  it('states what the run log shows and where its first frame points, citing both, without a URL', () => {
    const r = observeFailure(SCOPE, [src()], log());
    assert.ok(r !== null && r.status === 'STATED', JSON.stringify(r));
    if (r?.status === 'STATED') {
      assert.equal(r.origin, 'measured_run');
      assert.match(r.text, /the "build" step exited with code 1\. Its log reports TypeError: util\.isString is not a function, with the first stack frame at scripts\/build-theme\.js line 9\. This is what the run reported, not a diagnosis/);
      assert.deepEqual(r.citations.map((c) => [c.sourceKind, c.startLine, c.endLine, c.url]), [['run_log', 14, 15, null], ['source_file', 9, 9, null]]);
      assert.equal(r.citations[1]!.excerpt, '  if (!util.isString(name)) {');
    }
  });

  it('rejects a frame that points at a different line than the cited source line', () => {
    const records = [src(), log()];
    assert.deepEqual(codes(ask(records, [14, 15], 8)), ['meaning_mismatch']);
  });

  it('rejects when the cited source line does not call the missing function', () => {
    const changed = BUILD.replace('  if (!util.isString(name)) {', "  if (typeof name !== 'string') {");
    const records = [src(changed), log()];
    assert.deepEqual(codes(ask(records, [14, 15], 9)), ['meaning_mismatch']);
  });

  it('rejects a log whose step exited 0', () => {
    assert.deepEqual(codes(ask([src(), log({ exitCode: 0 })], [14, 15], 9)), ['relation_not_satisfied']);
  });

  it('rejects a log without the controller header, a span in the header, and a span that is not error + frame', () => {
    const plain = { ...log(), content: LOG, contentDigest: computeContentDigest(LOG) };
    assert.deepEqual(codes(ask([src(), plain], [10, 11], 9)), ['meaning_mismatch']);
    assert.deepEqual(codes(ask([src(), log()], [1, 2], 9)), ['span_mismatch']);
    assert.deepEqual(codes(ask([src(), log()], [13, 14], 9)), ['meaning_mismatch']);
    assert.deepEqual(codes(ask([src(), log()], [15, 16], 9)), ['meaning_mismatch']);
  });

  it('rejects a frame outside the app root, a different file, and a log from another snapshot', () => {
    const outside = log({ log: LOG.replace('(/home/node/app/scripts/build-theme.js:9:13)', '(/tmp/scripts/build-theme.js:9:13)') });
    assert.deepEqual(codes(ask([src(), outside], [14, 15], 9)), ['meaning_mismatch']);
    assert.deepEqual(codes(ask([src(BUILD, 'scripts/other.js'), log()], [14, 15], 9)), ['meaning_mismatch']);
    const stale = { ...log(), snapshotSha: 'e'.repeat(40) };
    assert.deepEqual(codes(ask([src(), stale], [14, 15], 9)), ['wrong_snapshot']);
  });

  it('rejects tampered log bytes', () => {
    const l = log();
    const tampered = { ...l, content: l.content.replace('exit: 1', 'exit: 2') };
    assert.deepEqual(codes(ask([src(), tampered], [14, 15], 9)), ['digest_mismatch']);
  });

  it('observeFailure proposes nothing for a log without an error and stack frame', () => {
    assert.equal(observeFailure(SCOPE, [src()], log({ log: '+ npm run build\nbuilt dist/ember.css\n' })), null);
  });
});

describe('verdictFor (FC-6)', () => {
  const pass: RunSummary = { outcome: 'passed', failedCheck: null, checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 0 }, { name: 'test', exitCode: 0 }, { name: 'oracle', exitCode: 0 }] };
  const failBuild: RunSummary = { outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 1 }] };
  const setup: RunSummary = { outcome: 'setup_failure', failedCheck: null, checks: [] };

  it('restored only for a real before-failure and a full after-pass', () => {
    assert.equal(verdictFor(failBuild, pass).verdict, 'restored');
  });
  it('every other combination is reported as it is', () => {
    assert.equal(verdictFor(pass, pass).verdict, 'not_reproduced');
    assert.equal(verdictFor(setup, pass).verdict, 'setup_failure');
    assert.equal(verdictFor(failBuild, setup).verdict, 'setup_failure');
    assert.equal(verdictFor(failBuild, failBuild).verdict, 'still_failing');
    assert.equal(verdictFor(failBuild, null).verdict, 'still_failing');
    assert.equal(verdictFor(failBuild, { outcome: 'test_integrity_violation', failedCheck: null, checks: [] }).verdict, 'integrity_violation');
  });
  it('a pass that skipped a required check is not a pass', () => {
    const skipped: RunSummary = { ...pass, checks: pass.checks.filter((c) => c.name !== 'oracle') };
    assert.equal(verdictFor(failBuild, skipped).verdict, 'still_failing');
    const nonzero: RunSummary = { ...pass, checks: pass.checks.map((c) => (c.name === 'test' ? { ...c, exitCode: 1 } : c)) };
    assert.equal(verdictFor(failBuild, nonzero).verdict, 'still_failing');
  });
});
