// Read-only GitHub client. Every method issues exactly one GET through a guarded transport.
// Rate-limit state comes only from live responses. Recorded and synthetic transports cannot set it.

import type { z } from 'zod';
import { MAX_RESPONSE_BYTES, MAX_SLEEP_MS, REQUEST_TIMEOUT_MS } from '../config.ts';
import {
  BlobSchema,
  BranchSchema,
  CommitListSchema,
  IssueListSchema,
  JobListSchema,
  PullRequestListSchema,
  WorkflowRunListSchema,
  RateLimitResponseSchema,
  ReleaseListSchema,
  RepositorySchema,
  TagListSchema,
  TreeSchema,
} from './schemas.ts';
import type {
  GitHubBlob,
  GitHubBranch,
  GitHubCommitList,
  GitHubIssueList,
  GitHubJobList,
  GitHubPullRequestList,
  GitHubWorkflowRunList,
  GitHubRateLimitResponse,
  GitHubReleaseList,
  GitHubRepository,
  GitHubTagList,
  GitHubTree,
} from './schemas.ts';
import { GITHUB_API_ORIGIN, ReadOnlyGuard, TransportError } from './transport.ts';
import type { LiveRateLimit, RawResponse, Transport } from './transport.ts';

export type GitHubErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'rate_limited'
  | 'upstream_error'
  | 'timeout'
  | 'invalid_response'
  | 'response_too_large'
  | 'request_budget_exhausted'
  | 'http_error'
  | 'blocked'
  /** A replayed capture has no response for this request. Never retried, never treated as a GitHub failure. */
  | 'not_recorded';

export class GitHubError extends Error {
  readonly code: GitHubErrorCode;
  readonly status: number | null;
  readonly resetAt: string | null;
  constructor(code: GitHubErrorCode, message: string, extra: { status?: number; resetAt?: string | null } = {}) {
    super(message);
    this.name = 'GitHubError';
    this.code = code;
    this.status = extra.status ?? null;
    this.resetAt = extra.resetAt ?? null;
  }
}

/** Counts every GET, including retries. */
export class RequestBudget {
  readonly max: number;
  used = 0;
  constructor(max: number) {
    if (!Number.isInteger(max) || max < 1) throw new RangeError('Request budget must be a positive integer.');
    this.max = max;
  }
  take(): void {
    if (this.used >= this.max) throw new GitHubError('request_budget_exhausted', `Request budget of ${this.max} is used up.`);
    this.used += 1;
  }
  get remaining(): number {
    return this.max - this.used;
  }
}

export interface GitHubClientOptions {
  readonly transport: Transport;
  readonly budget: RequestBudget;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
}

export interface Page<T> {
  readonly data: T;
  readonly hasNext: boolean;
  readonly receivedAt: string;
}

const OWNER_OR_REPO = /^[A-Za-z0-9._-]{1,100}$/;
const TREE_OR_BLOB_SHA = /^[0-9a-f]{40}$/;

/** Validates an `owner/name` string returned by GitHub before it is placed in a path. */
export function repoPath(fullName: string): string {
  const parts = fullName.split('/');
  const [owner, name] = parts;
  const dots = (s: string): boolean => s === '.' || s === '..';
  if (
    parts.length !== 2 ||
    owner === undefined ||
    name === undefined ||
    !OWNER_OR_REPO.test(owner) ||
    !OWNER_OR_REPO.test(name) ||
    dots(owner) ||
    dots(name)
  ) {
    throw new GitHubError('blocked', 'Repository name is not a valid owner/name.');
  }
  return `/repos/${owner}/${name}`;
}

function encodeBranch(branch: string): string {
  const segments = branch.split('/');
  // eslint-disable-next-line no-control-regex
  if (segments.some((s) => s === '' || s === '.' || s === '..' || /[\x00-\x1f\x7f]/.test(s))) {
    throw new GitHubError('blocked', 'Branch name is not safe to place in a path.');
  }
  return segments.map(encodeURIComponent).join('/');
}

function requireSha(sha: string): string {
  if (!TREE_OR_BLOB_SHA.test(sha)) throw new GitHubError('blocked', 'Expected a 40-character SHA.');
  return sha;
}

