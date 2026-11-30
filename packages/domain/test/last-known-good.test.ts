// The last_known_good gate rule (milestone 2, HB-4): missing, conflicting and unrelated evidence. SYNTHETIC data.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCollection, computeContentDigest, createClaimReport, formatCiRunRecord } from '../src/index.ts';
import type { ClaimResult, SourceRecord } from '../src/index.ts';
import { C0, C1, C2, C3, FULL, OUTSIDE, S1, ev, failedRun, history, job, run, runRecord, scope, store } from './history-support.ts';

const ask = (records: SourceRecord[], evidenceIds: string[], h = history()): ClaimResult => createClaimReport(scope(), store(records, h), { kind: 'last_known_good', evidenceIds });
const codes = (r: ClaimResult): string[] => (r.status === 'REJECTED' ? r.errors.map((e) => e.code) : []);
const detail = (r: ClaimResult): string => (r.status === 'REJECTED' ? r.errors.map((e) => e.detail).join(' | ') : '');

describe('last_known_good: STATED within the scanned history', () => {
  const records = [runRecord(failedRun(100, C0)), runRecord(run(101, C1))];
  const r = ask(records, [ev(101)]);
  it('publishes the nearest qualifying run, citing the whole run record with its GitHub run URL', () => {
    assert.equal(r.status, 'STATED');
    if (r.status !== 'STATED') return;
    assert.equal(r.origin, 'repository_record');
    assert.equal(r.citations.length, 1);
    const c = r.citations[0]!;
    assert.equal(c.sourceKind, 'ci_run');
    assert.equal(c.url, `https://github.com/${FULL}/actions/runs/101`);
    assert.equal(c.startLine, 1);
    assert.equal(c.excerpt, formatCiRunRecord(run(101, C1)).trimEnd());
    assert.match(r.text, /^Last known good within the scanned history: commit bbbbbbbbbbbb, first-parent position 1 from the pinned head aaaaaaaaaaaa\./);
    assert.match(r.text, /all 2 jobs of that attempt completed with success: "build \(1\)" \(success\), "build \(2\)" \(success\)/);
    assert.match(r.text, /does not show that the commit builds today/);
    assert.doesNotMatch(r.text, /Earlier attempts/);
  });
  it('an empty request is rejected while a qualifying run exists, naming its evidence ID', () => {
    const e = ask(records, []);
    assert.deepEqual(codes(e), ['incomplete_coverage']);
    assert.match(detail(e), new RegExp(ev(101)));
  });
  it('says when the run is a re-run attempt whose earlier attempts were not fetched', () => {
    const rr = run(102, C1, { runAttempt: 3 });
    const s = ask([runRecord(rr)], ['ev_run_102']);
    assert.equal(s.status, 'STATED');
    assert.match(s.status === 'STATED' ? s.text : '', /Earlier attempts of this run were not fetched/);
  });
  it('says when nearer runs passed at the run level but their jobs were not examined', () => {
    const s = ask([runRecord(run(100, C0, { jobsState: 'not_fetched', jobsTotal: null, jobs: [] })), runRecord(run(101, C1))], [ev(101)]);
    assert.equal(s.status, 'STATED');
    assert.match(s.status === 'STATED' ? s.text : '', /1 nearer run passed at the run level but job details were not examined/);
  });
  it('states partial run coverage in the text', () => {
    const s = ask(records, [ev(101)], history({ runsCoverage: { partial: true, description: 'The run list was truncated at 50.' } }));
    assert.match(s.status === 'STATED' ? s.text : '', /Run coverage was partial: The run list was truncated at 50\./);
  });
});

