// Milestone 2 response schemas: last known good, adapter drift, history view.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FindingSchema, FindingsResponseSchema, HistoryResponseSchema, HistoryScanSchema, RejectedFindingSchema } from '../src/index.ts';

const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const citation = {
  evidenceId: 'ev_abc', recordId: 'rec_x', repositoryId: 'github:1', snapshotSha: SHA, sourceKind: 'ci_run', path: 'actions/runs/7/attempts/1',
  startLine: 1, endLine: 15, contentDigest: 'c'.repeat(64), excerpt: '# revenant-ci-run: 1', url: 'https://github.com/o/r/actions/runs/7',
};
const scan = { head: SHA, lastScanned: SHA2, chainLength: 2, stop: 'root', runsCollected: 3, runsOnChain: 2, runsWithJobs: 1, rejected: [{ runId: 7, sha: SHA, chainPosition: 0, reason: 'job_not_success' }] };

describe('Milestone 2 finding schemas', () => {
  it('accepts a STATED last_known_good citing a ci_run record', () => {
    assert.ok(FindingSchema.safeParse({ status: 'STATED', kind: 'last_known_good', origin: 'repository_record', text: 't', citations: [citation] }).success);
  });
  it('accepts a NO EVIDENCE last_known_good with a bounded history scan, and rejects a malformed scan', () => {
    const ne = { status: 'NO EVIDENCE', kind: 'last_known_good', text: 't', searched: { repositoryId: 'github:1', snapshotSha: SHA, eligibleSourceKinds: ['ci_run'], records: [{ recordId: 'rec_x', sourceKind: 'ci_run', path: 'p', result: 'not_qualifying' }], coverage: { partial: true, description: 'd' }, history: scan } };
    assert.ok(FindingSchema.safeParse(ne).success);
    for (const bad of [{ ...scan, stop: 'guessed' }, { ...scan, head: 'short' }, { ...scan, chainLength: -1 }]) {
      assert.equal(HistoryScanSchema.safeParse(bad).success, false, JSON.stringify(bad));
    }
  });
  it('accepts the adapter relation and refuses unknown relations', () => {
    const inf = (relation: string) => ({ status: 'INFERRED', kind: 'adapter_mismatch', relation, text: 't', uncertainty: { establishes: 'e', doesNotEstablish: 'd', weakenedBy: [] }, citations: [citation, citation] });
    assert.ok(FindingSchema.safeParse(inf('documented_adapter_differs')).success);
    assert.equal(FindingSchema.safeParse(inf('guessed_backend')).success, false);
  });
  it('requires lastKnownGood on the findings response, as a finding or a rejection', () => {
    const base = { collectionId: 'col_x', analyzerVersion: 'analysis/2', snapshotSha: SHA, coverage: { partial: true, description: 'd' }, subjects: [], notes: [], findings: [], suppressed: [], unlistedRejectionCount: 0, skippedCandidateCount: 0, steps: [] };
    assert.equal(FindingsResponseSchema.safeParse(base).success, false);
    assert.ok(FindingsResponseSchema.safeParse({ ...base, lastKnownGood: { status: 'REJECTED', kind: 'last_known_good', errors: [{ code: 'incomplete_coverage', detail: 'x' }] } }).success);
    assert.equal(RejectedFindingSchema.safeParse({ status: 'REJECTED', kind: 'made_up', errors: [] }).success, false);
  });
});

describe('History response schema', () => {
  const commit = { sha: SHA, firstParentPosition: 0, authorDate: null, summary: 's', url: null, parents: [{ sha: SHA2, inWindow: false }], tags: [], releases: [], runs: [], pullRequests: [] };
  const ok = { collectionId: 'col_x', repository: 'o/r', pinnedSha: SHA, defaultBranch: 'main', chain: [commit], stop: 'window_boundary', otherCommits: [], coverage: [], counts: { pullRequests: 0, mergedPullRequestsInWindow: 0, pullRequestHeadsInWindow: 0, issues: 0 }, notes: [] };
  it('accepts a well-formed view', () => {
    assert.ok(HistoryResponseSchema.safeParse(ok).success);
  });
  it('refuses short SHAs, a negative position, an unknown stop reason and an unknown jobs state', () => {
    assert.equal(HistoryResponseSchema.safeParse({ ...ok, pinnedSha: 'abc' }).success, false);
    assert.equal(HistoryResponseSchema.safeParse({ ...ok, chain: [{ ...commit, firstParentPosition: -1 }] }).success, false);
    assert.equal(HistoryResponseSchema.safeParse({ ...ok, stop: 'guess' }).success, false);
    const run = { runId: 1, attempt: 1, workflowPath: '.github/workflows/ci.yml', workflowName: 'CI', event: 'push', status: 'completed', conclusion: 'success', jobsState: 'maybe', url: 'https://github.com/o/r/actions/runs/1' };
    assert.equal(HistoryResponseSchema.safeParse({ ...ok, chain: [{ ...commit, runs: [run] }] }).success, false);
  });
});
