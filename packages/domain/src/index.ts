export { CLAIM_KINDS, computeContentDigest, createClaimReport } from './evidence-gate.ts';
export { ANALYZER_VERSION, analyzeCollection, deriveRecoverySteps, evidenceId, readDependencies } from './analysis.ts';
export { readRunLogHeader } from './evidence-gate.ts';
export { REQUIRED_CHECKS, compareIdentity, identityProblems, observeFailure, runIdentityOf, runLogRecord, summarizeRun, summaryProblems, verdictFor } from './verification.ts';
export type { ExecutionProfile, IdentityComparison, RunIdentity, RunOutcome, RunSummary, Verdict } from './verification.ts';
export type { Analysis, AnalysisInput, PublishedFinding, RecoveryStep, Suppressed } from './analysis.ts';
export type {
  Citation,
  ClaimKind,
  ClaimResult,
  Coverage,
  EvidenceItem,
  GateError,
  GateErrorCode,
  InferredClaim,
  NoEvidenceClaim,
  RejectedClaim,
  ReportScope,
  SearchedRecord,
  SourceKind,
  SourceRecord,
  StatedClaim,
  TrustedEvidenceStore,
} from './evidence-gate.ts';
