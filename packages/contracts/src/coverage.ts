import { z } from 'zod';

export const DATA_ORIGINS = ['live_github', 'recorded_github', 'synthetic_fixture'] as const;
export const DataOriginSchema = z.enum(DATA_ORIGINS);
export type DataOrigin = z.infer<typeof DataOriginSchema>;

export const COVERAGE_SOURCES = [
  'repository',
  'commits',
  'tags',
  'releases',
  'files',
  'issues',
  'pull_requests',
  'ci_runs',
  /** Job details of candidate CI runs (milestone 2). */
  'ci_jobs',
] as const;
export const CoverageSourceSchema = z.enum(COVERAGE_SOURCES);
export type CoverageSource = z.infer<typeof CoverageSourceSchema>;

export const COVERAGE_STATES = ['complete', 'truncated', 'partial', 'failed', 'not_collected'] as const;
export const CoverageStateSchema = z.enum(COVERAGE_STATES);
export type CoverageState = z.infer<typeof CoverageStateSchema>;

export const OMISSION_REASONS = [
  'too_large',
  'binary',
  'not_utf8',
  'symlink',
  'submodule',
  'unsafe_path',
  'file_limit',
  'request_budget_exhausted',
  'blob_sha_mismatch',
  'tree_truncated',
  'fetch_failed',
  'entrypoints_unavailable',
] as const;
export const OmissionReasonSchema = z.enum(OMISSION_REASONS);
export type OmissionReason = z.infer<typeof OmissionReasonSchema>;

export const FILE_KINDS = [
  'manifest',
  'lockfile',
  'runtime_pin',
  'ci_config',
  'documentation',
  'license',
  'config',
  'decision_record',
  'source_file',
] as const;
export const FileKindSchema = z.enum(FILE_KINDS);
export type FileKind = z.infer<typeof FileKindSchema>;

export const CollectionStatusSchema = z.enum(['running', 'completed', 'failed', 'interrupted']);
export type CollectionStatus = z.infer<typeof CollectionStatusSchema>;

export interface CoverageEntry {
  readonly source: CoverageSource;
  readonly state: CoverageState;
  readonly requested: number | null;
  readonly returned: number | null;
  readonly note: string;
  readonly errorCode: string | null;
}

/** Why bounded collections can never be repair inputs (IN-10). */
export const NOT_REPAIR_INPUT_REASON =
  'Bounded file selection for static analysis. Repair verification needs the exact full snapshot in the isolated runner.';
