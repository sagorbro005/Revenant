// observed_failure claims and the restored verdict (deliverable C). Records are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareIdentity, computeContentDigest, createClaimReport, observeFailure, runLogRecord, summaryProblems, verdictFor } from '../src/index.ts';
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
  it('a patched run that failed a check, with consistent evidence, is still failing', () => {
    const failTest: RunSummary = { outcome: 'check_failed', failedCheck: 'test', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 0 }, { name: 'test', exitCode: 1 }] };
    const v = verdictFor(failBuild, failTest);
    assert.equal(v.verdict, 'still_failing');
    assert.match(v.explanation, /failed the "test" check with exit code 1/);
  });

  // Reproduced by the review at e423bbe: each of these returned "restored".
  it('review repro 1: a baseline that claims check_failed with no failed check and no results is rejected', () => {
    assert.equal(verdictFor({ outcome: 'check_failed', failedCheck: null, checks: [] }, pass).verdict, 'integrity_violation');
  });
  it('review repro 2: a baseline that names build as failed while recording build exit code 0 is rejected', () => {
    const v = verdictFor({ outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 0 }] }, pass);
    assert.equal(v.verdict, 'integrity_violation');
    assert.match(v.explanation, /unmodified run: the failed check "build" recorded exit code 0/);
  });
  it('review repro 3: duplicate after-run results (build 1 then build 0) are rejected', () => {
    const dup: RunSummary = { ...pass, checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 1 }, { name: 'build', exitCode: 0 }, { name: 'test', exitCode: 0 }, { name: 'oracle', exitCode: 0 }] };
    const v = verdictFor(failBuild, dup);
    assert.equal(v.verdict, 'integrity_violation');
    assert.match(v.explanation, /patched run: more than one result for build/);
  });

  it('rejects missing, unknown, out-of-order, non-integer and contradictory check evidence on either side', () => {
    const cases: Array<[string, RunSummary, RunSummary]> = [
      ['baseline fails an unknown check', { outcome: 'check_failed', failedCheck: 'lint', checks: [{ name: 'install', exitCode: 0 }] }, pass],
      ['baseline failed check has no result', { outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'install', exitCode: 0 }] }, pass],
      ['baseline failed check is not the last result', { outcome: 'check_failed', failedCheck: 'install', checks: [{ name: 'install', exitCode: 1 }, { name: 'build', exitCode: 1 }] }, pass],
      ['baseline exit code is NaN', { outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: Number.NaN }] }, pass],
      ['baseline exit code is fractional', { outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 1.5 }] }, pass],
      ['baseline exit code is negative', { outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: -1 }] }, pass],
      ['baseline skipped install', { outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'build', exitCode: 1 }] }, pass],
      ['baseline passed but names a failed check', { ...pass, failedCheck: 'build' }, pass],
      ['baseline setup failure names a failed check', { outcome: 'setup_failure', failedCheck: 'build', checks: [] }, pass],
      ['after passed without oracle', failBuild, { ...pass, checks: pass.checks.slice(0, 3) }],
      ['after passed with a nonzero test', failBuild, { ...pass, checks: pass.checks.map((c) => (c.name === 'test' ? { ...c, exitCode: 1 } : c)) }],
      ['after passed out of order', failBuild, { ...pass, checks: [pass.checks[1]!, pass.checks[0]!, pass.checks[2]!, pass.checks[3]!] }],
      ['after has an unknown check', failBuild, { ...pass, checks: [...pass.checks, { name: 'lint', exitCode: 0 }] }],
      ['after outcome is unknown', failBuild, { ...pass, outcome: 'great' as never }],
    ];
    for (const [label, b, a] of cases) assert.equal(verdictFor(b, a).verdict, 'integrity_violation', label);
  });

  it('restored names the measured baseline exit code and does not claim identities nobody compared', () => {
    const v = verdictFor(failBuild, pass);
    assert.equal(v.verdict, 'restored');
    assert.match(v.explanation, /failed the "build" check with exit code 1/);
    assert.match(v.explanation, /did not compare the two runs’ image, inputs or commands/);
    assert.doesNotMatch(v.explanation, /same image/);
  });

  it('identity: lists what both runs recorded, and a difference blocks restored', () => {
    const cmds = { install: 'npm ci --offline', build: 'npm run build' };
    const same = { image: 'sha256:' + 'a'.repeat(64), fixtureDigest: 'f'.repeat(64), cacheDigest: 'c'.repeat(64) };
    const id = compareIdentity({ ...same, commands: cmds }, { ...same, commands: { ...cmds, test: 'npm test', oracle: 'node oracle' } });
    assert.deepEqual(id.equal, ['image ID', 'fixture digest', 'npm cache digest', 'install command', 'build command']);
    assert.deepEqual(id.notCompared, ['test command', 'oracle command']);
    const v = verdictFor(failBuild, pass, id);
    assert.equal(v.verdict, 'restored');
    assert.match(v.explanation, /compared image ID, fixture digest, npm cache digest, install command, build command of both runs and found them equal\. Not compared: test command, oracle command\./);

    const otherImage = compareIdentity({ ...same, commands: cmds }, { ...same, image: 'sha256:' + 'b'.repeat(64), commands: cmds });
    assert.deepEqual(otherImage.differing, ['image ID']);
    assert.equal(verdictFor(failBuild, pass, otherImage).verdict, 'setup_failure');
    const otherCmd = compareIdentity({ ...same, commands: cmds }, { ...same, commands: { ...cmds, build: 'true' } });
    assert.equal(verdictFor(failBuild, pass, otherCmd).verdict, 'setup_failure');
    const unrecorded = compareIdentity({ ...same, image: null, commands: {} }, { ...same, commands: cmds });
    assert.ok(unrecorded.notCompared.includes('image ID') && unrecorded.notCompared.includes('build command'));
  });

  it('summaryProblems accepts the consistent shapes the harness produces', () => {
    assert.deepEqual(summaryProblems(pass), []);
    assert.deepEqual(summaryProblems(failBuild), []);
    assert.deepEqual(summaryProblems(setup), []);
    assert.deepEqual(summaryProblems({ outcome: 'setup_failure', failedCheck: null, checks: [{ name: 'install', exitCode: 1 }] }), []);
  });
});