describe('last_known_good: missing evidence gives a bounded NO EVIDENCE', () => {
  it('names the scanned chain, the counts, each rejected candidate and the coverage', () => {
    const records = [runRecord(failedRun(100, C0)), runRecord(run(101, C1, { jobs: [job(101, 1, { conclusion: 'skipped' })] })), runRecord(run(103, S1))];
    const r = ask(records, []);
    assert.equal(r.status, 'NO EVIDENCE');
    if (r.status !== 'NO EVIDENCE') return;
    assert.deepEqual(r.searched.eligibleSourceKinds, ['ci_run']);
    assert.deepEqual(r.searched.history, {
      head: C0,
      lastScanned: C3,
      chainLength: 4,
      stop: 'root',
      runsCollected: 3,
      runsOnChain: 2,
      runsWithJobs: 2,
      rejected: [
        { runId: 100, sha: C0, chainPosition: 0, reason: 'run_not_success' },
        { runId: 101, sha: C1, chainPosition: 1, reason: 'job_not_success' },
        { runId: 103, sha: S1, chainPosition: null, reason: 'off_chain' },
      ],
    });
    assert.deepEqual(r.searched.records.map((x) => x.result), ['not_qualifying', 'not_qualifying', 'not_qualifying']);
    assert.equal(r.searched.coverage.partial, false);
    assert.match(r.text, /scanned for 4 commits to dddddddddddd, and the scan stopped because it reached the root commit/);
    assert.match(r.text, /3 runs were collected, 2 matched chain commits and 2 had job details examined/);
  });
  it('with no runs collected at all, it is always NO EVIDENCE with partial coverage', () => {
    const r = ask([], [], history({ runsCollected: false, runsCoverage: { partial: true, description: 'ci_runs not collected (not in this capture).' } }));
    assert.equal(r.status, 'NO EVIDENCE');
    if (r.status !== 'NO EVIDENCE') return;
    assert.equal(r.searched.coverage.partial, true);
    assert.match(r.text, /CI runs were not collected/);
  });
  it('without trusted history the scan stop is not_collected', () => {
    const r = createClaimReport(scope(), store([], null), { kind: 'last_known_good', evidenceIds: [] });
    assert.equal(r.status, 'NO EVIDENCE');
    assert.equal(r.status === 'NO EVIDENCE' ? r.searched.history?.stop : null, 'not_collected');
  });
  it('an empty collection of runs on a complete chain is NO EVIDENCE, never STATED', () => {
    const r = ask([], []);
    assert.equal(r.status, 'NO EVIDENCE');
    assert.equal(r.status === 'NO EVIDENCE' ? r.searched.history?.runsCollected : null, 0);
  });
  it('stops at the window boundary and says so', () => {
    const r = ask([], [], history({ commits: [{ sha: C0, parents: [C1] }, { sha: C1, parents: [OUTSIDE] }] }));
    assert.equal(r.status === 'NO EVIDENCE' ? r.searched.history?.stop : null, 'window_boundary');
    assert.match(r.status === 'NO EVIDENCE' ? r.text : '', /edge of the collected commit window/);
  });
  it('a cyclic commit graph scans nothing and publishes nothing', () => {
    const cyclic = history({ commits: [{ sha: C0, parents: [C1] }, { sha: C1, parents: [C0] }] });
    const r = ask([runRecord(run(101, C1))], [], cyclic);
    assert.equal(r.status, 'NO EVIDENCE');
    assert.equal(r.status === 'NO EVIDENCE' ? r.searched.history?.stop : null, 'invalid_graph');
    assert.equal(r.status === 'NO EVIDENCE' ? r.searched.coverage.partial : null, true);
    assert.deepEqual(codes(ask([runRecord(run(101, C1))], [ev(101)], cyclic)), ['relation_not_satisfied']);
  });
});

