// observed_failure claims and the restored verdict (deliverable C). Records are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareIdentity, computeContentDigest, createClaimReport, observeFailure, runLogRecord, summaryProblems, verdictFor } from '../src/index.ts';
import type { ClaimResult, ExecutionProfile, RunIdentity, RunSummary, SourceRecord } from '../src/index.ts';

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
  const IMG = 'sha256:' + 'a'.repeat(64);
  const CMDS = { install: 'npm ci --offline --no-audit --no-fund', build: 'npm run build', test: 'npm test', oracle: 'node /harness/css-oracle.mjs out' };
  const PROFILE: ExecutionProfile = { image: IMG, fixtureDigest: 'f'.repeat(64), cacheDigest: 'c'.repeat(64), commands: CMDS };
  /** The identity a run records: commands only for the checks it executed. */
  const ran = (s: RunSummary, over: Partial<RunIdentity> = {}): RunIdentity => ({
    image: IMG, fixtureDigest: 'f'.repeat(64), cacheDigest: 'c'.repeat(64),
    commands: Object.fromEntries(s.checks.map((c) => [c.name, CMDS[c.name as keyof typeof CMDS]])), ...over,
  });
  const idFor = (b: RunSummary, a: RunSummary, ob: Partial<RunIdentity> = {}, oa: Partial<RunIdentity> = {}, profile = PROFILE) => compareIdentity(ran(b, ob), ran(a, oa), profile);

  it('restored for the normal early-baseline-failure case: test and oracle not reached by the baseline, not missing', () => {
    const id = idFor(failBuild, pass);
    assert.deepEqual(id.equal, ['image ID', 'fixture digest', 'npm cache digest', 'install command', 'build command']);
    assert.deepEqual(id.missing, []);
    assert.deepEqual(id.notReached, ['test (not reached by the unmodified run)', 'oracle (not reached by the unmodified run)']);
    const v = verdictFor(failBuild, pass, id);
    assert.equal(v.verdict, 'restored');
    assert.match(v.explanation, /failed the "build" check with exit code 1/);
    assert.match(v.explanation, /confirmed for both runs, against the expected execution profile: image ID, fixture digest, npm cache digest, install command, build command\./);
    assert.match(v.explanation, /Not reached by the unmodified run after its failure, so not compared: test, oracle\./);
  });

  // Reproduced by the review at c372e6c: every identity "notCompared", or no comparison, returned "restored".
  it('review repro: no comparison, or a comparison with nothing recorded, never gives restored', () => {
    assert.equal(verdictFor(failBuild, pass, null).verdict, 'setup_failure');
    const nothing: RunIdentity = { image: null, fixtureDigest: null, cacheDigest: null, commands: {} };
    const empty = compareIdentity(nothing, nothing, { image: null, fixtureDigest: null, cacheDigest: null, commands: {} });
    const v = verdictFor(failBuild, pass, empty);
    assert.equal(v.verdict, 'setup_failure');
    assert.match(v.explanation, /cannot be shown to be comparable/);
  });

  it('a comparison that lists nothing at all (not built by compareIdentity) never gives restored', () => {
    const blank = { equal: [], differing: [], unexpected: [], missing: [], notReached: [] };
    const v = verdictFor(failBuild, pass, blank);
    assert.equal(v.verdict, 'setup_failure');
    assert.match(v.explanation, /not confirmed: image ID, fixture digest, npm cache digest, install command, build command/);
    const noImage = { ...idFor(failBuild, pass), equal: idFor(failBuild, pass).equal.filter((l) => l !== 'image ID') };
    assert.equal(verdictFor(failBuild, pass, noImage).verdict, 'setup_failure');
  });

  it('missing image inspection on either run, or no expected image, blocks restored', () => {
    for (const [ob, oa, expect] of [
      [{ image: null }, {}, 'image ID of the unmodified run'],
      [{}, { image: null }, 'image ID of the patched run'],
    ] as const) {
      const id = idFor(failBuild, pass, ob, oa);
      assert.ok(id.missing.includes(expect), JSON.stringify(id));
      assert.equal(verdictFor(failBuild, pass, id).verdict, 'setup_failure');
    }
    const noProfileImage = idFor(failBuild, pass, {}, {}, { ...PROFILE, image: null });
    assert.deepEqual(noProfileImage.missing, ['expected image ID']);
    assert.equal(verdictFor(failBuild, pass, noProfileImage).verdict, 'setup_failure');
  });

  it('missing or malformed image IDs and digest values block restored', () => {
    const bad: Array<[Partial<RunIdentity>, string]> = [
      [{ image: '9d26' + 'a'.repeat(60) }, 'image ID of the patched run'],
      [{ image: 'sha256:' + 'A'.repeat(64) }, 'image ID of the patched run'],
      [{ fixtureDigest: null }, 'fixture digest of the patched run'],
      [{ fixtureDigest: '' }, 'fixture digest of the patched run'],
      [{ fixtureDigest: 'f'.repeat(63) }, 'fixture digest of the patched run'],
      [{ cacheDigest: null }, 'npm cache digest of the patched run'],
      [{ cacheDigest: 'c'.repeat(64) + '\n' }, 'npm cache digest of the patched run'],
    ];
    for (const [over, expect] of bad) {
      const id = idFor(failBuild, pass, {}, over);
      assert.ok(id.missing.includes(expect), `${JSON.stringify(over)} -> ${JSON.stringify(id.missing)}`);
      assert.equal(verdictFor(failBuild, pass, id).verdict, 'setup_failure', JSON.stringify(over));
    }
  });

  it('a missing command header for a check that ran blocks restored, on either run', () => {
    const noBuildCmd = { commands: { install: CMDS.install, build: null } };
    const id1 = idFor(failBuild, pass, noBuildCmd);
    assert.ok(id1.missing.includes('build command of the unmodified run'));
    assert.equal(verdictFor(failBuild, pass, id1).verdict, 'setup_failure');
    const id2 = idFor(failBuild, pass, {}, { commands: { ...CMDS, oracle: '  ' } });
    assert.ok(id2.missing.includes('oracle command of the patched run'), JSON.stringify(id2));
    assert.equal(verdictFor(failBuild, pass, id2).verdict, 'setup_failure');
    // A command that ran must be recorded; a command the baseline never reached is not required.
    const id3 = idFor(failBuild, pass, { commands: { install: CMDS.install } });
    assert.ok(id3.missing.length === 0 && verdictFor(failBuild, pass, id3).verdict === 'setup_failure', 'build ran in both runs but the baseline identity omits it');
  });

  it('values that differ between the runs, or from the expected profile, block restored', () => {
    const other = 'sha256:' + 'b'.repeat(64);
    const img = idFor(failBuild, pass, {}, { image: other });
    assert.deepEqual(img.differing, ['image ID']);
    assert.equal(verdictFor(failBuild, pass, img).verdict, 'setup_failure');
    const bothOther = idFor(failBuild, pass, { image: other }, { image: other });
    assert.deepEqual(bothOther.unexpected, ['image ID']);
    assert.equal(verdictFor(failBuild, pass, bothOther).verdict, 'setup_failure');
    const cmd = idFor(failBuild, pass, {}, { commands: { ...CMDS, build: 'true' } });
    assert.deepEqual(cmd.differing, ['build command']);
    assert.equal(verdictFor(failBuild, pass, cmd).verdict, 'setup_failure');
    const oracleOnlyAfter = idFor(failBuild, pass, {}, { commands: { ...CMDS, oracle: 'true' } });
    assert.deepEqual(oracleOnlyAfter.unexpected, ['oracle command'], 'a check only the patched run reached is still checked against the profile');
    assert.equal(verdictFor(failBuild, pass, oracleOnlyAfter).verdict, 'setup_failure');
    const cache = idFor(failBuild, pass, {}, {}, { ...PROFILE, cacheDigest: 'd'.repeat(64) });
    assert.deepEqual(cache.unexpected, ['npm cache digest']);
  });

  it('still_failing also needs comparable runs', () => {
    const failTest: RunSummary = { outcome: 'check_failed', failedCheck: 'test', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 0 }, { name: 'test', exitCode: 1 }] };
    const v = verdictFor(failBuild, failTest, idFor(failBuild, failTest));
    assert.equal(v.verdict, 'still_failing');
    assert.match(v.explanation, /failed the "test" check with exit code 1/);
    assert.equal(verdictFor(failBuild, failTest, idFor(failBuild, failTest, {}, { image: null })).verdict, 'setup_failure');
    assert.equal(verdictFor(failBuild, failBuild, idFor(failBuild, failBuild)).verdict, 'still_failing');
  });

  it('verdicts that need no comparison are reported as they are', () => {
    assert.equal(verdictFor(pass, pass, null).verdict, 'not_reproduced');
    assert.equal(verdictFor(setup, pass, null).verdict, 'setup_failure');
    assert.equal(verdictFor(failBuild, setup, null).verdict, 'setup_failure');
    assert.equal(verdictFor(failBuild, null, null).verdict, 'still_failing');
    assert.equal(verdictFor(failBuild, { outcome: 'test_integrity_violation', failedCheck: null, checks: [] }, null).verdict, 'integrity_violation');
  });

  // Reproduced by the review at e423bbe: each of these returned "restored".
  it('review repro 1: a baseline that claims check_failed with no failed check and no results is rejected', () => {
    const b: RunSummary = { outcome: 'check_failed', failedCheck: null, checks: [] };
    assert.equal(verdictFor(b, pass, idFor(b, pass)).verdict, 'integrity_violation');
  });
  it('review repro 2: a baseline that names build as failed while recording build exit code 0 is rejected', () => {
    const b: RunSummary = { outcome: 'check_failed', failedCheck: 'build', checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 0 }] };
    const v = verdictFor(b, pass, idFor(b, pass));
    assert.equal(v.verdict, 'integrity_violation');
    assert.match(v.explanation, /unmodified run: the failed check "build" recorded exit code 0/);
  });
  it('review repro 3: duplicate after-run results (build 1 then build 0) are rejected', () => {
    const dup: RunSummary = { ...pass, checks: [{ name: 'install', exitCode: 0 }, { name: 'build', exitCode: 1 }, { name: 'build', exitCode: 0 }, { name: 'test', exitCode: 0 }, { name: 'oracle', exitCode: 0 }] };
    const v = verdictFor(failBuild, dup, idFor(failBuild, pass));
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
    for (const [label, b, a] of cases) assert.equal(verdictFor(b, a, idFor(failBuild, pass)).verdict, 'integrity_violation', label);
  });

  it('summaryProblems accepts the consistent shapes the harness produces', () => {
    assert.deepEqual(summaryProblems(pass), []);
    assert.deepEqual(summaryProblems(failBuild), []);
    assert.deepEqual(summaryProblems(setup), []);
    assert.deepEqual(summaryProblems({ outcome: 'setup_failure', failedCheck: null, checks: [{ name: 'install', exitCode: 1 }] }), []);
  });
});
