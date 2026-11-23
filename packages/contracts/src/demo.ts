// Response schemas for the controlled repair demo (SYNTHETIC fixture).
import { z } from 'zod';
import { FindingSchema, FindingsResponseSchema } from './findings.ts';

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);

export const RunViewSchema = z.object({
  runId: z.string().regex(/^run_[0-9a-f]{24}$/),
  label: z.enum(['before', 'after']),
  status: z.enum(['passed', 'check_failed', 'setup_failure', 'test_integrity_violation', 'infra_network', 'completed']),
  reason: z.string(),
  failedCheck: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string(),
  steps: z.array(z.object({
    name: z.string(),
    exitCode: z.number().int(),
    seconds: z.number(),
    command: z.string().nullable(),
    /** Retained evidence: sha256 covers exactly `bytes` stored bytes. truncated = capped at capBytes. */
    log: z.object({ sha256: Hex64, bytes: z.number().int().nonnegative(), originalBytes: z.number().int().nonnegative(), truncated: z.boolean(), capBytes: z.number().int().positive(), path: z.string() }),
    /** Display only. */
    logTail: z.string(),
  })),
  environment: z.record(z.string(), z.string()),
  imageId: z.string().nullable(),
  fixtureDigest: Hex64.nullable(),
  cacheInputDigest: Hex64.nullable(),
  inputTreeDigest: z.string().nullable(),
  patchSha256: z.string().nullable(),
  testsUnchanged: z.boolean().nullable(),
  oracle: z.unknown(),
  css: z.record(z.string(), z.string()),
});

export const IdentityComparisonSchema = z.object({
  equal: z.array(z.string()),
  differing: z.array(z.string()),
  unexpected: z.array(z.string()),
  missing: z.array(z.string()),
  notReached: z.array(z.string()),
});

export const ExecutionProfileSchema = z.object({
  image: z.string().nullable(),
  fixtureDigest: z.string().nullable(),
  cacheDigest: z.string().nullable(),
  commands: z.record(z.string(), z.string()),
});

const RetainedLogSchema = z.object({ sha256: Hex64, bytes: z.number().int().nonnegative(), originalBytes: z.number().int().nonnegative(), truncated: z.boolean(), capBytes: z.number().int().positive(), path: z.string() });

/** One run as the receipt records it (demo.ts runReceipt). */
export const RunReceiptSchema = z.object({
  runId: z.string().regex(/^run_[0-9a-f]{24}$/),
  status: z.string(),
  failedCheck: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string(),
  imageId: z.string().nullable(),
  node: z.string().nullable(),
  network: z.string().nullable(),
  fixtureDigest: z.string().nullable(),
  cacheInputDigest: z.string().nullable(),
  inputTreeDigest: z.string().nullable(),
  patchSha256: z.string().nullable(),
  testsUnchanged: z.boolean().nullable(),
  steps: z.array(z.object({ name: z.string(), command: z.string().nullable(), exitCode: z.number().int(), seconds: z.number(), log: RetainedLogSchema })),
});

/** The parts of a version 3 receipt that clients re-check. Other fields are kept as they are. */
export const ReceiptV3Schema = z
  .object({
    kind: z.literal('revenant-verification-receipt'),
    version: z.literal(3),
    synthetic: z.literal(true),
    verificationId: z.string().regex(/^ver_[0-9a-f]{24}$/),
    fixtureTreeDigest: Hex64,
    npmCacheDigest: Hex64,
    patchSha256: Hex64,
    executionProfile: ExecutionProfileSchema,
    identityComparison: IdentityComparisonSchema,
    before: RunReceiptSchema,
    after: RunReceiptSchema,
    verdict: z.object({ verdict: z.string(), explanation: z.string() }),
  })
  .passthrough();

export const VerdictSchema = z.object({
  verdict: z.enum(['restored', 'not_reproduced', 'still_failing', 'setup_failure', 'integrity_violation']),
  explanation: z.string(),
});

export const VerificationSchema = z.object({
  format: z.literal(2),
  id: z.string().regex(/^ver_[0-9a-f]{24}$/),
  synthetic: z.literal(true),
  state: z.enum(['running', 'done']),
  phase: z.enum(['provisioning', 'before', 'after', 'done']),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  error: z.string().nullable(),
  cache: z.object({ digest: Hex64, reused: z.boolean(), runId: z.string().nullable() }).nullable(),
  before: RunViewSchema.nullable(),
  after: RunViewSchema.nullable(),
  observedFailure: z.union([FindingSchema, z.object({ status: z.literal('REJECTED'), kind: z.string().nullable(), errors: z.array(z.object({ code: z.string(), detail: z.string() }).passthrough()) })]).nullable(),
  verdict: VerdictSchema.nullable(),
  receipt: z.record(z.string(), z.unknown()).nullable(),
  receiptSha256: Hex64.nullable(),
});

export const DemoInfoSchema = z.object({
  label: z.string(),
  synthetic: z.literal(true),
  fixture: z.object({
    name: z.literal('revival-sass-demo'),
    treeDigest: Hex64,
    snapshotSha: z.string().regex(/^[0-9a-f]{40}$/),
    files: z.array(z.object({ path: z.string(), kind: z.string(), recordId: z.string(), sizeBytes: z.number().int(), contentDigest: Hex64 })),
  }),
  image: z.string(),
  patch: z.object({ text: z.string(), sha256: Hex64 }),
  docker: z.object({ available: z.boolean(), detail: z.string() }),
  findings: FindingsResponseSchema.omit({ collectionId: true, snapshotSha: true, coverage: true }),
  current: VerificationSchema.nullable(),
  latest: VerificationSchema.nullable(),
});

export const DemoFileSchema = z.object({ path: z.string(), content: z.string(), contentDigest: Hex64, synthetic: z.literal(true) });
export const VerificationStartedSchema = z.object({ verificationId: z.string(), shared: z.boolean() });
export const ReceiptResponseSchema = z.object({ receipt: z.record(z.string(), z.unknown()), receiptSha256: Hex64 });

export type DemoInfo = z.infer<typeof DemoInfoSchema>;
export type Verification = z.infer<typeof VerificationSchema>;
export type RunView = z.infer<typeof RunViewSchema>;
