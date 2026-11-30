// Milestone 2 collection: workflow runs, job details of candidate runs, pull requests and issues (HB-1).
// Runs after every milestone 1 source, so the existing sources are never sacrificed for these (owner decision 4).
// Every URL is built from identities GitHub returned. Repository text (titles, names) is untrusted and only stored.

import { computeContentDigest, contradicts, firstParentChain, formatCiRunRecord, runRejection } from '@revenant/domain';
import type { CiJob, CiRun } from '@revenant/domain';
import type { CoverageEntry } from '@revenant/contracts';
import { NAME_CAP, TITLE_CAP } from '../config.ts';
import type { Limits } from '../config.ts';
import { GitHubError } from '../github/client.ts';
import type { GitHubClient } from '../github/client.ts';
import { sha256Hex } from './fingerprint.ts';

export interface CiRunData {
  readonly run: CiRun;
  readonly runStartedAt: string | null;
  readonly updatedAt: string | null;
  /** Same order as run.jobs. */
  readonly jobTimes: ReadonlyArray<{ readonly startedAt: string | null; readonly completedAt: string | null }>;
  /** The canonical ci_run record (formatCiRunRecord) and its SHA-256. This is what the evidence gate reads. */
  readonly recordContent: string;
  readonly recordDigest: string;
}

export interface PullRequestData {
  readonly number: number;
  readonly state: string;
  readonly draft: boolean;
  readonly title: string;
  readonly titleTruncated: boolean;
  readonly titleDigest: string;
  readonly htmlUrl: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closedAt: string | null;
  readonly mergedAt: string | null;
  /** Stored as GitHub reported it. Used for a link only when mergedAt is set (HB-2.1); for an open PR it is a test merge. */
  readonly mergeCommitSha: string | null;
  readonly headSha: string;
  readonly baseRef: string;
}

export interface IssueData {
  readonly number: number;
  readonly state: string;
  readonly title: string;
  readonly titleTruncated: boolean;
  readonly titleDigest: string;
  readonly htmlUrl: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closedAt: string | null;
}

export interface HistoryPhase {
  readonly runs: readonly CiRunData[];
  readonly pullRequests: readonly PullRequestData[];
  readonly issues: readonly IssueData[];
  readonly coverage: readonly CoverageEntry[];
}

export interface HistoryInput {
  readonly client: GitHubClient;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly pinnedSha: string;
  readonly commits: ReadonlyArray<{ readonly sha: string; readonly parents: readonly string[] }>;
  readonly limits: Limits;
  /** Set when an earlier source was stopped by the request budget or the rate limit (HB-1.2): every source here is then not collected. */
  readonly stoppedBefore?: { readonly code: string; readonly detail: string } | null;
}

const WORKFLOW_PATH = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const STOPPING = new Set(['request_budget_exhausted', 'rate_limited']);

function cap(text: string, max: number): { value: string; truncated: boolean } {
  return text.length > max ? { value: text.slice(0, max), truncated: true } : { value: text, truncated: false };
}

function errorOf(error: unknown): { code: string; detail: string } {
  if (error instanceof GitHubError) return { code: error.code, detail: error.message };
  return { code: 'internal_error', detail: 'Unexpected error during collection.' };
}

function range(values: ReadonlyArray<string>): string {
  if (values.length === 0) return 'none';
  const sorted = [...values].sort();
  return `${sorted[0]} to ${sorted[sorted.length - 1]}`;
}

const NOT_IN_CAPTURE = 'Not in this capture: the recording was made before this source was collected.';

/** Coverage for a source that returned nothing, either because of an earlier stop or its own error. */
function notReceived(source: CoverageEntry['source'], requested: number | null, e: { code: string; detail: string }, stoppedBefore: boolean): CoverageEntry {
  if (e.code === 'not_recorded') return { source, state: 'not_collected', requested, returned: null, note: NOT_IN_CAPTURE, errorCode: 'not_recorded' };
  if (STOPPING.has(e.code)) {
    const why = e.code === 'rate_limited' ? 'the GitHub rate limit was reached' : 'the request budget was used up';
    return {
      source,
      state: 'not_collected',
      requested,
      returned: null,
      note: stoppedBefore ? `Not collected: ${why} before this source.` : `Not collected: ${why} at this source.`,
      errorCode: e.code,
    };
  }
  return { source, state: 'failed', requested, returned: 0, note: e.detail, errorCode: e.code };
}

