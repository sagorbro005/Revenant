// History policy shared by the API, UI and MCP: first-parent ancestry and the `ci_run` record format.
// The importer writes `ci_run` records with formatCiRunRecord; the evidence gate reads them with readCiRunRecord.
// Nothing here reads timestamps to order anything.

export interface HistoryCommit {
  readonly sha: string;
  readonly parents: readonly string[];
}

export type ChainStop = 'root' | 'window_boundary' | 'invalid_graph';

export interface FirstParentChain {
  /** SHAs from the head along first parents. chain[0] is the head. */
  readonly chain: readonly string[];
  readonly stop: ChainStop;
}

const FULL_SHA = /^[0-9a-f]{40}$/;

/**
 * Walks `parents[0]` from `head`. Stops at a root commit, at a first parent outside `commits` (the collected window),
 * or fails closed on a malformed graph (a duplicate SHA, an invalid SHA, a cycle, or a head that is not in the window).
 * The result depends only on SHAs and parent edges, never on input order or dates.
 */
export function firstParentChain(commits: readonly HistoryCommit[], head: string): FirstParentChain {
  const bySha = new Map<string, HistoryCommit>();
  for (const c of commits) {
    if (!FULL_SHA.test(c.sha) || bySha.has(c.sha) || c.parents.some((p) => !FULL_SHA.test(p))) return { chain: [], stop: 'invalid_graph' };
    bySha.set(c.sha, c);
  }
  if (!bySha.has(head)) return { chain: [], stop: 'invalid_graph' };
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | undefined = head;
  while (current !== undefined) {
    if (seen.has(current)) return { chain: [], stop: 'invalid_graph' };
    seen.add(current);
    chain.push(current);
    const first: string | undefined = bySha.get(current)!.parents[0];
    if (first === undefined) return { chain, stop: 'root' };
    if (!bySha.has(first)) return { chain, stop: 'window_boundary' };
    current = first;
  }
  return { chain, stop: 'root' };
}

// ---------------------------------------------------------------------------------------------------------------
// ci_run records

export const CI_RUN_HEADER = '# revenant-ci-run: 1';
export const JOB_STATES = ['fetched', 'not_fetched', 'truncated', 'failed'] as const;
export type JobsState = (typeof JOB_STATES)[number];

export interface CiJob {
  readonly id: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly url: string;
}

export interface CiRun {
  readonly runId: number;
  readonly runAttempt: number;
  readonly workflowPath: string;
  readonly workflowName: string;
  readonly headSha: string;
  readonly headBranch: string;
  readonly event: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly createdAt: string;
  readonly htmlUrl: string;
  /** Whether job details were fetched for this run, and whether that list was complete. */
  readonly jobsState: JobsState;
  /** GitHub's total_count for the latest attempt's jobs, or null when jobs were not fetched. */
  readonly jobsTotal: number | null;
  readonly jobs: readonly CiJob[];
}

const RUN_FIELDS = ['run_id', 'run_attempt', 'workflow_path', 'workflow_name', 'head_sha', 'head_branch', 'event', 'status', 'conclusion', 'created_at', 'html_url', 'jobs_state', 'jobs_total'] as const;

/** Canonical, line-oriented projection: a header, one `key: <JSON value>` line per field, then one line per job. */
export function formatCiRunRecord(run: CiRun): string {
  const value: Record<(typeof RUN_FIELDS)[number], unknown> = {
    run_id: run.runId,
    run_attempt: run.runAttempt,
    workflow_path: run.workflowPath,
    workflow_name: run.workflowName,
    head_sha: run.headSha,
    head_branch: run.headBranch,
    event: run.event,
    status: run.status,
    conclusion: run.conclusion,
    created_at: run.createdAt,
    html_url: run.htmlUrl,
    jobs_state: run.jobsState,
    jobs_total: run.jobsTotal,
  };
  const lines = [CI_RUN_HEADER, ...RUN_FIELDS.map((k) => `${k}: ${JSON.stringify(value[k])}`)];
  for (const j of run.jobs) lines.push(`job: ${JSON.stringify({ id: j.id, name: j.name, status: j.status, conclusion: j.conclusion, url: j.url })}`);
  return `${lines.join('\n')}\n`;
}

const str = (v: unknown, max = 512): v is string => typeof v === 'string' && v.length <= max;
const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const GITHUB_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/\d+(?:\/job\/\d+)?$/;

