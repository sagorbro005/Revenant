// Response schema for GET /api/collections/:id/findings. Mirrors the domain's checked claim views.
import { z } from 'zod';

const Sha = z.string().regex(/^[0-9a-f]{40}$/);
const SourceKind = z.enum(['source_file', 'decision_record', 'documentation', 'ci_config', 'run_log', 'ci_run', 'manifest', 'runtime_pin']);
const ClaimKind = z.enum(['module_import', 'selection_rationale', 'runtime_mismatch', 'observed_failure', 'last_known_good', 'adapter_mismatch']);

/** The bounded first-parent scan behind a last_known_good NO EVIDENCE result. */
export const HistoryScanSchema = z.object({
  head: Sha,
  lastScanned: Sha.nullable(),
  chainLength: z.number().int().nonnegative(),
  stop: z.enum(['root', 'window_boundary', 'invalid_graph', 'not_collected']),
  runsCollected: z.number().int().nonnegative(),
  runsOnChain: z.number().int().nonnegative(),
  runsWithJobs: z.number().int().nonnegative(),
  rejected: z.array(z.object({ runId: z.number().int().positive(), sha: Sha, chainPosition: z.number().int().nonnegative().nullable(), reason: z.string() })),
});

export const CitationSchema = z.object({
  evidenceId: z.string().regex(/^ev_[a-z0-9_]{1,64}$/),
  recordId: z.string(),
  repositoryId: z.string(),
  snapshotSha: Sha,
  sourceKind: SourceKind,
  path: z.string(),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  contentDigest: z.string().regex(/^[0-9a-f]{64}$/),
  excerpt: z.string(),
  url: z.string().url().nullable(),
});

export const FindingSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('STATED'), kind: ClaimKind, origin: z.enum(['repository_record', 'maintainer_statement', 'measured_run']), text: z.string(), citations: z.array(CitationSchema).min(1) }),
  z.object({
    status: z.literal('INFERRED'),
    kind: ClaimKind,
    relation: z.enum(['documented_runtime_differs', 'documented_adapter_differs']),
    text: z.string(),
    uncertainty: z.object({ establishes: z.string(), doesNotEstablish: z.string(), weakenedBy: z.array(z.string()) }),
    citations: z.array(CitationSchema).min(2),
  }),
  z.object({
    status: z.literal('NO EVIDENCE'),
    kind: ClaimKind,
    text: z.string(),
    searched: z.object({
      repositoryId: z.string(),
      snapshotSha: Sha,
      eligibleSourceKinds: z.array(SourceKind),
      records: z.array(z.object({ recordId: z.string(), sourceKind: SourceKind, path: z.string(), result: z.enum(['not_eligible', 'no_matching_decision', 'integrity_failed', 'not_qualifying']) })),
      coverage: z.object({ partial: z.boolean(), description: z.string() }),
      history: HistoryScanSchema.optional(),
    }),
  }),
]);

export const RejectedFindingSchema = z.object({
  status: z.literal('REJECTED'),
  kind: ClaimKind.nullable(),
  errors: z.array(z.object({ code: z.string(), evidenceId: z.string().optional(), detail: z.string() })),
});

export const SuppressedSchema = z.object({
  kind: ClaimKind,
  subject: z.string().nullable(),
  evidenceIds: z.array(z.string()),
  pointers: z.array(z.object({ recordId: z.string(), path: z.string(), startLine: z.number().int(), endLine: z.number().int() })),
  errors: z.array(z.object({ code: z.string(), evidenceId: z.string().optional(), detail: z.string() })),
  why: z.string(),
});

export const RecoveryStepSchema = z.object({
  order: z.number().int().positive(),
  id: z.string(),
  title: z.string(),
  rationale: z.string(),
  basis: z.array(
    z.union([
      z.object({ type: z.literal('finding'), index: z.number().int().nonnegative() }),
      z.object({ type: z.literal('coverage'), source: z.string() }),
      z.object({ type: z.literal('last_known_good') }),
    ]),
  ),
  expectedOutcome: z.string(),
  verification: z.string(),
  availability: z.enum(['proposed', 'not_available']),
  availabilityNote: z.string(),
});

export const FindingsResponseSchema = z.object({
  collectionId: z.string(),
  analyzerVersion: z.string(),
  snapshotSha: Sha,
  coverage: z.object({ partial: z.boolean(), description: z.string() }),
  subjects: z.array(z.string()),
  notes: z.array(z.string()),
  findings: z.array(FindingSchema),
  suppressed: z.array(SuppressedSchema),
  unlistedRejectionCount: z.number().int().nonnegative(),
  skippedCandidateCount: z.number().int().nonnegative(),
  steps: z.array(RecoveryStepSchema),
  /** The gate's last-known-good result: STATED within the scanned history, NO EVIDENCE, or REJECTED. */
  lastKnownGood: z.union([FindingSchema, RejectedFindingSchema]),
});

export type Finding = z.infer<typeof FindingSchema>;
export type RejectedFinding = z.infer<typeof RejectedFindingSchema>;
export type HistoryScan = z.infer<typeof HistoryScanSchema>;
export type FindingsResponse = z.infer<typeof FindingsResponseSchema>;
export type RecoveryStepView = z.infer<typeof RecoveryStepSchema>;
export type SuppressedView = z.infer<typeof SuppressedSchema>;
