// Response schemas for the REVENANT API. Shared by the API tests, the browser UI and later MCP.
// Clients parse every response with these and refuse to render anything that does not match.
import { z } from 'zod';
import { CollectionStatusSchema, CoverageSourceSchema, CoverageStateSchema, DataOriginSchema } from './coverage.ts';

const Sha = z.string().regex(/^[0-9a-f]{40}$/);
const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const Iso = z.string().min(1).max(40);

export const CoverageEntrySchema = z.object({
  source: CoverageSourceSchema,
  state: CoverageStateSchema,
  requested: z.number().int().nullable(),
  returned: z.number().int().nullable(),
  note: z.string(),
  errorCode: z.string().nullable(),
});

export const CollectionSummarySchema = z.object({
  id: z.string(),
  status: CollectionStatusSchema,
  dataOrigin: DataOriginSchema,
  repository: z.string().nullable(),
  pinnedSha: Sha.nullable(),
  collectedAt: Iso,
  completeness: z.string().nullable(),
});
export const CollectionListSchema = z.object({ collections: z.array(CollectionSummarySchema) });

export const CollectionViewSchema = z.object({
  id: z.string(),
  status: CollectionStatusSchema,
  dataOrigin: DataOriginSchema,
  collectorVersion: z.string(),
  limits: z.object({
    commits: z.number(), tags: z.number(), releases: z.number(), files: z.number(), fileBytes: z.number(),
    /** Milestone 2 limits. Absent on collections made by ingest/1. */
    ciRuns: z.number().optional(), ciJobRuns: z.number().optional(), pullRequests: z.number().optional(), issues: z.number().optional(),
  }),
  startedAt: Iso,
  collectedAt: Iso.nullable(),
  capturedAt: Iso.nullable(),
  replaySource: z.string().nullable(),
  repository: z
    .object({
      providerId: z.string(),
      fullName: z.string().nullable(),
      defaultBranch: z.string().nullable(),
      archived: z.boolean().nullable(),
      licenseSpdx: z.string().nullable(),
    })
    .nullable(),
  pinnedSha: Sha.nullable(),
  snapshotId: z.string().nullable(),
  completeness: z.string().nullable(),
  suitableForRepair: z.literal(false),
  suitableForRepairReason: z.string(),
  fingerprints: z.object({ content: Hex64, observation: Hex64, outcome: Hex64 }).nullable(),
  requestsUsed: z.number().int(),
  rateLimitObserved: z.object({ limit: z.number().nullable(), remaining: z.number(), resetAt: z.string().nullable() }).nullable(),
  error: z.object({ code: z.string(), detail: z.string() }).nullable(),
  coverage: z.array(CoverageEntrySchema),
  commitsInWindow: z.number().int(),
  omissions: z.array(z.object({ path: z.string(), reason: z.string(), size: z.number().nullable(), gitBlobSha: z.string().nullable() })),
  omissionCounts: z.record(z.string(), z.number()),
  tags: z.array(z.object({ name: z.string(), commitSha: Sha, observedAt: Iso })),
  releases: z.array(
    z.object({
      providerId: z.string(),
      tagName: z.string(),
      name: z.string().nullable(),
      prerelease: z.boolean(),
      publishedAt: z.string().nullable(),
      tagCommitSha: Sha.nullable(),
      observedAt: Iso,
    }),
  ),
});

export const RecordMetaSchema = z.object({
  recordId: z.string(),
  path: z.string(),
  kind: z.string(),
  selectionRule: z.string(),
  position: z.number().int(),
  sizeBytes: z.number().int(),
  contentDigest: Hex64,
  gitBlobSha: Sha,
  githubUrl: z.string().url().nullable(),
});
export const RecordListSchema = z.object({ collectionId: z.string(), records: z.array(RecordMetaSchema) });