export async function collectHistory(input: HistoryInput): Promise<HistoryPhase> {
  const { client, fullName, defaultBranch, limits } = input;
  const coverage: CoverageEntry[] = [];
  // Once the budget or the rate limit stops one source, every later source is not collected (HB-1.2).
  const stop: { at: { code: string; detail: string } | null } = { at: input.stoppedBefore ?? null };
  const stoppedEarlier = stop.at !== null;
  const fail = (e: { code: string; detail: string }) => {
    if (STOPPING.has(e.code) && stop.at === null) stop.at = e;
  };

  // 1. Workflow runs.
  const runs: CiRunData[] = [];
  let runsCollected = false;
  if (stoppedEarlier) {
    coverage.push(notReceived('ci_runs', limits.ciRuns, stop.at!, true));
  } else {
    try {
      const page = await client.listWorkflowRuns(fullName, defaultBranch, limits.ciRuns);
      const prefix = `https://github.com/${fullName}/actions/runs/`.toLowerCase();
      let dropped = 0;
      for (const r of page.data.workflow_runs) {
        // A run is stored only with this repository's run URL and a reported attempt number. Nothing is guessed.
        if (r.html_url.toLowerCase() !== `${prefix}${r.id}` || r.run_attempt === undefined) {
          dropped += 1;
          continue;
        }
        const run: CiRun = {
          runId: r.id,
          runAttempt: r.run_attempt,
          workflowPath: cap(r.path, NAME_CAP).value,
          workflowName: cap(r.name ?? '', NAME_CAP).value,
          headSha: r.head_sha,
          headBranch: cap(r.head_branch ?? '', NAME_CAP).value,
          event: r.event,
          status: r.status ?? '',
          conclusion: r.conclusion ?? null,
          createdAt: r.created_at,
          htmlUrl: r.html_url,
          jobsState: 'not_fetched',
          jobsTotal: null,
          jobs: [],
        };
        runs.push(withRecord(run, r.run_started_at ?? null, r.updated_at ?? null, []));
      }
      runsCollected = true;
      const more = page.hasNext || page.data.total_count > page.data.workflow_runs.length;
      coverage.push({
        source: 'ci_runs',
        state: dropped > 0 ? 'partial' : more ? 'truncated' : 'complete',
        requested: limits.ciRuns,
        returned: runs.length,
        note:
          `${runs.length} push ${runs.length === 1 ? 'run' : 'runs'} on ${defaultBranch} stored (GitHub reported ${page.data.total_count}); created ${range(runs.map((x) => x.run.createdAt))}.` +
          (more ? ' Older runs exist beyond this page.' : '') +
          (dropped > 0 ? ` ${dropped} ${dropped === 1 ? 'run' : 'runs'} with an unexpected URL or no attempt number were not stored.` : ''),
        errorCode: null,
      });
    } catch (error) {
      const e = errorOf(error);
      fail(e);
      coverage.push(notReceived('ci_runs', limits.ciRuns, e, false));
    }
  }

  // 2. Job details: completed, successful push runs on the default branch for commits on the first-parent chain,
  //    nearest first, at most ciJobRuns, stopping once a run qualifies.
  if (!runsCollected) {
    const ciRuns = coverage.find((c) => c.source === 'ci_runs');
    coverage.push({
      source: 'ci_jobs',
      state: 'not_collected',
      requested: null,
      returned: null,
      note: ciRuns?.errorCode === 'not_recorded' ? NOT_IN_CAPTURE : stoppedEarlier ? ciRuns!.note : 'Not collected: workflow runs were not collected.',
      errorCode: ciRuns?.errorCode ?? null,
    });
  } else {
    const { chain } = firstParentChain(input.commits, input.pinnedSha);
    const position = new Map(chain.map((sha, i) => [sha, i]));
    const candidates = runs
      .map((d, index) => ({ d, index, at: position.get(d.run.headSha) }))
      .filter((c): c is { d: CiRunData; index: number; at: number } => {
        const r = c.d.run;
        return c.at !== undefined && r.status === 'completed' && r.conclusion === 'success' && r.event === 'push' && r.headBranch === defaultBranch && WORKFLOW_PATH.test(r.workflowPath);
      })
      .sort((a, b) => a.at - b.at || b.d.run.runId - a.d.run.runId);
    let attempted = 0;
    let fetched = 0;
    let failed = 0;
    let truncatedLists = 0;
    let qualified = false;
    let jobsStop: { code: string; detail: string } | null = null;
    for (const c of candidates) {
      if (qualified || attempted >= limits.ciJobRuns) break;
      attempted += 1;
      const run = c.d.run;
      try {
        const page = await client.listRunJobs(fullName, run.runId, 50);
        const jobUrl = `${run.htmlUrl}/job/`.toLowerCase();
        const valid = page.data.jobs.every((j) => j.run_id === run.runId && typeof j.html_url === 'string' && j.html_url.toLowerCase() === `${jobUrl}${j.id}`);
        if (!valid) {
          failed += 1;
          runs[c.index] = withRecord({ ...run, jobsState: 'failed', jobsTotal: null, jobs: [] }, c.d.runStartedAt, c.d.updatedAt, []);
          continue;
        }
        const jobs: CiJob[] = page.data.jobs.map((j) => ({ id: j.id, name: cap(j.name, NAME_CAP).value, status: j.status, conclusion: j.conclusion ?? null, url: j.html_url as string }));
        const times = page.data.jobs.map((j) => ({ startedAt: j.started_at ?? null, completedAt: j.completed_at ?? null }));
        const complete = !page.hasNext && page.data.total_count === jobs.length;
        if (!complete) truncatedLists += 1;
        fetched += 1;
        const updated: CiRun = { ...run, jobsState: complete ? 'fetched' : 'truncated', jobsTotal: page.data.total_count, jobs };
        runs[c.index] = withRecord(updated, c.d.runStartedAt, c.d.updatedAt, times);
        qualified = runRejection(updated, defaultBranch) === null && !contradicts(updated, runs.map((x) => x.run));
      } catch (error) {
        const e = errorOf(error);
        if (STOPPING.has(e.code) || e.code === 'not_recorded') {
          jobsStop = e;
          if (e.code !== 'not_recorded') fail(e);
          attempted -= 1;
          break;
        }
        failed += 1;
        runs[c.index] = withRecord({ ...run, jobsState: 'failed', jobsTotal: null, jobs: [] }, c.d.runStartedAt, c.d.updatedAt, []);
      }
    }
    const remaining = candidates.length - attempted;
    let state: CoverageEntry['state'] = 'complete';
    let note: string;
    if (candidates.length === 0) {
      note = 'No collected run on the first-parent chain completed with success as a push to the default branch, so no job details were needed.';
    } else {
      note = `${candidates.length} candidate ${candidates.length === 1 ? 'run' : 'runs'} on the first-parent chain; job details requested for ${attempted} (at most ${limits.ciJobRuns}), fetched for ${fetched}.`;
      if (qualified) note += ' Requests stopped at the nearest run whose jobs all succeeded.';
      if (failed > 0) {
        state = 'partial';
        note += ` ${failed} job ${failed === 1 ? 'list' : 'lists'} could not be fetched or validated.`;
      }
      if (truncatedLists > 0) {
        state = state === 'complete' ? 'truncated' : state;
        note += ` ${truncatedLists} job ${truncatedLists === 1 ? 'list was' : 'lists were'} incomplete.`;
      }
      if (jobsStop !== null) {
        state = attempted === 0 && jobsStop.code === 'not_recorded' ? 'not_collected' : 'partial';
        note += jobsStop.code === 'not_recorded' ? ` ${NOT_IN_CAPTURE}` : ` Stopped: ${jobsStop.code === 'rate_limited' ? 'the GitHub rate limit was reached' : 'the request budget was used up'}.`;
      } else if (!qualified && remaining > 0) {
        state = state === 'complete' ? 'truncated' : state;
        note += ` ${remaining} further ${remaining === 1 ? 'candidate was' : 'candidates were'} not examined (cap reached).`;
      }
    }
    coverage.push({ source: 'ci_jobs', state, requested: attempted, returned: fetched, note, errorCode: jobsStop?.code ?? null });
  }

  // 3. Pull requests.
  const pullRequests: PullRequestData[] = [];
  if (stop.at !== null) {
    coverage.push(notReceived('pull_requests', limits.pullRequests, stop.at, true));
  } else {
    try {
      const page = await client.listPullRequests(fullName, limits.pullRequests);
      let badUrls = 0;
      for (const p of page.data) {
        // Stored and later rendered as a link, so it must be this repository's pull request page. Nothing else is stored.
        if (p.html_url.toLowerCase() !== `https://github.com/${fullName}/pull/${p.number}`.toLowerCase()) {
          badUrls += 1;
          continue;
        }
        const t = cap(p.title, TITLE_CAP);
        pullRequests.push({
          number: p.number,
          state: p.state,
          draft: p.draft ?? false,
          title: t.value,
          titleTruncated: t.truncated,
          titleDigest: sha256Hex(p.title),
          htmlUrl: p.html_url,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
          closedAt: p.closed_at ?? null,
          mergedAt: p.merged_at ?? null,
          mergeCommitSha: p.merge_commit_sha ?? null,
          headSha: p.head.sha,
          baseRef: cap(p.base.ref, NAME_CAP).value,
        });
      }
      const merged = pullRequests.filter((p) => p.mergedAt !== null).length;
      coverage.push({
        source: 'pull_requests',
        state: badUrls > 0 ? 'partial' : page.hasNext ? 'truncated' : 'complete',
        requested: limits.pullRequests,
        returned: pullRequests.length,
        note:
          `${pullRequests.length} pull ${pullRequests.length === 1 ? 'request' : 'requests'} stored (${merged} merged), most recently updated first; updated ${range(pullRequests.map((p) => p.updatedAt))}.` +
          (page.hasNext ? ' Less recently updated pull requests exist beyond this page.' : '') +
          (badUrls > 0 ? ` ${badUrls} pull ${badUrls === 1 ? 'request' : 'requests'} with an unexpected URL ${badUrls === 1 ? 'was' : 'were'} not stored.` : '') +
          ' Titles, numbers and merge metadata only.',
        errorCode: null,
      });
    } catch (error) {
      const e = errorOf(error);
      fail(e);
      coverage.push(notReceived('pull_requests', limits.pullRequests, e, false));
    }
  }

  // 4. Issues. Items with a pull_request field are pull requests and are not stored as issues (HB-1.4).
  const issues: IssueData[] = [];
  if (stop.at !== null) {
    coverage.push(notReceived('issues', limits.issues, stop.at, true));
  } else {
    try {
      const page = await client.listIssues(fullName, limits.issues);
      let prItems = 0;
      let badUrls = 0;
      for (const i of page.data) {
        if (i.pull_request !== undefined) {
          prItems += 1;
          continue;
        }
        if (i.html_url.toLowerCase() !== `https://github.com/${fullName}/issues/${i.number}`.toLowerCase()) {
          badUrls += 1;
          continue;
        }
        const t = cap(i.title, TITLE_CAP);
        issues.push({
          number: i.number,
          state: i.state,
          title: t.value,
          titleTruncated: t.truncated,
          titleDigest: sha256Hex(i.title),
          htmlUrl: i.html_url,
          createdAt: i.created_at,
          updatedAt: i.updated_at,
          closedAt: i.closed_at ?? null,
        });
      }
      coverage.push({
        source: 'issues',
        state: badUrls > 0 ? 'partial' : page.hasNext ? 'truncated' : 'complete',
        requested: limits.issues,
        returned: issues.length,
        note:
          `${issues.length} ${issues.length === 1 ? 'issue' : 'issues'} stored, most recently updated first; updated ${range(issues.map((x) => x.updatedAt))}. ` +
          `${prItems} pull ${prItems === 1 ? 'request' : 'requests'} in the same list ${prItems === 1 ? 'was' : 'were'} not stored as issues.` +
          (page.hasNext ? ' Less recently updated items exist beyond this page.' : '') +
          (badUrls > 0 ? ` ${badUrls} ${badUrls === 1 ? 'issue' : 'issues'} with an unexpected URL ${badUrls === 1 ? 'was' : 'were'} not stored.` : '') +
          ' Titles and numbers only; no issue is linked to a commit in this version.',
        errorCode: null,
      });
    } catch (error) {
      const e = errorOf(error);
      fail(e);
      coverage.push(notReceived('issues', limits.issues, e, false));
    }
  }

  return { runs, pullRequests, issues, coverage };
}

function withRecord(run: CiRun, runStartedAt: string | null, updatedAt: string | null, jobTimes: CiRunData['jobTimes']): CiRunData {
  const recordContent = formatCiRunRecord(run);
  return { run, runStartedAt, updatedAt, jobTimes, recordContent, recordDigest: computeContentDigest(recordContent) };
}
