// Property tests for last_known_good (milestone 2, HB-4). SYNTHETIC runs only.
// Invariant: the gate never publishes STATED unless every HB-4.2 rule holds for the cited run, its commit is on the
// first-parent chain, and no nearer chain commit has a qualifying collected run. The oracle below is written
// independently of packages/domain/src/history.ts.
// Completeness: when such a run exists, the analyzer publishes it, and an empty request is never NO EVIDENCE.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import { analyzeCollection, createClaimReport } from '../src/index.ts';
import type { CiJob, CiRun, SourceRecord } from '../src/index.ts';
import { C0, C1, C2, C3, FULL, OUTSIDE, REPO, S1, history, runRecord, scope, store } from './history-support.ts';

const CHAIN = [C0, C1, C2, C3];

function oracleQualifies(r: CiRun, all: readonly CiRun[]): boolean {
  if (!CHAIN.includes(r.headSha)) return false;
  if (r.status !== 'completed' || r.conclusion !== 'success' || r.event !== 'push' || r.headBranch !== 'main') return false;
  if (!r.workflowPath.startsWith('.github/workflows/') || r.workflowPath.slice('.github/workflows/'.length).includes('/')) return false;
  if (!/\.ya?ml$/.test(r.workflowPath)) return false;
  if (r.jobsState !== 'fetched' || r.jobsTotal !== r.jobs.length || r.jobs.length === 0) return false;
  for (const j of r.jobs) if (j.status !== 'completed' || j.conclusion !== 'success') return false;
  for (const o of all) {
    if (o !== r && o.headSha === r.headSha && o.workflowPath === r.workflowPath && o.status === 'completed' && o.conclusion !== 'success') return false;
  }
  return true;
}

const MUTATIONS = ['failed', 'in_progress', 'pr_event', 'branch', 'path_outside', 'path_nested', 'not_fetched', 'fetch_failed', 'truncated', 'no_jobs', 'job_skipped', 'job_cancelled', 'job_queued'] as const;
type Mutation = (typeof MUTATIONS)[number];
/** A qualifying run, then a random subset of mutations (often none), so that qualifying runs are common. */
const runArb = (runId: number) =>
  fc
    .record({
      headSha: fc.constantFrom(C0, C1, C2, C3, C1, C2, S1, OUTSIDE),
      jobCount: fc.integer({ min: 1, max: 3 }),
      attempt: fc.integer({ min: 1, max: 3 }),
      createdAt: fc.date({ min: new Date('2015-01-01'), max: new Date('2030-01-01'), noInvalidDate: true }),
      lint: fc.boolean(),
      mutations: fc.oneof({ weight: 3, arbitrary: fc.constant([] as Mutation[]) }, { weight: 2, arbitrary: fc.subarray([...MUTATIONS], { minLength: 1, maxLength: 2 }) }),
    })
    .map((x): CiRun => {
      const m = new Set<Mutation>(x.mutations);
      let jobs: CiJob[] = Array.from({ length: x.jobCount }, (_, i) => ({
        id: runId * 10 + i + 1,
        name: `job ${i + 1}`,
        status: 'completed',
        conclusion: 'success',
        url: `https://github.com/${FULL}/actions/runs/${runId}/job/${runId * 10 + i + 1}`,
      }));
      if (m.has('job_skipped')) jobs = jobs.map((j, i) => (i === 0 ? { ...j, conclusion: 'skipped' } : j));
      if (m.has('job_cancelled')) jobs = jobs.map((j, i) => (i === jobs.length - 1 ? { ...j, conclusion: 'cancelled' } : j));
      if (m.has('job_queued')) jobs = jobs.map((j, i) => (i === 0 ? { ...j, status: 'queued', conclusion: null } : j));
      if (m.has('no_jobs')) jobs = [];
      let jobsState: CiRun['jobsState'] = 'fetched';
      let jobsTotal: number | null = jobs.length;
      if (m.has('truncated')) { jobsState = 'truncated'; jobsTotal = jobs.length + 1; }
      if (m.has('not_fetched')) { jobsState = 'not_fetched'; jobsTotal = null; jobs = []; }
      if (m.has('fetch_failed')) { jobsState = 'failed'; jobsTotal = null; jobs = []; }
      return {
        runId,
        runAttempt: x.attempt,
        workflowPath: m.has('path_outside') ? 'ci/x.yml' : m.has('path_nested') ? '.github/workflows/a/b.yml' : x.lint ? '.github/workflows/lint.yaml' : '.github/workflows/ci.yml',
        workflowName: 'CI',
        headSha: x.headSha,
        headBranch: m.has('branch') ? 'dev' : 'main',
        event: m.has('pr_event') ? 'pull_request' : 'push',
        status: m.has('in_progress') ? 'in_progress' : 'completed',
        conclusion: m.has('in_progress') ? null : m.has('failed') ? 'failure' : 'success',
        createdAt: x.createdAt.toISOString(),
        htmlUrl: `https://github.com/${FULL}/actions/runs/${runId}`,
        jobsState,
        jobsTotal,
        jobs,
      };
    });
