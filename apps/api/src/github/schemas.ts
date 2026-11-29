// Zod schemas for the GitHub REST responses the collector uses.
// Zod objects strip undeclared keys. That is also the recording projection: author emails,
// account logins, avatar URLs and every other field not listed here are never stored.

import { z } from 'zod';

export const SHA = z.string().regex(/^[0-9a-f]{40}$/);
const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const RepositorySchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string().regex(FULL_NAME).max(200),
  private: z.boolean(),
  archived: z.boolean(),
  default_branch: z.string().min(1).max(255),
  license: z.object({ spdx_id: z.string().max(100).nullable() }).nullish(),
});
export type GitHubRepository = z.infer<typeof RepositorySchema>;

export const BranchSchema = z.object({
  name: z.string().min(1).max(255),
  commit: z.object({
    sha: SHA,
    commit: z.object({ tree: z.object({ sha: SHA }) }),
  }),
});
export type GitHubBranch = z.infer<typeof BranchSchema>;

export const CommitListSchema = z.array(
  z.object({
    sha: SHA,
    parents: z.array(z.object({ sha: SHA })).max(16),
    commit: z.object({
      // email is deliberately not declared, so it is stripped.
      author: z.object({ name: z.string().max(500), date: z.string().max(40) }).nullish(),
      committer: z.object({ date: z.string().max(40) }).nullish(),
      message: z.string(),
    }),
  }),
);
export type GitHubCommitList = z.infer<typeof CommitListSchema>;

export const TagListSchema = z.array(z.object({ name: z.string().min(1).max(255), commit: z.object({ sha: SHA }) }));
export type GitHubTagList = z.infer<typeof TagListSchema>;

export const ReleaseListSchema = z.array(
  z.object({
    id: z.number().int().positive(),
    tag_name: z.string().min(1).max(255),
    name: z.string().max(500).nullish(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    published_at: z.string().max(40).nullish(),
  }),
);
export type GitHubReleaseList = z.infer<typeof ReleaseListSchema>;

export const TreeSchema = z.object({
  sha: SHA,
  truncated: z.boolean(),
  tree: z.array(
    z.object({
      path: z.string().max(4096),
      mode: z.string().max(10),
      type: z.string().max(10),
      sha: SHA,
      size: z.number().int().nonnegative().optional(),
    }),
  ),
});
export type GitHubTree = z.infer<typeof TreeSchema>;

export const BlobSchema = z.object({
  sha: SHA,
  size: z.number().int().nonnegative(),
  encoding: z.string().max(20),
  content: z.string(),
});
export type GitHubBlob = z.infer<typeof BlobSchema>;

// Milestone 2. Field names follow GitHub REST API version 2022-11-28. Text fields are capped by the collector after
// parsing (with a digest of the full value), not here, so a long title does not make a whole page invalid.
// Not declared, so never stored: actor, triggering_actor, head_commit (it carries author emails), repository,
// head_repository, user, assignees, labels, body and every other field.
const Timestamp = z.string().max(40);
export const WorkflowRunListSchema = z.object({
  total_count: z.number().int().nonnegative(),
  workflow_runs: z.array(
    z.object({
      id: z.number().int().positive(),
      // Optional in GitHub's REST reference (2022-11-28). A run without it is not stored (see collect).
      run_attempt: z.number().int().positive().optional(),
      name: z.string().max(4096).nullish(),
      path: z.string().max(4096),
      head_sha: SHA,
      head_branch: z.string().max(4096).nullish(),
      event: z.string().max(100),
      status: z.string().max(40).nullish(),
      conclusion: z.string().max(40).nullish(),
      html_url: z.string().max(2048),
      created_at: Timestamp,
      run_started_at: Timestamp.nullish(),
      updated_at: Timestamp.nullish(),
    }),
  ),
});
export type GitHubWorkflowRunList = z.infer<typeof WorkflowRunListSchema>;

export const JobListSchema = z.object({
  total_count: z.number().int().nonnegative(),
  jobs: z.array(
    z.object({
      id: z.number().int().positive(),
      run_id: z.number().int().positive(),
      run_attempt: z.number().int().positive().optional(),
      name: z.string().max(4096),
      status: z.string().max(40),
      conclusion: z.string().max(40).nullish(),
      started_at: Timestamp.nullish(),
      completed_at: Timestamp.nullish(),
      html_url: z.string().max(2048).nullish(),
    }),
  ),
});
export type GitHubJobList = z.infer<typeof JobListSchema>;

export const PullRequestListSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    state: z.string().max(20),
    draft: z.boolean().optional(),
    title: z.string().max(65536),
    html_url: z.string().max(2048),
    created_at: Timestamp,
    updated_at: Timestamp,
    closed_at: Timestamp.nullish(),
    merged_at: Timestamp.nullish(),
    merge_commit_sha: SHA.nullish(),
    head: z.object({ sha: SHA }),
    base: z.object({ ref: z.string().max(4096) }),
  }),
);
export type GitHubPullRequestList = z.infer<typeof PullRequestListSchema>;

export const IssueListSchema = z.array(
  z.object({
    number: z.number().int().positive(),
    state: z.string().max(20),
    title: z.string().max(65536),
    html_url: z.string().max(2048),
    created_at: Timestamp,
    updated_at: Timestamp,
    closed_at: Timestamp.nullish(),
    /** Present on pull requests. Only its presence is kept. */
    pull_request: z.object({}).optional(),
  }),
);
export type GitHubIssueList = z.infer<typeof IssueListSchema>;

export const RateLimitResponseSchema = z.object({
  resources: z.object({
    core: z.object({ limit: z.number().int(), remaining: z.number().int(), reset: z.number().int() }),
  }),
});
export type GitHubRateLimitResponse = z.infer<typeof RateLimitResponseSchema>;

const ROUTES: Array<[RegExp, z.ZodType]> = [
  [/^\/repos\/[^/]+\/[^/]+$/, RepositorySchema],
  [/^\/repos\/[^/]+\/[^/]+\/branches\/.+$/, BranchSchema],
  [/^\/repos\/[^/]+\/[^/]+\/commits$/, CommitListSchema],
  [/^\/repos\/[^/]+\/[^/]+\/tags$/, TagListSchema],
  [/^\/repos\/[^/]+\/[^/]+\/releases$/, ReleaseListSchema],
  [/^\/repos\/[^/]+\/[^/]+\/git\/trees\/[0-9a-f]{40}$/, TreeSchema],
  [/^\/repos\/[^/]+\/[^/]+\/git\/blobs\/[0-9a-f]{40}$/, BlobSchema],
  [/^\/repos\/[^/]+\/[^/]+\/actions\/runs$/, WorkflowRunListSchema],
  [/^\/repos\/[^/]+\/[^/]+\/actions\/runs\/\d+\/jobs$/, JobListSchema],
  [/^\/repos\/[^/]+\/[^/]+\/pulls$/, PullRequestListSchema],
  [/^\/repos\/[^/]+\/[^/]+\/issues$/, IssueListSchema],
];

/**
 * Projects a successful response body through the schema for its endpoint, dropping every
 * undeclared field. Returns null when the path is unknown or the body does not parse.
 */
export function projectForRecording(pathname: string, json: unknown): unknown {
  for (const [pattern, schema] of ROUTES) {
    if (pattern.test(pathname)) {
      const parsed = schema.safeParse(json);
      return parsed.success ? parsed.data : null;
    }
  }
  return null;
}