export class GitHubClient {
  readonly #transport: Transport;
  readonly #budget: RequestBudget;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #timeoutMs: number;
  readonly #maxBytes: number;
  #rateLimit: LiveRateLimit | null = null;

  constructor(options: GitHubClientOptions) {
    this.#transport = new ReadOnlyGuard(options.transport);
    this.#budget = options.budget;
    this.#now = options.now ?? (() => new Date());
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
    this.#maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  }

  get origin() {
    return this.#transport.origin;
  }
  get requestsUsed(): number {
    return this.#budget.used;
  }
  /** Latest rate-limit state seen on a live response. Always null for recorded or synthetic transports. */
  get rateLimit(): LiveRateLimit | null {
    return this.#rateLimit;
  }

  getRepository(owner: string, name: string): Promise<Page<GitHubRepository>> {
    return this.#get(repoPath(`${owner}/${name}`), {}, RepositorySchema);
  }
  getBranch(fullName: string, branch: string): Promise<Page<GitHubBranch>> {
    return this.#get(`${repoPath(fullName)}/branches/${encodeBranch(branch)}`, {}, BranchSchema);
  }
  listCommits(fullName: string, sha: string, perPage: number): Promise<Page<GitHubCommitList>> {
    return this.#get(`${repoPath(fullName)}/commits`, { sha: requireSha(sha), per_page: perPage }, CommitListSchema);
  }
  listTags(fullName: string, perPage: number): Promise<Page<GitHubTagList>> {
    return this.#get(`${repoPath(fullName)}/tags`, { per_page: perPage }, TagListSchema);
  }
  listReleases(fullName: string, perPage: number): Promise<Page<GitHubReleaseList>> {
    return this.#get(`${repoPath(fullName)}/releases`, { per_page: perPage }, ReleaseListSchema);
  }
  getTree(fullName: string, treeSha: string): Promise<Page<GitHubTree>> {
    return this.#get(`${repoPath(fullName)}/git/trees/${requireSha(treeSha)}`, { recursive: 1 }, TreeSchema);
  }
  getBlob(fullName: string, blobSha: string): Promise<Page<GitHubBlob>> {
    return this.#get(`${repoPath(fullName)}/git/blobs/${requireSha(blobSha)}`, {}, BlobSchema);
  }
  /** One page of push runs on the default branch, newest first. The branch name comes from GitHub's repository response. */
  listWorkflowRuns(fullName: string, branch: string, perPage: number): Promise<Page<GitHubWorkflowRunList>> {
    encodeBranch(branch);
    return this.#get(`${repoPath(fullName)}/actions/runs`, { branch, event: 'push', exclude_pull_requests: 'true', per_page: perPage }, WorkflowRunListSchema);
  }
  /** Jobs of the latest attempt of one run. The run ID comes from GitHub's run list. */
  listRunJobs(fullName: string, runId: number, perPage: number): Promise<Page<GitHubJobList>> {
    if (!Number.isSafeInteger(runId) || runId < 1) throw new GitHubError('blocked', 'Expected a positive integer run ID.');
    return this.#get(`${repoPath(fullName)}/actions/runs/${runId}/jobs`, { filter: 'latest', per_page: perPage }, JobListSchema);
  }
  listPullRequests(fullName: string, perPage: number): Promise<Page<GitHubPullRequestList>> {
    return this.#get(`${repoPath(fullName)}/pulls`, { state: 'all', sort: 'updated', direction: 'desc', per_page: perPage }, PullRequestListSchema);
  }
  /** The issues endpoint also returns pull requests; the collector separates them. */
  listIssues(fullName: string, perPage: number): Promise<Page<GitHubIssueList>> {
    return this.#get(`${repoPath(fullName)}/issues`, { state: 'all', sort: 'updated', direction: 'desc', per_page: perPage }, IssueListSchema);
  }
  /** Diagnostic. GitHub does not count this request against the core quota, but it still counts against our budget. */
  getRateLimit(): Promise<Page<GitHubRateLimitResponse>> {
    return this.#get('/rate_limit', {}, RateLimitResponseSchema);
  }

  async #get<S extends z.ZodType>(path: string, query: Record<string, string | number>, schema: S): Promise<Page<z.output<S>>> {
    const url = new URL(path, GITHUB_API_ORIGIN);
    for (const key of Object.keys(query).sort()) url.searchParams.set(key, String(query[key]));

    let upstreamRetried = false;
    let limitRetried = false;
    for (;;) {
      this.#assertNotRateLimited();
      this.#budget.take();

      let response: RawResponse;
      try {
        response = await this.#transport.get(url, {
          headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
          signal: AbortSignal.timeout(this.#timeoutMs),
          maxBytes: this.#maxBytes,
        });
      } catch (error) {
        if (error instanceof GitHubError) throw error;
        const code = error instanceof TransportError ? error.code : 'network';
        if (code === 'response_too_large') throw new GitHubError('response_too_large', 'The response was larger than the allowed size.');
        if (code === 'blocked') throw new GitHubError('blocked', 'The request was blocked by the read-only guard.');
        if (code === 'not_recorded') throw new GitHubError('not_recorded', 'This request is not in the recorded capture.');
        if (!upstreamRetried) {
          upstreamRetried = true;
          await this.#sleep(250);
          continue;
        }
        throw new GitHubError(code === 'timeout' ? 'timeout' : 'upstream_error', 'GitHub could not be reached.');
      }

      // Only a live transport may set rate-limit state. Replayed headers are never current limits.
      if (this.#transport.origin === 'live_github' && response.rateLimit !== null) this.#rateLimit = response.rateLimit;

      if (response.status === 200) return this.#parse(response, schema);
      if (response.status === 404) throw new GitHubError('not_found', 'GitHub returned 404.', { status: 404 });

      if (response.status === 429 || response.status === 403) {
        const live = this.#transport.origin === 'live_github';
        const retryAfter = response.headers['retry-after'];
        const exhausted = response.rateLimit !== null && response.rateLimit.remaining === 0;
        if (live && (response.status === 429 || retryAfter !== undefined || exhausted)) {
          const resetAt = this.#rateLimit?.resetAt ?? null;
          const waitMs = this.#waitMs(retryAfter, resetAt);
          if (!limitRetried && waitMs !== null && waitMs <= MAX_SLEEP_MS) {
            limitRetried = true;
            await this.#sleep(waitMs);
            this.#rateLimit = null; // the window has reset; the next live response sets fresh state
            continue;
          }
          throw new GitHubError('rate_limited', 'GitHub rate limit reached.', { status: response.status, resetAt });
        }
        throw new GitHubError('forbidden', `GitHub returned ${response.status}.`, { status: response.status });
      }

      if (response.status >= 500) {
        if (!upstreamRetried) {
          upstreamRetried = true;
          await this.#sleep(250);
          continue;
        }
        throw new GitHubError('upstream_error', `GitHub returned ${response.status}.`, { status: response.status });
      }
      throw new GitHubError('http_error', `GitHub returned ${response.status}.`, { status: response.status });
    }
  }

  #assertNotRateLimited(): void {
    const state = this.#rateLimit;
    if (state !== null && state.remaining === 0 && state.resetAt !== null && Date.parse(state.resetAt) > this.#now().getTime()) {
      throw new GitHubError('rate_limited', 'GitHub rate limit is exhausted until the reset time.', { resetAt: state.resetAt });
    }
  }

  #waitMs(retryAfter: string | undefined, resetAt: string | null): number | null {
    if (retryAfter !== undefined) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
    }
    if (resetAt !== null) return Math.max(0, Date.parse(resetAt) - this.#now().getTime());
    return null;
  }

  #parse<S extends z.ZodType>(response: RawResponse, schema: S): Page<z.output<S>> {
    let json: unknown;
    try {
      json = JSON.parse(response.body);
    } catch {
      throw new GitHubError('invalid_response', 'GitHub returned a body that is not JSON.', { status: 200 });
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new GitHubError('invalid_response', 'GitHub returned JSON in an unexpected shape.', { status: 200 });
    const link = response.headers['link'] ?? '';
    return { data: parsed.data, hasNext: /rel="next"/.test(link), receivedAt: response.receivedAt };
  }
}