export const RecordViewSchema = z.object({
  recordId: z.string(),
  repositoryId: z.string(),
  snapshotSha: Sha,
  path: z.string(),
  content: z.string(),
  contentDigest: Hex64,
  gitBlobSha: Sha,
  sizeBytes: z.number().int(),
  author: z.null(),
  integrity: z.enum(['verified', 'failed']),
  collectionId: z.string().nullable(),
  githubUrl: z.string().url().nullable(),
});

export const ImportStartedSchema = z.object({
  collectionId: z.string(),
  status: z.literal('running'),
  dataOrigin: DataOriginSchema,
  shared: z.boolean(),
});

export const ApiErrorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

/** One collected commit in GET /api/collections/:id/history. A view of stored observations; no claim logic. */
export const HistoryCommitSchema = z.object({
  sha: Sha,
  /** 0 = pinned head. null for window commits that are not on the first-parent chain. */
  firstParentPosition: z.number().int().nonnegative().nullable(),
  /** Author date as GitHub reported it. Context only: the order is ancestry, never this date. */
  authorDate: z.string().nullable(),
  /** First line of the commit message, capped. Untrusted author text. */
  summary: z.string(),
  url: z.string().url().nullable(),
  parents: z.array(z.object({ sha: Sha, inWindow: z.boolean() })),
  tags: z.array(z.string()),
  releases: z.array(z.object({ tagName: z.string(), name: z.string().nullable(), prerelease: z.boolean() })),
  runs: z.array(
    z.object({
      runId: z.number().int().positive(),
      attempt: z.number().int().positive(),
      workflowPath: z.string(),
      workflowName: z.string(),
      event: z.string(),
      status: z.string(),
      conclusion: z.string().nullable(),
      jobsState: z.enum(['fetched', 'not_fetched', 'truncated', 'failed']),
      url: z.string().url(),
    }),
  ),
  /**
   * PRs linked to this commit by GitHub metadata only: `merge_commit` = merged, and this is its merge commit;
   * `head` = this is the PR's head commit (HB-2.1, "PR head"). Nothing else creates a link.
   */
  pullRequests: z.array(z.object({ number: z.number().int().positive(), title: z.string(), url: z.string().url(), via: z.enum(['merge_commit', 'head']) })),
});

export const HistoryResponseSchema = z.object({
  collectionId: z.string(),
  repository: z.string().nullable(),
  pinnedSha: Sha,
  defaultBranch: z.string().nullable(),
  chain: z.array(HistoryCommitSchema),
  /** not_collected: the commit window was not collected, so no chain exists. */
  stop: z.enum(['root', 'window_boundary', 'invalid_graph', 'not_collected']),
  otherCommits: z.array(HistoryCommitSchema),
  coverage: z.array(CoverageEntrySchema),
  counts: z.object({
    pullRequests: z.number().int().nonnegative(),
    mergedPullRequestsInWindow: z.number().int().nonnegative(),
    pullRequestHeadsInWindow: z.number().int().nonnegative(),
    issues: z.number().int().nonnegative(),
  }),
  notes: z.array(z.string()),
});
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;
export type HistoryCommit = z.infer<typeof HistoryCommitSchema>;

export type CollectionSummary = z.infer<typeof CollectionSummarySchema>;
export type CollectionViewData = z.infer<typeof CollectionViewSchema>;
export type RecordMeta = z.infer<typeof RecordMetaSchema>;
export type RecordViewData = z.infer<typeof RecordViewSchema>;
export type ImportStarted = z.infer<typeof ImportStartedSchema>;

/** GitHub blob permalink at an exact SHA, built only from stored metadata. */
export function githubBlobUrl(fullName: string, sha: string, path: string, start?: number, end?: number): string | null {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) || !/^[0-9a-f]{40}$/.test(sha)) return null;
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const anchor = start === undefined ? '' : end === undefined || end === start ? `#L${start}` : `#L${start}-L${end}`;
  return `https://github.com/${fullName}/blob/${sha}/${encoded}${anchor}`;
}