const scenario = fc.integer({ min: 0, max: 7 }).chain((n) =>
  fc.tuple(fc.tuple(...Array.from({ length: n }, (_, i) => runArb(100 + i))), fc.array(fc.boolean(), { minLength: n, maxLength: n }).map((t) => t.map((b, i) => b && i % 3 === 0 && i > 0)), fc.integer({ min: -1, max: Math.max(0, n - 1) })),
);

function build(runs: readonly CiRun[], tamper: readonly boolean[]): SourceRecord[] {
  return runs.map((r, i) => {
    const rec = runRecord(r);
    return tamper[i] ? { ...rec, content: `${rec.content} ` } : rec;
  });
}

describe('last_known_good properties', () => {
  it('never STATED unless every rule holds for the cited run and no nearer run qualifies', () => {
    let stated = 0;
    fc.assert(
      fc.property(scenario, ([runs, tamper, pick]) => {
        const records = build(runs, tamper);
        const s = store(records);
        const ids = pick < 0 || pick >= records.length ? [] : [s.evidence[pick]!.id];
        const res = createClaimReport(scope(), s, { kind: 'last_known_good', evidenceIds: ids });
        if (res.status !== 'STATED') return;
        stated += 1;
        assert.equal(ids.length, 1);
        assert.ok(records.every((r, i) => !(tamper[i])), 'no STATED while any run record fails integrity');
        const cited = runs[pick]!;
        assert.ok(oracleQualifies(cited, runs), 'the cited run meets every rule');
        const at = CHAIN.indexOf(cited.headSha);
        assert.ok(runs.every((o) => o === cited || !oracleQualifies(o, runs) || CHAIN.indexOf(o.headSha) >= at), 'no nearer qualifying run');
        assert.equal(res.citations[0]!.url, cited.htmlUrl);
      }),
      { numRuns: 1500 },
    );
    assert.ok(stated >= 30, `the generator must reach STATED often enough to test anything (reached ${stated} of 1500)`);
  });

  it('when a qualifying run exists and every record is intact, the analyzer publishes the nearest one; NO EVIDENCE never hides it', () => {
    let published = 0;
    fc.assert(
      fc.property(scenario, ([runs, tamper]) => {
        const records = build(runs, tamper);
        const intact = records.every((r, i) => !(tamper[i]));
        const a = analyzeCollection({ repositoryId: REPO, repositoryFullName: FULL, snapshotSha: C0, records, manifestText: null, coverage: scope().coverage, notCollected: [], history: history() });
        const qualifying = runs.filter((r) => oracleQualifies(r, runs));
        if (!intact) {
          assert.notEqual(a.lastKnownGood.status, 'STATED');
          return;
        }
        if (qualifying.length === 0) {
          assert.equal(a.lastKnownGood.status, 'NO EVIDENCE');
          return;
        }
        assert.equal(a.lastKnownGood.status, 'STATED');
        published += 1;
        const nearest = Math.min(...qualifying.map((r) => CHAIN.indexOf(r.headSha)));
        const cited = a.lastKnownGood.status === 'STATED' ? a.lastKnownGood.citations[0]!.url : null;
        assert.ok(qualifying.some((r) => CHAIN.indexOf(r.headSha) === nearest && r.htmlUrl === cited));
        assert.equal(createClaimReport(scope(), store(records), { kind: 'last_known_good', evidenceIds: [] }).status, 'REJECTED');
      }),
      { numRuns: 800 },
    );
    assert.ok(published >= 30, `reached STATED in ${published} of 800 scenarios`);
  });
});