/** Parses a ci_run record exactly as formatCiRunRecord writes it. Anything else returns null (fail closed). */
export function readCiRunRecord(content: string): CiRun | null {
  const lines = content.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines[0] !== CI_RUN_HEADER || lines.length < 1 + RUN_FIELDS.length) return null;
  const v: Record<string, unknown> = {};
  for (const [i, key] of RUN_FIELDS.entries()) {
    const line = lines[i + 1]!;
    const prefix = `${key}: `;
    if (!line.startsWith(prefix)) return null;
    try {
      v[key] = JSON.parse(line.slice(prefix.length));
    } catch {
      return null;
    }
  }
  const jobs: CiJob[] = [];
  for (const line of lines.slice(1 + RUN_FIELDS.length)) {
    if (!line.startsWith('job: ')) return null;
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(line.slice(5)) as Record<string, unknown>;
    } catch {
      return null;
    }
    if (typeof j !== 'object' || j === null || Object.keys(j).sort().join(',') !== 'conclusion,id,name,status,url') return null;
    if (!posInt(j['id']) || !str(j['name'], 256) || !str(j['status'], 40) || !(j['conclusion'] === null || str(j['conclusion'], 40)) || !str(j['url']) || !GITHUB_URL.test(j['url'] as string)) return null;
    jobs.push({ id: j['id'] as number, name: j['name'] as string, status: j['status'] as string, conclusion: j['conclusion'] as string | null, url: j['url'] as string });
  }
  if (!posInt(v['run_id']) || !posInt(v['run_attempt'])) return null;
  if (!str(v['workflow_path'], 256) || !str(v['workflow_name'], 256) || !str(v['head_branch'], 255) || !str(v['event'], 40) || !str(v['status'], 40) || !str(v['created_at'], 40)) return null;
  if (typeof v['head_sha'] !== 'string' || !FULL_SHA.test(v['head_sha'])) return null;
  if (!(v['conclusion'] === null || str(v['conclusion'], 40))) return null;
  if (!str(v['html_url']) || !GITHUB_URL.test(v['html_url']) || !v['html_url'].endsWith(`/actions/runs/${v['run_id']}`)) return null;
  if (!(JOB_STATES as readonly unknown[]).includes(v['jobs_state'])) return null;
  if (!(v['jobs_total'] === null || (typeof v['jobs_total'] === 'number' && Number.isInteger(v['jobs_total']) && v['jobs_total'] >= 0))) return null;
  if (v['jobs_state'] === 'fetched' && v['jobs_total'] !== jobs.length) return null;
  if (v['jobs_state'] === 'not_fetched' && (jobs.length > 0 || v['jobs_total'] !== null)) return null;
  return {
    runId: v['run_id'] as number,
    runAttempt: v['run_attempt'] as number,
    workflowPath: v['workflow_path'] as string,
    workflowName: v['workflow_name'] as string,
    headSha: v['head_sha'] as string,
    headBranch: v['head_branch'] as string,
    event: v['event'] as string,
    status: v['status'] as string,
    conclusion: v['conclusion'] as string | null,
    createdAt: v['created_at'] as string,
    htmlUrl: v['html_url'] as string,
    jobsState: v['jobs_state'] as JobsState,
    jobsTotal: v['jobs_total'] as number | null,
    jobs,
  };
}

export type RunRejection =
  | 'run_not_success'
  | 'not_push_on_default_branch'
  | 'workflow_path'
  | 'jobs_not_fetched'
  | 'jobs_incomplete'
  | 'no_jobs'
  | 'job_not_success'
  | 'contradictory_run';

/**
 * Why one run does not establish a working build of its commit, or null when it qualifies on its own.
 * Owner decision 1 (milestone 2): every job of a completed, successful push run on the default branch must have
 * completed successfully. A skipped, cancelled, neutral, timed-out or missing job disqualifies the run.
 */
export function runRejection(run: CiRun, defaultBranch: string): RunRejection | null {
  if (run.status !== 'completed' || run.conclusion !== 'success') return 'run_not_success';
  if (run.event !== 'push' || run.headBranch !== defaultBranch) return 'not_push_on_default_branch';
  if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(run.workflowPath)) return 'workflow_path';
  if (run.jobsState === 'not_fetched' || run.jobsState === 'failed') return 'jobs_not_fetched';
  if (run.jobsState !== 'fetched' || run.jobsTotal === null || run.jobsTotal !== run.jobs.length) return 'jobs_incomplete';
  if (run.jobs.length === 0) return 'no_jobs';
  if (run.jobs.some((j) => j.status !== 'completed' || j.conclusion !== 'success')) return 'job_not_success';
  return null;
}

/** Another collected run of the same workflow for the same commit with a different outcome. */
export function contradicts(run: CiRun, others: readonly CiRun[]): boolean {
  return others.some((o) => o.runId !== run.runId && o.headSha === run.headSha && o.workflowPath === run.workflowPath && o.status === 'completed' && o.conclusion !== 'success');
}