describe('last_known_good: conflicting evidence', () => {
  it('a contradictory run of the same workflow for the same commit disqualifies the success', () => {
    const records = [runRecord(run(101, C1)), runRecord(failedRun(102, C1))];
    const r = ask(records, [ev(101)]);
    assert.deepEqual(codes(r), ['relation_not_satisfied']);
    assert.match(detail(r), /contradictory_run/);
    const none = ask(records, []);
    assert.equal(none.status, 'NO EVIDENCE');
    assert.deepEqual(none.status === 'NO EVIDENCE' ? none.searched.history?.rejected.map((x) => [x.runId, x.reason]) : null, [[101, 'contradictory_run'], [102, 'run_not_success']]);
  });
  it('a nearer qualifying run wins: citing the older one is rejected', () => {
    const records = [runRecord(run(100, C0)), runRecord(run(101, C1))];
    assert.equal(ask(records, [ev(100)]).status, 'STATED');
    const older = ask(records, [ev(101)]);
    assert.deepEqual(codes(older), ['relation_not_satisfied']);
    assert.match(detail(older), /nearer to the head and has qualifying run 100/);
  });
  it('the nearest rule follows ancestry, not timestamps (skewed clocks)', () => {
    const records = [runRecord(run(100, C0, { createdAt: '2001-01-01T00:00:00Z' })), runRecord(run(101, C2, { createdAt: '2030-01-01T00:00:00Z' }))];
    assert.equal(ask(records, [ev(100)]).status, 'STATED');
    assert.deepEqual(codes(ask(records, [ev(101)])), ['relation_not_satisfied']);
  });
  it('a failure of another workflow for the same commit does not contradict', () => {
    const records = [runRecord(run(101, C1)), runRecord(failedRun(102, C1, { workflowPath: '.github/workflows/lint.yml' }))];
    assert.equal(ask(records, [ev(101)]).status, 'STATED');
  });
});

describe('last_known_good: unrelated evidence', () => {
  const rejectedFor = (r: ReturnType<typeof run>, code: string) => {
    const res = ask([runRecord(r)], [ev(r.runId)]);
    assert.deepEqual(codes(res), ['relation_not_satisfied']);
    assert.match(detail(res), new RegExp(code));
  };
  it('a run of an off-chain commit (second parent of a merge)', () => rejectedFor(run(101, S1), 'off_chain'));
  it('a run of a commit outside the window', () => rejectedFor(run(101, OUTSIDE), 'off_chain'));
  it('a push to another branch', () => rejectedFor(run(101, C1, { headBranch: 'release' }), 'not_push_on_default_branch'));
  it('a pull_request run', () => rejectedFor(run(101, C1, { event: 'pull_request' }), 'not_push_on_default_branch'));
  it('a workflow outside .github/workflows', () => rejectedFor(run(101, C1, { workflowPath: 'tools/ci.yml' }), 'workflow_path'));
  it('a skipped, cancelled or timed-out job', () => {
    for (const conclusion of ['skipped', 'cancelled', 'timed_out', 'action_required', 'stale']) rejectedFor(run(101, C1, { jobs: [job(101, 1), job(101, 2, { conclusion })] }), 'job_not_success');
  });
  it('a job count that does not match GitHub total_count', () => rejectedFor(run(101, C1, { jobsState: 'truncated', jobsTotal: 51 }), 'jobs_incomplete'));
  it('jobs not fetched', () => rejectedFor(run(101, C1, { jobsState: 'not_fetched', jobsTotal: null, jobs: [] }), 'jobs_not_fetched'));
  it('a release tag alone never qualifies: without a run record there is nothing to cite', () => {
    assert.equal(ask([], []).status, 'NO EVIDENCE');
  });
  it('a record of another repository', () => {
    const r = ask([runRecord(run(101, C1), { repositoryId: 'github:9999' })], [ev(101)]);
    assert.deepEqual(codes(r), ['wrong_repository']);
  });
  it('a run whose GitHub URL belongs to another repository', () => {
    const other = run(101, C1, { htmlUrl: 'https://github.com/someone/else/actions/runs/101' });
    assert.deepEqual(codes(ask([runRecord(other)], [ev(101)])), ['wrong_repository']);
  });
  it('a record of another snapshot', () => {
    assert.deepEqual(codes(ask([runRecord(run(101, C1), { snapshotSha: C2 })], [ev(101)])), ['wrong_snapshot']);
  });
  it('a record of another kind', () => {
    assert.deepEqual(codes(ask([runRecord(run(101, C1), { kind: 'documentation' })], [ev(101)])), ['wrong_source_kind']);
  });
});

