// SYNTHETIC history fixtures for the milestone 2 gate rules. Nothing here comes from a real repository.
import { computeContentDigest, formatCiRunRecord } from '../src/index.ts';
import type { CiJob, CiRun, EvidenceItem, HistoryCommit, ReportScope, SourceRecord, TrustedEvidenceStore, TrustedHistory } from '../src/index.ts';

export const REPO = 'github:4242';
export const FULL = 'synthetic/history-demo';
const sha = (c: string): string => c.repeat(40);
/** First-parent chain c0 (head) -> c1 -> c2 -> c3 (root). c1 is a merge whose second parent is s1 (off the chain). */
export const C0 = sha('a');
export const C1 = sha('b');
export const C2 = sha('c');
export const C3 = sha('d');
export const S1 = sha('e');
export const OUTSIDE = sha('f');
export const COMMITS: HistoryCommit[] = [
  { sha: C0, parents: [C1] },
  { sha: C1, parents: [C2, S1] },
  { sha: C2, parents: [C3] },
  { sha: C3, parents: [] },
  { sha: S1, parents: [C3] },
];

export function history(over: Partial<TrustedHistory> = {}): TrustedHistory {
  return { commits: COMMITS, defaultBranch: 'main', runsCollected: true, runsCoverage: { partial: false, description: 'One page of 50 runs held every run; job details fetched for the candidates.' }, ...over };
}

export function scope(over: Partial<ReportScope> = {}): ReportScope {
  return { repositoryId: REPO, repositoryFullName: FULL, snapshotSha: C0, subjectModule: 'ci', coverage: { partial: true, description: 'Bounded synthetic collection.' }, ...over };
}

export function job(runId: number, n: number, over: Partial<CiJob> = {}): CiJob {
  const id = runId * 10 + n;
  return { id, name: `build (${n})`, status: 'completed', conclusion: 'success', url: `https://github.com/${FULL}/actions/runs/${runId}/job/${id}`, ...over };
}

/** A qualifying run by default: completed, success, push to main, two successful jobs fetched. */
export function run(runId: number, headSha: string, over: Partial<CiRun> = {}): CiRun {
  const jobs = over.jobs ?? [job(runId, 1), job(runId, 2)];
  return {
    runId,
    runAttempt: 1,
    workflowPath: '.github/workflows/ci.yml',
    workflowName: 'CI',
    headSha,
    headBranch: 'main',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
    createdAt: '2023-05-01T10:00:00Z',
    htmlUrl: `https://github.com/${FULL}/actions/runs/${runId}`,
    jobsState: 'fetched',
    jobsTotal: jobs.length,
    ...over,
    jobs,
  };
}

/** A failed run whose jobs were not fetched (the importer only fetches jobs for successful runs). */
export function failedRun(runId: number, headSha: string, over: Partial<CiRun> = {}): CiRun {
  return run(runId, headSha, { conclusion: 'failure', jobsState: 'not_fetched', jobsTotal: null, jobs: [], ...over });
}

export function runRecord(r: CiRun, over: Partial<SourceRecord> = {}): SourceRecord {
  const content = formatCiRunRecord(r);
  return {
    id: `rec_run_${r.runId}`,
    repositoryId: REPO,
    snapshotSha: C0,
    kind: 'ci_run',
    path: `actions/runs/${r.runId}/attempts/${r.runAttempt}`,
    author: null,
    content,
    contentDigest: computeContentDigest(content),
    ...over,
  };
}

export function lineCount(content: string): number {
  return content.split('\n').filter((_, i, all) => i < all.length - 1 || all[i] !== '').length;
}

/** Issues one whole-record evidence ID per record, named ev_<runId>. */
export function store(records: SourceRecord[], h: TrustedHistory | null = history()): TrustedEvidenceStore {
  const evidence: EvidenceItem[] = records.map((r) => ({ id: `ev_${r.id.replace(/^rec_/, '')}`, recordId: r.id, startLine: 1, endLine: lineCount(r.content) }));
  return h === null ? { records, evidence } : { records, evidence, history: h };
}

export const ev = (runId: number): string => `ev_run_${runId}`;