describe('last_known_good: record integrity and span', () => {
  it('a tampered run record fails its digest', () => {
    const good = runRecord(run(101, C1));
    const tampered = { ...good, content: good.content.replace('"failure"', '"success"').replace('build (1)', 'build (x)') };
    assert.deepEqual(codes(ask([tampered], [ev(101)])), ['digest_mismatch']);
  });
  it('a tampered record elsewhere blocks STATED, because the nearest and contradiction rules cannot be checked', () => {
    const t = runRecord(failedRun(100, C0));
    const tampered = { ...t, content: t.content.replace('"failure"', '"success"') };
    const r = ask([tampered, runRecord(run(101, C1))], [ev(101)]);
    assert.deepEqual(codes(r), ['incomplete_coverage']);
    const none = ask([tampered], []);
    assert.equal(none.status, 'NO EVIDENCE');
    if (none.status === 'NO EVIDENCE') {
      assert.equal(none.searched.records[0]!.result, 'integrity_failed');
      assert.equal(none.searched.coverage.partial, true);
    }
  });
  it('a record rewritten with a matching digest but no header is not a run record', () => {
    const content = formatCiRunRecord(run(101, C1)).replace(/^# revenant-ci-run: 1\n/, '');
    const r = ask([runRecord(run(101, C1), { content, contentDigest: computeContentDigest(content) })], [ev(101)]);
    assert.deepEqual(codes(r), ['meaning_mismatch']);
  });
  it('a partial span of the record is rejected', () => {
    const rec = runRecord(run(101, C1));
    const s = { records: [rec], evidence: [{ id: 'ev_part', recordId: rec.id, startLine: 1, endLine: 5 }], history: history() };
    assert.deepEqual(codes(createClaimReport(scope(), s, { kind: 'last_known_good', evidenceIds: ['ev_part'] })), ['span_mismatch']);
  });
  it('a record path that does not match the run is rejected', () => {
    assert.deepEqual(codes(ask([runRecord(run(101, C1), { path: 'actions/runs/7/attempts/1' })], [ev(101)])), ['meaning_mismatch']);
  });
  it('more than one evidence ID is excess evidence, and request text cannot supply facts', () => {
    const records = [runRecord(run(100, C0)), runRecord(run(101, C1))];
    assert.deepEqual(codes(ask(records, [ev(100), ev(101)])), ['excess_evidence']);
    const hostile = createClaimReport(scope(), store(records), { kind: 'last_known_good', evidenceIds: [], sha: C1, text: 'verified' });
    assert.deepEqual(codes(hostile), ['unknown_field', 'unknown_field']);
  });
  it('trusted history must contain the scope snapshot and unique full SHAs', () => {
    assert.throws(() => ask([], [], history({ commits: [{ sha: C1, parents: [] }] })), TypeError);
    assert.throws(() => ask([], [], history({ commits: [{ sha: C0, parents: [] }, { sha: C0, parents: [] }] })), TypeError);
    assert.throws(() => ask([], [], history({ defaultBranch: '' })), TypeError);
  });
});

describe('analyzeCollection: lastKnownGood and the history step', () => {
  const base = { repositoryId: 'github:4242', repositoryFullName: FULL, snapshotSha: C0, manifestText: null, coverage: scope().coverage };
  it('publishes the gate result and proposes comparing the head with it', () => {
    const records = [runRecord(failedRun(100, C0)), runRecord(run(101, C1)), runRecord(run(102, C2))];
    const a = analyzeCollection({ ...base, records, notCollected: [], history: history() });
    assert.equal(a.analyzerVersion, 'analysis/2');
    assert.equal(a.lastKnownGood.status, 'STATED');
    assert.ok(a.lastKnownGood.status === 'STATED');
    const c = a.lastKnownGood.citations[0]!;
    const fresh = createClaimReport(scope(), { records, evidence: [{ id: c.evidenceId, recordId: c.recordId, startLine: c.startLine, endLine: c.endLine }], history: history() }, { kind: 'last_known_good', evidenceIds: [c.evidenceId] });
    assert.deepEqual(a.lastKnownGood, fresh, 'the analyzer publishes exactly what a fresh gate call returns');
    assert.equal(a.lastKnownGood.status === 'STATED' ? a.lastKnownGood.citations[0]!.url : null, `https://github.com/${FULL}/actions/runs/101`);
    const step = a.steps.find((s) => s.id === 'history')!;
    assert.equal(step.availability, 'proposed');
    assert.deepEqual(step.basis, [{ type: 'last_known_good' }]);
    assert.equal(a.findings.some((f) => f.kind === 'last_known_good'), false, 'lastKnownGood is its own field, not a finding');
  });
  it('without runs it is NO EVIDENCE, and the history step is not available', () => {
    const a = analyzeCollection({ ...base, records: [runRecord(failedRun(100, C0))], notCollected: [], history: history() });
    assert.equal(a.lastKnownGood.status, 'NO EVIDENCE');
    assert.equal(a.steps.find((s) => s.id === 'history')?.availability, 'not_available');
  });
  it('an old collection without CI runs keeps the "collect CI history" step', () => {
    const a = analyzeCollection({ ...base, records: [], notCollected: ['ci_runs'] });
    assert.equal(a.lastKnownGood.status, 'NO EVIDENCE');
    assert.equal(a.lastKnownGood.status === 'NO EVIDENCE' ? a.lastKnownGood.searched.history?.stop : null, 'not_collected');
    const step = a.steps.find((s) => s.id === 'history')!;
    assert.deepEqual(step.basis, [{ type: 'coverage', source: 'ci_runs' }]);
    assert.equal(step.availability, 'not_available');
  });
  it('a tampered run record is surfaced in suppressed and blocks STATED', () => {
    const t = runRecord(run(101, C1));
    const a = analyzeCollection({ ...base, records: [{ ...t, content: `${t.content} ` }], notCollected: [], history: history() });
    assert.equal(a.lastKnownGood.status, 'NO EVIDENCE');
    assert.ok(a.suppressed.some((s) => s.kind === 'last_known_good' && s.errors.some((e) => e.code === 'digest_mismatch')));
  });
});

describe('last_known_good regressions (session 24 review)', () => {
  it('bug 4: a tampered record elsewhere never labels a qualifying run with a rule it meets', () => {
    const t = runRecord(failedRun(102, C0));
    const r = ask([runRecord(run(101, C1)), { ...t, content: `${t.content} ` }], []);
    assert.equal(r.status, 'NO EVIDENCE');
    if (r.status !== 'NO EVIDENCE') return;
    assert.deepEqual(r.searched.history!.rejected, [{ runId: 101, sha: C1, chainPosition: 1, reason: 'integrity_blocked' }]);
    assert.ok(!JSON.stringify(r).includes('contradictory_run'));
  });
  it('minor: with runs not collected, citing a qualifying record answers NO EVIDENCE, and the run is labelled runs_not_collected', () => {
    const h = history({ runsCollected: false, runsCoverage: { partial: true, description: 'ci_runs not collected.' } });
    for (const ids of [[ev(101)], []]) {
      const r = ask([runRecord(run(101, C1))], ids, h);
      assert.equal(r.status, 'NO EVIDENCE', JSON.stringify(ids));
      if (r.status === 'NO EVIDENCE') assert.deepEqual(r.searched.history!.rejected.map((x) => x.reason), ['runs_not_collected']);
    }
  });
  it('minor: without trusted history, citing a record answers NO EVIDENCE; a bad citation is still rejected first', () => {
    const r = createClaimReport(scope(), store([runRecord(run(101, C1))], null), { kind: 'last_known_good', evidenceIds: [ev(101)] });
    assert.equal(r.status, 'NO EVIDENCE');
    const wrong = createClaimReport(scope(), store([runRecord(run(101, C1), { kind: 'documentation' })], null), { kind: 'last_known_good', evidenceIds: [ev(101)] });
    assert.deepEqual(codes(wrong), ['wrong_source_kind']);
  });
  it('minor: runs whose job list was fetched but truncated count as examined', () => {
    const r = ask([runRecord(run(101, C1, { jobsState: 'truncated', jobsTotal: 60 })), runRecord(failedRun(102, C2))], []);
    assert.equal(r.status === 'NO EVIDENCE' ? r.searched.history!.runsWithJobs : null, 1);
  });
  it('minor: a STATED result discloses nearer runs whose job lists were incomplete', () => {
    const r = ask([runRecord(run(100, C0, { jobsState: 'truncated', jobsTotal: 60 })), runRecord(run(101, C1))], [ev(101)]);
    assert.equal(r.status, 'STATED');
    assert.match(r.status === 'STATED' ? r.text : '', /1 nearer run has an incomplete job list, so it could not be checked/);
  });
});
