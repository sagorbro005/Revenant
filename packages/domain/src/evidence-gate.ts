// Evidence gate: turns an untrusted claim request into a checked claim view.
// Trusted inputs (scope and store) come from server-side ingestion.
// The untrusted request may only pick a claim kind and server-issued evidence IDs.
// All displayed text and citations are built here from validated records.

import { createHash } from 'node:crypto';
import { contradicts, firstParentChain, readCiRunRecord, runRejection } from './history.ts';
import type { CiRun, FirstParentChain, HistoryCommit, RunRejection } from './history.ts';
import { PYTHON_PATH, normalizePythonName, pythonTopLevelLines, readPythonImport } from './python.ts';

export const CLAIM_KINDS = ['module_import', 'selection_rationale', 'runtime_mismatch', 'observed_failure', 'last_known_good', 'adapter_mismatch'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

/**
 * `run_log` is a log written by REVENANT's trusted runner controller for one step of a measured run.
 * `ci_run` is the importer's canonical projection of one GitHub Actions run and its jobs (see history.ts).
 * A ci_run record is an observation made at the collection's pin, so its snapshotSha is the pinned SHA.
 */
export type SourceKind = 'source_file' | 'decision_record' | 'documentation' | 'ci_config' | 'run_log' | 'ci_run' | 'manifest' | 'runtime_pin';

/** A source record stored by ingestion. `contentDigest` is the SHA-256 hex of the UTF-8 content at ingestion time. */
export interface SourceRecord {
  readonly id: string;
  readonly repositoryId: string;
  readonly snapshotSha: string;
  readonly kind: SourceKind;
  readonly path: string;
  readonly author: string | null;
  readonly content: string;
  readonly contentDigest: string;
}

/** A server-issued evidence ID pointing at a 1-indexed, inclusive line span of a record. */
export interface EvidenceItem {
  readonly id: string;
  readonly recordId: string;
  readonly startLine: number;
  readonly endLine: number;
}

export interface Coverage {
  readonly partial: boolean;
  readonly description: string;
}

/** The trusted question context: which repository, revision and subject the report is about. */
export interface ReportScope {
  readonly repositoryId: string;
  /** owner/name on GitHub, or null for a subject with no public GitHub copy (citations then carry no URL). */
  readonly repositoryFullName: string | null;
  readonly snapshotSha: string;
  readonly subjectModule: string;
  readonly coverage: Coverage;
}

/** Trusted commit-graph and run-coverage data from ingestion, for last_known_good. */
export interface TrustedHistory {
  /** Collected window commits with parent SHAs in GitHub's order. Must contain the scope snapshot. */
  readonly commits: readonly HistoryCommit[];
  readonly defaultBranch: string;
  /** false when workflow runs were not collected at all (for example a replayed capture without them). */
  readonly runsCollected: boolean;
  /** Coverage of the runs and job-detail collection, in words. */
  readonly runsCoverage: Coverage;
}

/**
 * Dependency names from the stored package.json (trusted analyzer input, milestone 2 decision 5).
 * `dependencies` lists the runtime dependencies; `declared` lists every name in any dependency field.
 */
export interface TrustedManifest {
  readonly dependencies: readonly string[];
  readonly declared: readonly string[];
}

export interface TrustedEvidenceStore {
  readonly records: readonly SourceRecord[];
  readonly evidence: readonly EvidenceItem[];
  /** Required for last_known_good. Absent means commit history and runs were not provided. */
  readonly history?: TrustedHistory;
  /** Required for adapter_mismatch. null or absent means the manifest is missing or failed its integrity check. */
  readonly manifest?: TrustedManifest | null;
}

export type GateErrorCode =
  | 'malformed_request'
  | 'unknown_field'
  | 'unknown_kind'
  | 'invalid_evidence_id'
  | 'duplicate_evidence_id'
  | 'unresolved_evidence_id'
  | 'unresolved_record'
  | 'wrong_repository'
  | 'wrong_snapshot'
  | 'digest_mismatch'
  | 'wrong_source_kind'
  | 'invalid_span'
  | 'span_mismatch'
  | 'meaning_mismatch'
  | 'incomplete_coverage'
  | 'excess_evidence'
  | 'relation_not_satisfied';

export interface GateError {
  readonly code: GateErrorCode;
  readonly evidenceId?: string;
  readonly detail: string;
}

export interface Citation {
  readonly evidenceId: string;
  readonly recordId: string;
  readonly repositoryId: string;
  readonly snapshotSha: string;
  readonly sourceKind: SourceKind;
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly contentDigest: string;
  readonly excerpt: string;
  /** GitHub permalink, or null when the record has no public GitHub copy (run logs, local fixtures). */
  readonly url: string | null;
}

export interface StatedClaim {
  readonly status: 'STATED';
  readonly kind: ClaimKind;
  readonly origin: 'repository_record' | 'maintainer_statement' | 'measured_run';
  readonly text: string;
  readonly citations: readonly Citation[];
}

export interface InferredClaim {
  readonly status: 'INFERRED';
  readonly kind: ClaimKind;
  readonly relation: 'documented_runtime_differs' | 'documented_adapter_differs';
  readonly text: string;
  readonly uncertainty: {
    readonly establishes: string;
    readonly doesNotEstablish: string;
    readonly weakenedBy: readonly string[];
  };
  readonly citations: readonly Citation[];
}

export interface SearchedRecord {
  readonly recordId: string;
  readonly sourceKind: SourceKind;
  readonly path: string;
  readonly result: 'not_eligible' | 'no_matching_decision' | 'integrity_failed' | 'not_qualifying';
}

/**
 * Why a scanned run is not the last known good. `integrity_blocked` and `runs_not_collected` mark a run that meets every
 * rule on its own but cannot be published, because another ci_run record failed its integrity check or the run
 * coverage says runs were not collected. They never blame the run itself.
 */
export type ScanReason = RunRejection | 'off_chain' | 'integrity_blocked' | 'runs_not_collected';

/** The bounded first-parent scan behind a last_known_good NO EVIDENCE result. */
export interface HistoryScan {
  readonly head: string;
  readonly lastScanned: string | null;
  readonly chainLength: number;
  readonly stop: FirstParentChain['stop'] | 'not_collected';
  readonly runsCollected: number;
  readonly runsOnChain: number;
  readonly runsWithJobs: number;
  readonly rejected: ReadonlyArray<{ readonly runId: number; readonly sha: string; readonly chainPosition: number | null; readonly reason: ScanReason }>;
}

export interface NoEvidenceClaim {
  readonly status: 'NO EVIDENCE';
  readonly kind: ClaimKind;
  readonly text: string;
  readonly searched: {
    readonly repositoryId: string;
    readonly snapshotSha: string;
    readonly eligibleSourceKinds: readonly SourceKind[];
    readonly records: readonly SearchedRecord[];
    readonly coverage: Coverage;
    readonly history?: HistoryScan;
  };
}

export interface RejectedClaim {
  readonly status: 'REJECTED';
  readonly kind: ClaimKind | null;
  readonly errors: readonly GateError[];
}

export type ClaimResult = StatedClaim | InferredClaim | NoEvidenceClaim | RejectedClaim;

const EVIDENCE_ID = /^ev_[a-z0-9_]{1,64}$/;
const FULL_SHA = /^[0-9a-f]{40}$/;
const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_EVIDENCE_IDS = 8;
const REQUEST_FIELDS = new Set(['kind', 'evidenceIds']);

export function computeContentDigest(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Public entry point. `scope` and `store` are trusted server data.
 * `request` is untrusted and must be exactly `{ kind, evidenceIds }`.
 */
export function createClaimReport(
  scope: ReportScope,
  store: TrustedEvidenceStore,
  request: unknown,
): ClaimResult {
  assertTrustedInputs(scope, store);

  const parsed = parseClaimRequest(request);
  if (!parsed.ok) return finish(rejected(parsed.kind, parsed.errors));

  const evidenceById = new Map(store.evidence.map((item) => [item.id, item]));
  const items: EvidenceItem[] = [];
  const errors: GateError[] = [];
  for (const id of parsed.evidenceIds) {
    const item = evidenceById.get(id);
    if (item === undefined) {
      errors.push(gateError('unresolved_evidence_id', 'This evidence ID was not issued by the server.', id));
    } else {
      items.push(item);
    }
  }
  if (errors.length > 0) return finish(rejected(parsed.kind, errors));

  const ctx: Context = { scope, store, records: new Map(store.records.map((r) => [r.id, r])) };
  switch (parsed.kind) {
    case 'module_import':
      return finish(claimModuleImport(ctx, items));
    case 'selection_rationale':
      return finish(claimSelectionRationale(ctx, items));
    case 'runtime_mismatch':
      return finish(inferRuntimeMismatch(ctx, items));
    case 'observed_failure':
      return finish(claimObservedFailure(ctx, items));
    case 'last_known_good':
      return finish(claimLastKnownGood(ctx, items));
    case 'adapter_mismatch':
      return finish(inferAdapterMismatch(ctx, items));
  }
}

// ---------------------------------------------------------------------------
// Request parsing (untrusted boundary)

type ParsedRequest =
  | { ok: true; kind: ClaimKind; evidenceIds: string[] }
  | { ok: false; kind: ClaimKind | null; errors: GateError[] };

function parseClaimRequest(input: unknown): ParsedRequest {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, kind: null, errors: [gateError('malformed_request', 'The request must be a plain object.')] };
  }
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, kind: null, errors: [gateError('malformed_request', 'The request must be a plain object.')] };
  }

  const errors: GateError[] = [];
  const values = new Map<string, unknown>();
  for (const key of Reflect.ownKeys(input)) {
    const name = String(key);
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== 'string' || !REQUEST_FIELDS.has(key)) {
      errors.push(gateError('unknown_field', `Field "${name}" is not accepted. Only "kind" and "evidenceIds" are allowed.`));
    } else if (descriptor === undefined || !('value' in descriptor)) {
      errors.push(gateError('malformed_request', `Field "${name}" must be a data property.`));
    } else {
      values.set(key, descriptor.value);
    }
  }

  const rawKind = values.get('kind');
  const kind = (CLAIM_KINDS as readonly unknown[]).includes(rawKind) ? (rawKind as ClaimKind) : null;
  if (kind === null) {
    errors.push(gateError('unknown_kind', `Field "kind" must be one of: ${CLAIM_KINDS.join(', ')}.`));
  }

  const rawIds = values.get('evidenceIds');
  const evidenceIds: string[] = [];
  if (!Array.isArray(rawIds)) {
    errors.push(gateError('malformed_request', 'Field "evidenceIds" must be an array of evidence IDs.'));
  } else if (rawIds.length > MAX_EVIDENCE_IDS) {
    errors.push(gateError('malformed_request', `At most ${MAX_EVIDENCE_IDS} evidence IDs are accepted.`));
  } else {
    const seen = new Set<string>();
    for (const id of rawIds) {
      if (typeof id !== 'string' || !EVIDENCE_ID.test(id)) {
        errors.push(gateError('invalid_evidence_id', 'Evidence IDs must be server-issued IDs, not locators, SHAs or text.'));
      } else if (seen.has(id)) {
        errors.push(gateError('duplicate_evidence_id', 'This evidence ID appears more than once.', id));
      } else {
        seen.add(id);
        evidenceIds.push(id);
      }
    }
  }

  if (errors.length > 0 || kind === null) return { ok: false, kind, errors };
  return { ok: true, kind, evidenceIds };
}

// ---------------------------------------------------------------------------
// Claim rules

interface Context {
  readonly scope: ReportScope;
  readonly store: TrustedEvidenceStore;
  readonly records: ReadonlyMap<string, SourceRecord>;
}

function claimModuleImport(ctx: Context, items: EvidenceItem[]): ClaimResult {
  const countError = checkCount(items, 1, 1);
  if (countError) return rejected('module_import', [countError]);

  const checked = checkEvidence(ctx, items[0]!, ['import']);
  if (!checked.ok) return rejected('module_import', [checked.error]);

  const c = checked.citation;
  return {
    status: 'STATED',
    kind: 'module_import',
    origin: 'repository_record',
    text: `Repository record: ${c.path} line ${c.startLine} imports "${checked.value}" at revision ${shortSha(c.snapshotSha)}.`,
    citations: [c],
  };
}

function claimSelectionRationale(ctx: Context, items: EvidenceItem[]): ClaimResult {
  const countError = checkCount(items, 0, 1);
  if (countError) return rejected('selection_rationale', [countError]);
  if (items.length === 0) return searchForRationale(ctx);

  const checked = checkEvidence(ctx, items[0]!, ['decision']);
  if (!checked.ok) return rejected('selection_rationale', [checked.error]);

  const c = checked.citation;
  return {
    status: 'STATED',
    kind: 'selection_rationale',
    origin: 'maintainer_statement',
    text: `Maintainer statement by ${checked.author} in ${c.path}, lines ${c.startLine}-${c.endLine} at revision ${shortSha(c.snapshotSha)}: "${c.excerpt}"`,
    citations: [c],
  };
}

function searchForRationale(ctx: Context): ClaimResult {
  const { scope, store } = ctx;
  const inScope = store.records
    .filter((r) => r.repositoryId === scope.repositoryId && r.snapshotSha === scope.snapshotSha)
    .sort((a, b) => compareStrings(a.path, b.path) || compareStrings(a.id, b.id));

  const searched: SearchedRecord[] = [];
  const matches: SourceRecord[] = [];
  let decisionRecords = 0;
  for (const record of inScope) {
    let result: SearchedRecord['result'] = 'not_eligible';
    if (record.kind === 'decision_record') {
      decisionRecords += 1;
      if (computeContentDigest(record.content) !== record.contentDigest) {
        result = 'integrity_failed';
      } else {
        const decision = readDecisionRecord(splitLines(record.content));
        if (decision && decision.subject === scope.subjectModule && decision.status === 'accepted' && record.author) {
          matches.push(record);
          continue;
        }
        result = 'no_matching_decision';
      }
    }
    searched.push({ recordId: record.id, sourceKind: record.kind, path: record.path, result });
  }

  if (matches.length > 0) {
    const matchIds = new Set(matches.map((r) => r.id));
    const ids = store.evidence.filter((e) => matchIds.has(e.recordId)).map((e) => e.id);
    return rejected('selection_rationale', [
      gateError(
        'incomplete_coverage',
        `A matching decision record exists (${matches.map((r) => r.path).join(', ')}). ` +
          `Cite its evidence ID to publish it: ${ids.length > 0 ? ids.join(', ') : 'none issued'}.`,
      ),
    ]);
  }

  const n = inScope.length;
  const failed = searched.filter((r) => r.result === 'integrity_failed');
  const coverage =
    failed.length === 0
      ? { partial: scope.coverage.partial, description: scope.coverage.description }
      : {
          partial: true,
          description:
            `${scope.coverage.description} ${failed.length} decision ${failed.length === 1 ? 'record' : 'records'} ` +
            `failed the integrity check and could not be read: ${failed.map((r) => r.path).join(', ')}.`,
        };
  return {
    status: 'NO EVIDENCE',
    kind: 'selection_rationale',
    text:
      `No documented reason for choosing "${scope.subjectModule}" was found in the ${n} ${n === 1 ? 'record' : 'records'} ` +
      `searched at revision ${shortSha(scope.snapshotSha)}. Only an accepted decision record can state that rationale, ` +
      `and ${decisionRecords} decision ${decisionRecords === 1 ? 'record was' : 'records were'} checked. ` +
      `Search coverage was ${coverage.partial ? 'partial' : 'complete'}: ${coverage.description}`,
    searched: {
      repositoryId: scope.repositoryId,
      snapshotSha: scope.snapshotSha,
      eligibleSourceKinds: ['decision_record'],
      records: searched,
      coverage,
    },
  };
}

function inferRuntimeMismatch(ctx: Context, items: EvidenceItem[]): ClaimResult {
  const countError = checkCount(items, 2, 2);
  if (countError) return rejected('runtime_mismatch', [countError]);

  const errors: GateError[] = [];
  let docs: CheckedEvidence | undefined;
  let ci: CheckedEvidence | undefined;
  for (const item of items) {
    const checked = checkEvidence(ctx, item, ['docs_runtime', 'manifest_runtime', 'pin_runtime', 'ci_runtime']);
    if (!checked.ok) errors.push(checked.error);
    else if (checked.expectation === 'ci_runtime') ci = checked;
    else docs = checked;
  }
  if (errors.length > 0) return rejected('runtime_mismatch', errors);
  if (!docs || !ci) {
    return rejected('runtime_mismatch', [
      gateError('incomplete_coverage', 'This relation needs one declared runtime (documentation, manifest or runtime pin) and one CI runtime observation.'),
    ]);
  }
  if (runtimeName(docs.value) !== runtimeName(ci.value)) {
    return rejected('runtime_mismatch', [
      gateError('relation_not_satisfied', `The cited records declare different runtimes (${docs.value} and ${ci.value}), which cannot be compared.`),
    ]);
  }
  if (docs.value === ci.value) {
    return rejected('runtime_mismatch', [
      gateError('relation_not_satisfied', `The declared and CI runtimes are both ${docs.value}.`),
    ]);
  }

  const d = docs.citation;
  const c = ci.citation;
  const source = declarationSource(docs.expectation, d.path);
  return {
    status: 'INFERRED',
    kind: 'runtime_mismatch',
    relation: 'documented_runtime_differs',
    text:
      `Inference: the ${source} declares ${docs.value} (${d.path} line ${d.startLine}) and the CI configuration ` +
      `declares ${ci.value} (${c.path} line ${c.startLine}) at revision ${shortSha(d.snapshotSha)}. ` +
      'These records declare different runtimes. They do not show that any build failed or that the difference causes a failure.',
    uncertainty: {
      establishes: `The cited ${source} declares ${docs.value} and the cited CI configuration declares ${ci.value} at this revision.`,
      doesNotEstablish: 'That any build failed, or that the declared runtime difference causes a failure.',
      weakenedBy: [
        `A measured run on ${docs.value} that behaves the same as a run on ${ci.value}.`,
        `Documentation or configuration at this revision that declares ${ci.value} as supported.`,
      ],
    },
    citations: [d, c],
  };
}

/** "Node" or "Python": the runtime a checked runtime value names. */
function runtimeName(value: string): string {
  return value.split(' ')[0]!;
}

/** How the INFERRED text names the place a runtime was declared. */
function declarationSource(expectation: Expectation, path: string): string {
  if (expectation === 'docs_runtime') return 'documentation';
  if (expectation === 'pin_runtime') return `runtime pin file ${path}`;
  return path === 'pyproject.toml' ? 'pyproject.toml requires-python' : 'package.json engines.node';
}

function claimObservedFailure(ctx: Context, items: EvidenceItem[]): ClaimResult {
  const countError = checkCount(items, 2, 2);
  if (countError) return rejected('observed_failure', [countError]);
  const errors: GateError[] = [];
  let log: CheckedEvidence | undefined;
  let frame: CheckedEvidence | undefined;
  for (const item of items) {
    const checked = checkEvidence(ctx, item, ['failure_log', 'failure_frame']);
    if (!checked.ok) errors.push(checked.error);
    else if (checked.expectation === 'failure_log') log = checked;
    else frame = checked;
  }
  if (errors.length > 0) return rejected('observed_failure', errors);
  if (!log || !frame) {
    return rejected('observed_failure', [gateError('incomplete_coverage', 'This claim needs one run-log span and one source line.')]);
  }
  const header = readRunLogHeader(splitLines(ctx.records.get(log.citation.recordId)!.content))!;
  const [errorLine, frameLine] = log.citation.excerpt.split('\n') as [string, string];
  const err = ERROR_LINE.exec(errorLine)!;
  const at = FRAME_LINE.exec(frameLine)!;
  const framePath = at[1]!;
  const frameLineNo = Number(at[2]);
  const f = frame.citation;
  if (header.exitCode === 0) {
    return rejected('observed_failure', [gateError('relation_not_satisfied', `The ${header.step} step exited 0, so the run did not fail.`, log.citation.evidenceId)]);
  }
  if (framePath !== `${header.appRoot}/${f.path}` || frameLineNo !== f.startLine) {
    return rejected('observed_failure', [
      gateError('meaning_mismatch', `The stack frame points to ${framePath} line ${frameLineNo}, not ${f.path} line ${f.startLine}.`, f.evidenceId),
    ]);
  }
  const notFunction = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*) is not a function$/.exec(err[3]!);
  if (notFunction !== null && !f.excerpt.includes(`${notFunction[1]}(`)) {
    return rejected('observed_failure', [gateError('meaning_mismatch', `The cited source line does not call ${notFunction[1]}.`, f.evidenceId)]);
  }
  return {
    status: 'STATED',
    kind: 'observed_failure',
    origin: 'measured_run',
    text:
      `Measured run ${header.runId}: the "${header.step}" step exited with code ${header.exitCode}. ` +
      `Its log reports ${errorLine.trim()}, with the first stack frame at ${f.path} line ${f.startLine}. ` +
      'This is what the run reported, not a diagnosis of its cause.',
    citations: [log.citation, f],
  };
}

// ---------------------------------------------------------------------------
// last_known_good (milestone 2, HB-4)

const RUN_REASON_TEXT: Record<ScanReason, string> = {
  run_not_success: 'the run did not complete with conclusion success',
  not_push_on_default_branch: 'the run was not a push to the default branch',
  workflow_path: 'the workflow file is not under .github/workflows/',
  jobs_not_fetched: 'its job details were not fetched',
  jobs_incomplete: 'the fetched job list is incomplete',
  no_jobs: 'the run has no jobs',
  job_not_success: 'at least one job did not complete with conclusion success',
  contradictory_run: 'another run of the same workflow for the same commit did not succeed',
  off_chain: 'its commit is not on the scanned first-parent chain',
  integrity_blocked: 'it meets every rule, but another collected ci_run record failed its integrity check, so the nearest and contradiction rules cannot be checked',
  runs_not_collected: 'it meets every rule, but the run coverage says CI runs were not collected',
};

const STOP_TEXT: Record<HistoryScan['stop'], string> = {
  root: 'it reached the root commit',
  window_boundary: 'it reached the edge of the collected commit window',
  invalid_graph: 'the collected commit graph is malformed, so nothing was scanned',
  not_collected: 'commit history was not provided',
};

interface ScannedRun {
  readonly record: SourceRecord;
  readonly run: CiRun;
  readonly position: number | null;
  readonly reason: RunRejection | 'off_chain' | null;
}

interface RunScan {
  readonly history: TrustedHistory | undefined;
  readonly chain: FirstParentChain | null;
  readonly records: readonly SourceRecord[];
  readonly runs: readonly ScannedRun[];
  /** In-scope ci_run records whose bytes fail the digest, or that do not parse as this repository's run. */
  readonly unreadable: readonly SourceRecord[];
}

/** Reads every in-scope ci_run record against the trusted history. Records of other repositories or snapshots are ignored. */
function scanRuns(ctx: Context): RunScan {
  const { scope, store } = ctx;
  const history = store.history;
  const chain = history === undefined ? null : firstParentChain(history.commits, scope.snapshotSha);
  const positions = new Map((chain?.chain ?? []).map((sha, i) => [sha, i]));
  const records = store.records
    .filter((r) => r.kind === 'ci_run' && r.repositoryId === scope.repositoryId && r.snapshotSha === scope.snapshotSha)
    .sort((a, b) => compareStrings(a.path, b.path) || compareStrings(a.id, b.id));
  const unreadable: SourceRecord[] = [];
  const read: Array<{ record: SourceRecord; run: CiRun }> = [];
  for (const record of records) {
    const run = computeContentDigest(record.content) === record.contentDigest ? readCiRunRecord(record.content) : null;
    if (run === null || record.path !== ciRunPath(run) || !runBelongsTo(run, scope.repositoryFullName)) unreadable.push(record);
    else read.push({ record, run });
  }
  const all = read.map((x) => x.run);
  const runs = read.map(({ record, run }): ScannedRun => {
    const position = positions.get(run.headSha) ?? null;
    let reason: ScannedRun['reason'] = position === null ? 'off_chain' : runRejection(run, history!.defaultBranch);
    if (reason === null && contradicts(run, all)) reason = 'contradictory_run';
    return { record, run, position, reason };
  });
  return { history, chain, records, runs, unreadable };
}

function claimLastKnownGood(ctx: Context, items: EvidenceItem[]): ClaimResult {
  const countError = checkCount(items, 0, 1);
  if (countError) return rejected('last_known_good', [countError]);
  const scan = scanRuns(ctx);
  if (items.length === 0) return searchForLastKnownGood(ctx, scan);

  const checked = checkEvidence(ctx, items[0]!, ['ci_run_record']);
  if (!checked.ok) return rejected('last_known_good', [checked.error]);
  const id = checked.citation.evidenceId;
  const { history, chain } = scan;
  // Without trusted history, or when the coverage says runs were not collected, the answer is always NO EVIDENCE (HB-4.5),
  // whatever is cited. The cited record was still checked above, so a bad citation is rejected first.
  if (history === undefined || chain === null || !history.runsCollected) return searchForLastKnownGood(ctx, scan);
  if (chain.stop === 'invalid_graph') {
    return rejected('last_known_good', [gateError('relation_not_satisfied', 'The collected commit graph is malformed (a cycle or an invalid parent), so no first-parent chain can be established.', id)]);
  }
  if (scan.unreadable.length > 0) {
    return rejected('last_known_good', [
      gateError(
        'incomplete_coverage',
        `${scan.unreadable.length} collected ci_run ${scan.unreadable.length === 1 ? 'record' : 'records'} failed the integrity check or could not be read ` +
          `(${scan.unreadable.map((r) => r.path).join(', ')}), so the nearest and contradiction rules cannot be checked.`,
        id,
      ),
    ]);
  }
  const entry = scan.runs.find((r) => r.record.id === checked.citation.recordId)!;
  if (entry.reason !== null) {
    return rejected('last_known_good', [gateError('relation_not_satisfied', `Run ${entry.run.runId} does not establish a working build (${entry.reason}): ${RUN_REASON_TEXT[entry.reason]}.`, id)]);
  }
  const position = entry.position!;
  const nearer = scan.runs.filter((r) => r.reason === null && r.position! < position);
  if (nearer.length > 0) {
    const n = nearer.sort((a, b) => a.position! - b.position!)[0]!;
    return rejected('last_known_good', [
      gateError(
        'relation_not_satisfied',
        `Commit ${shortSha(n.run.headSha)} at first-parent position ${n.position} is nearer to the head and has qualifying run ${n.run.runId}. Only the nearest qualifying run is the last known good.`,
        id,
      ),
    ]);
  }

  const run = entry.run;
  const unexamined = scan.runs.filter((r) => r.position !== null && r.position < position && r.reason === 'jobs_not_fetched').length;
  const incompleteNearer = scan.runs.filter((r) => r.position !== null && r.position < position && r.reason === 'jobs_incomplete').length;
  const cov = history.runsCoverage;
  const jobs = run.jobs.map((j) => `${JSON.stringify(j.name)} (${j.conclusion})`).join(', ');
  return {
    status: 'STATED',
    kind: 'last_known_good',
    origin: 'repository_record',
    text:
      `Last known good within the scanned history: commit ${shortSha(run.headSha)}, first-parent position ${position} from the pinned head ${shortSha(ctx.scope.snapshotSha)}. ` +
      `GitHub Actions run ${run.runId} (attempt ${run.runAttempt}) of ${run.workflowPath} (${JSON.stringify(run.workflowName)}), a push to ${run.headBranch} created ${run.createdAt}, ` +
      `completed with conclusion success, and all ${run.jobs.length} ${run.jobs.length === 1 ? 'job' : 'jobs'} of that attempt completed with success: ${jobs}. ` +
      (run.runAttempt > 1 ? 'Earlier attempts of this run were not fetched. ' : '') +
      (unexamined > 0 ? `${unexamined} nearer ${unexamined === 1 ? 'run' : 'runs'} passed at the run level but job details were not examined. ` : '') +
      (incompleteNearer > 0 ? `${incompleteNearer} nearer ${incompleteNearer === 1 ? 'run has' : 'runs have'} an incomplete job list, so ${incompleteNearer === 1 ? 'it' : 'they'} could not be checked. ` : '') +
      `No nearer commit on the scanned chain has a qualifying collected run. This is what GitHub recorded for that run; it does not show that the commit builds today. ` +
      `Run coverage was ${cov.partial ? 'partial' : 'complete'}: ${cov.description}`,
    citations: [checked.citation],
  };
}

function searchForLastKnownGood(ctx: Context, scan: RunScan): ClaimResult {
  const { scope, store } = ctx;
  const { history, chain } = scan;
  const publishable = history !== undefined && history.runsCollected && chain !== null && chain.stop !== 'invalid_graph' && scan.unreadable.length === 0;
  const qualifying = publishable ? scan.runs.filter((r) => r.reason === null) : [];
  // A run that meets every rule but cannot be published is labelled with the actual blocker, never with a rule it meets.
  const blocked: ScanReason = history === undefined || !history.runsCollected ? 'runs_not_collected' : 'integrity_blocked';
  if (qualifying.length > 0) {
    const ids = new Set(qualifying.map((r) => r.record.id));
    const evidence = store.evidence.filter((e) => ids.has(e.recordId)).map((e) => e.id);
    return rejected('last_known_good', [
      gateError(
        'incomplete_coverage',
        `A qualifying run exists (${qualifying.map((r) => r.run.runId).join(', ')}). Cite its evidence ID to publish it: ${evidence.length > 0 ? evidence.join(', ') : 'none issued'}.`,
      ),
    ]);
  }

  const unreadable = new Set(scan.unreadable.map((r) => r.id));
  const stop: HistoryScan['stop'] = chain === null ? 'not_collected' : chain.stop;
  const scanned = chain?.chain ?? [];
  const rejectedRuns = scan.runs
    .map((r) => ({ runId: r.run.runId, sha: r.run.headSha, chainPosition: r.position, reason: r.reason ?? blocked }))
    .sort((a, b) => (a.chainPosition ?? Infinity) - (b.chainPosition ?? Infinity) || a.runId - b.runId);
  const historyScan: HistoryScan = {
    head: scope.snapshotSha,
    lastScanned: scanned.length > 0 ? scanned[scanned.length - 1]! : null,
    chainLength: scanned.length,
    stop,
    runsCollected: scan.records.length,
    runsOnChain: scan.runs.filter((r) => r.position !== null).length,
    // Examined = a job list was fetched, complete or not.
    runsWithJobs: scan.runs.filter((r) => r.run.jobsState === 'fetched' || r.run.jobsState === 'truncated').length,
    rejected: rejectedRuns,
  };
  const runsCollected = history?.runsCollected ?? false;
  const base = history?.runsCoverage ?? { partial: true, description: 'Commit history and CI runs were not provided.' };
  const coverage: Coverage = {
    partial: base.partial || !runsCollected || unreadable.size > 0 || stop === 'invalid_graph',
    description:
      base.description +
      (unreadable.size > 0
        ? ` ${unreadable.size} ci_run ${unreadable.size === 1 ? 'record' : 'records'} failed the integrity check or could not be read: ${scan.unreadable.map((r) => r.path).join(', ')}.`
        : ''),
  };
  const range =
    scanned.length > 0
      ? `The first-parent chain from ${shortSha(scope.snapshotSha)} was scanned for ${scanned.length} ${scanned.length === 1 ? 'commit' : 'commits'} to ${shortSha(scanned[scanned.length - 1]!)}, and the scan stopped because ${STOP_TEXT[stop]}.`
      : `No first-parent chain was scanned, because ${STOP_TEXT[stop]}.`;
  const runsText = !runsCollected
    ? 'CI runs were not collected, so no run could establish a working build.'
    : `${historyScan.runsCollected} ${historyScan.runsCollected === 1 ? 'run was' : 'runs were'} collected, ${historyScan.runsOnChain} matched chain commits and ` +
      `${historyScan.runsWithJobs} had job details examined. None met every rule: a completed, successful push run on the default branch whose jobs all completed with success, with no contradictory run.`;
  return {
    status: 'NO EVIDENCE',
    kind: 'last_known_good',
    text: `No last known good revision was established within the scanned history. ${range} ${runsText} Coverage was ${coverage.partial ? 'partial' : 'complete'}: ${coverage.description}`,
    searched: {
      repositoryId: scope.repositoryId,
      snapshotSha: scope.snapshotSha,
      eligibleSourceKinds: ['ci_run'],
      records: scan.records.map((r) => ({ recordId: r.id, sourceKind: r.kind, path: r.path, result: unreadable.has(r.id) ? 'integrity_failed' : 'not_qualifying' })),
      coverage,
      history: historyScan,
    },
  };
}

function ciRunPath(run: CiRun): string {
  return `actions/runs/${run.runId}/attempts/${run.runAttempt}`;
}

/** The run and every job URL must be on this repository's GitHub Actions pages. */
function runBelongsTo(run: CiRun, fullName: string | null): boolean {
  if (fullName === null) return false;
  const prefix = `https://github.com/${fullName}/actions/runs/`.toLowerCase();
  if (run.htmlUrl.toLowerCase() !== `${prefix}${run.runId}`) return false;
  return run.jobs.every((j) => j.url.toLowerCase().startsWith(`${prefix}${run.runId}/job/`));
}

// ---------------------------------------------------------------------------
// adapter_mismatch (milestone 2, HB-5)

/** Fixed adapter families (decision 6). Adding one is a domain change with tests. */
export const ADAPTER_FAMILIES = [
  { id: 'sass_compiler', label: 'Sass compiler', members: ['node-sass', 'sass', 'sass-embedded'] },
  { id: 'sql_driver', label: 'SQL or SQLite driver', members: ['pg', 'mysql', 'mysql2', 'sqlite3', 'better-sqlite3'] },
] as const;
type AdapterFamily = (typeof ADAPTER_FAMILIES)[number];

export function adapterFamilyOf(name: string): AdapterFamily | null {
  return ADAPTER_FAMILIES.find((f) => (f.members as readonly string[]).includes(name)) ?? null;
}

const TEST_PATH = /(?:^|\/)(?:test|tests|__tests__|spec|specs)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/i;
const ADAPTER_VERB = /\b(?:uses|requires|is built with|compiles with|depends on)\s+(?:the\s+)?[`'"]?([A-Za-z0-9@][A-Za-z0-9@/._-]*)/i;
// Negations, alternatives, conditions and qualifiers. A line with any of them is not an affirmative statement of the adapter.
const ADAPTER_NEGATION =
  /\b(?:not|no|no longer|never|instead|without|formerly|previously|used to|deprecated|replaced?|migrat\w*|switch\w*|unless|optional(?:ly)?|or|if|when|whenever|once|until|while|where|either|except|may|might|can|could|should|would|older|legacy|earlier|previous|prior|some|sometimes|only)\b|n't\b/i;
const PACKAGE_TOKEN = /[A-Za-z0-9@][A-Za-z0-9@/._-]*/g;

/** Every known adapter named in the line by its exact package name, in order. */
export function adapterNamesIn(line: string): string[] {
  return (line.match(PACKAGE_TOKEN) ?? []).map((t) => t.replace(/[._-]+$/, '')).filter((t) => adapterFamilyOf(t) !== null);
}

/**
 * The adapter a documentation line affirmatively says the project uses, or null. The line must name exactly one
 * known adapter, by package name, directly after an affirmative verb, with no negation, alternative or condition.
 */
export function readDocumentedAdapter(line: string): string | null {
  if (ADAPTER_NEGATION.test(line)) return null;
  const names = new Set(adapterNamesIn(line));
  if (names.size !== 1) return null;
  const m = ADAPTER_VERB.exec(line);
  const named = m?.[1]?.replace(/[._-]+$/, '');
  return named !== undefined && names.has(named) ? named : null;
}

/** Whether an import line is executable top-level code and require (if used) is Node's loader. Returns a reason when not. */
function importContextProblem(path: string, lines: readonly string[], topLevel: readonly boolean[], index: number): string | null {
  if (!topLevel[index]) {
    return 'The gate cannot establish that the cited line is executable top-level code (it may be in a comment, string, template or nested block, or follow syntax this reader does not handle).';
  }
  if (!IMPORT_LINE.test(lines[index]!)) return requireIdentityProblem(path, lines);
  return null;
}

// Any load of a module by a literal specifier: require, require.resolve, import, import(), from, with ' " or `.
const LOOSE_IMPORT = /(?:require(?:\s*\.\s*resolve)?\s*\(\s*|from\s+|import\s*\(?\s*)(['"`])([^'"`$]+)\1/g;

/** The package a specifier loads: "node-sass/package.json" -> "node-sass", "@scope/pkg/x" -> "@scope/pkg". */
function packageRoot(specifier: string): string {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

function inferAdapterMismatch(ctx: Context, items: EvidenceItem[]): ClaimResult {
  const countError = checkCount(items, 2, 2);
  if (countError) return rejected('adapter_mismatch', [countError]);
  const errors: GateError[] = [];
  let doc: CheckedEvidence | undefined;
  let imp: CheckedEvidence | undefined;
  for (const item of items) {
    const checked = checkEvidence(ctx, item, ['adapter_doc', 'adapter_import']);
    if (!checked.ok) errors.push(checked.error);
    else if (checked.expectation === 'adapter_doc') doc = checked;
    else imp = checked;
  }
  if (errors.length > 0) return rejected('adapter_mismatch', errors);
  if (!doc || !imp) return rejected('adapter_mismatch', [gateError('incomplete_coverage', 'This relation needs one documentation line and one import line.')]);
  const a = doc.value;
  const b = imp.value;
  const family = adapterFamilyOf(a)!;
  if (adapterFamilyOf(b) !== family) {
    return rejected('adapter_mismatch', [gateError('relation_not_satisfied', `"${a}" and "${b}" are not members of the same adapter family.`)]);
  }
  if (a === b) return rejected('adapter_mismatch', [gateError('relation_not_satisfied', `The documentation and the code both name "${a}".`)]);

  const manifest = ctx.store.manifest;
  if (manifest === undefined || manifest === null) {
    return rejected('adapter_mismatch', [gateError('incomplete_coverage', 'No package.json that passed its integrity check was provided, so the declared dependencies are unknown.')]);
  }
  if (!manifest.dependencies.includes(b)) return rejected('adapter_mismatch', [gateError('relation_not_satisfied', `package.json does not declare "${b}" in dependencies.`)]);
  if (manifest.declared.includes(a)) return rejected('adapter_mismatch', [gateError('relation_not_satisfied', `package.json also declares "${a}", so both members are declared.`)]);

  const { scope } = ctx;
  const inScope = ctx.store.records
    .filter((r) => r.repositoryId === scope.repositoryId && r.snapshotSha === scope.snapshotSha && (r.kind === 'source_file' || r.kind === 'documentation'))
    .sort((x, y) => compareStrings(x.path, y.path) || compareStrings(x.id, y.id));
  for (const record of inScope) {
    if (computeContentDigest(record.content) !== record.contentDigest) {
      return rejected('adapter_mismatch', [gateError('incomplete_coverage', `${record.path} failed the integrity check, so the gate cannot rule out another adapter there.`)]);
    }
    const lines = splitLines(record.content);
    if (record.kind === 'documentation') {
      const prose = documentationProseLines(record.path, lines);
      if (prose === null) continue;
      for (const [i, line] of lines.entries()) {
        if (!prose[i]) continue;
        // Any mention counts, affirmative or not ("We migrated to sass", "Both node-sass and sass are supported").
        const other = adapterNamesIn(line).find((n) => n !== a && adapterFamilyOf(n) === family);
        if (other !== undefined) {
          return rejected('adapter_mismatch', [
            gateError('meaning_mismatch', `The documentation is ambiguous: ${record.path} line ${i + 1} mentions "${other}", and the cited line names "${a}".`),
          ]);
        }
      }
      continue;
    }
    const topLevel = topLevelCodeLines(lines);
    for (const [i, line] of lines.entries()) {
      for (const m of line.matchAll(LOOSE_IMPORT)) {
        const specifier = m[2]!;
        const module = packageRoot(specifier);
        if (adapterFamilyOf(module) !== family) continue;
        if (module === a) {
          return rejected('adapter_mismatch', [gateError('relation_not_satisfied', `${record.path} line ${i + 1} also loads "${specifier}", so both members are imported.`)]);
        }
        if (specifier !== module || readImportedModule(line) !== module || importContextProblem(record.path, lines, topLevel, i) !== null) {
          return rejected('adapter_mismatch', [
            gateError(
              'relation_not_satisfied',
              `${record.path} line ${i + 1} loads "${module}" in a context the gate cannot establish (conditional, inside try, nested, or not a plain top-level import).`,
            ),
          ]);
        }
      }
    }
  }

  const d = doc.citation;
  const c = imp.citation;
  return {
    status: 'INFERRED',
    kind: 'adapter_mismatch',
    relation: 'documented_adapter_differs',
    text:
      `Inference: the documentation names ${a} (${d.path} line ${d.startLine}) while the code imports ${b} (${c.path} line ${c.startLine}) ` +
      `at revision ${shortSha(d.snapshotSha)}, and package.json declares ${b} but not ${a}. Both are ${family.label} packages. ` +
      'These records name different adapters. They do not show which one runs, or that the difference causes a failure.',
    uncertainty: {
      establishes: `The cited documentation line names ${a}, the cited top-level import loads ${b}, and the stored package.json declares ${b} and not ${a}.`,
      doesNotEstablish: 'Which adapter actually runs, or that the difference causes any failure.',
      weakenedBy: [
        `Files that were not collected may load ${a}. Coverage: ${scope.coverage.description}`,
        `Other entrypoints or build scripts may load ${a} dynamically.`,
        `Documentation outside the collected files may name ${b}.`,
      ],
    },
    citations: [d, c],
  };
}

// ---------------------------------------------------------------------------
// Evidence validation

type Expectation = 'import' | 'decision' | 'docs_runtime' | 'manifest_runtime' | 'pin_runtime' | 'ci_runtime' | 'failure_log' | 'failure_frame' | 'ci_run_record' | 'adapter_doc' | 'adapter_import';

const SOURCE_KIND_FOR: Record<Expectation, SourceKind> = {
  import: 'source_file',
  decision: 'decision_record',
  docs_runtime: 'documentation',
  manifest_runtime: 'manifest',
  pin_runtime: 'runtime_pin',
  ci_runtime: 'ci_config',
  failure_log: 'run_log',
  failure_frame: 'source_file',
  ci_run_record: 'ci_run',
  adapter_doc: 'documentation',
  adapter_import: 'source_file',
};

interface CheckedEvidence {
  readonly ok: true;
  readonly expectation: Expectation;
  readonly value: string;
  readonly author: string | null;
  readonly citation: Citation;
}

type CheckResult = CheckedEvidence | { readonly ok: false; readonly error: GateError };

function checkEvidence(ctx: Context, item: EvidenceItem, allowed: readonly Expectation[]): CheckResult {
  const fail = (code: GateErrorCode, detail: string): CheckResult => ({ ok: false, error: gateError(code, detail, item.id) });
  const { scope } = ctx;
  const record = ctx.records.get(item.recordId);
  if (record === undefined) return fail('unresolved_record', 'The evidence points to a record that is not in the store.');
  if (record.repositoryId !== scope.repositoryId) {
    return fail('wrong_repository', `The record belongs to repository ${record.repositoryId}, not ${scope.repositoryId}.`);
  }
  if (record.snapshotSha !== scope.snapshotSha) {
    return fail('wrong_snapshot', `The record is from revision ${record.snapshotSha}, not ${scope.snapshotSha}.`);
  }
  if (computeContentDigest(record.content) !== record.contentDigest) {
    return fail('digest_mismatch', 'The record bytes do not match the digest recorded at ingestion.');
  }
  const expectation = allowed.find((e) => SOURCE_KIND_FOR[e] === record.kind);
  if (expectation === undefined) {
    const wanted = allowed.map((e) => SOURCE_KIND_FOR[e]).join(' or ');
    return fail('wrong_source_kind', `This claim needs a ${wanted} record; ${record.path} is a ${record.kind} record.`);
  }

  const lines = splitLines(record.content);
  const { startLine: s, endLine: e } = item;
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < s || e > lines.length) {
    return fail('invalid_span', `Lines ${s}-${e} are not a valid span of ${record.path} (lines 1-${lines.length}).`);
  }
  const span = lines.slice(s - 1, e);

  let value: string;
  let url: string | null =
    scope.repositoryFullName === null || record.kind === 'run_log' || record.kind === 'ci_run' ? null : blobUrl(scope.repositoryFullName, record.snapshotSha, record.path, s, e);
  switch (expectation) {
    case 'import': {
      if (PYTHON_PATH.test(record.path)) {
        const imported = s === e ? readPythonImport(span[0]!) : null;
        if (imported === null || normalizePythonName(imported.top) !== normalizePythonName(scope.subjectModule)) {
          return fail('meaning_mismatch', `The cited span is not a single column-0 Python import of "${scope.subjectModule}".`);
        }
        if (!pythonTopLevelLines(lines)[s - 1]) {
          return fail(
            'meaning_mismatch',
            'The gate cannot establish that the cited Python line is a top-level statement (it may be inside a string, docstring, bracket or line continuation, or follow syntax this reader does not handle).',
          );
        }
        value = imported.module;
        break;
      }
      if (s !== e || readImportedModule(span[0]!) !== scope.subjectModule) {
        return fail('meaning_mismatch', `The cited span is not an import of "${scope.subjectModule}".`);
      }
      const problem = importContextProblem(record.path, lines, topLevelCodeLines(lines), s - 1);
      if (problem !== null) return fail('meaning_mismatch', problem);
      value = scope.subjectModule;
      break;
    }
    case 'adapter_import': {
      const module = s === e ? readImportedModule(span[0]!) : null;
      if (module === null || adapterFamilyOf(module) === null) {
        return fail('meaning_mismatch', 'The cited span is not a single import of a known adapter (Sass compiler or SQL driver).');
      }
      if (TEST_PATH.test(record.path)) return fail('meaning_mismatch', `${record.path} is a test file. A test import does not show what the project loads.`);
      const problem = importContextProblem(record.path, lines, topLevelCodeLines(lines), s - 1);
      if (problem !== null) return fail('meaning_mismatch', problem);
      value = module;
      break;
    }
    case 'adapter_doc': {
      const member = s === e ? readDocumentedAdapter(span[0]!) : null;
      if (member === null) {
        return fail(
          'meaning_mismatch',
          'The cited span is not one affirmative documentation line (uses, requires, is built with, compiles with or depends on) naming exactly one known adapter by its package name.',
        );
      }
      const prose = documentationProseLines(record.path, lines);
      if (prose === null) return fail('meaning_mismatch', `${record.path} is not Markdown, the only documentation format the gate reads.`);
      if (!prose[s - 1]) return fail('meaning_mismatch', 'The cited line is not ordinary documentation prose (it is in a comment, code block, front matter or raw HTML block).');
      value = member;
      break;
    }
    case 'ci_run_record': {
      const run = readCiRunRecord(record.content);
      if (run === null) return fail('meaning_mismatch', 'The record is not a ci_run record in the format the REVENANT importer writes.');
      if (s !== 1 || e !== lines.length) return fail('span_mismatch', `A ci_run citation covers the whole record (lines 1-${lines.length}), not ${s}-${e}.`);
      if (record.path !== ciRunPath(run)) return fail('meaning_mismatch', `The record path ${record.path} does not match run ${run.runId} attempt ${run.runAttempt}.`);
      if (!runBelongsTo(run, scope.repositoryFullName)) {
        return fail('wrong_repository', `The run's GitHub URLs do not belong to ${scope.repositoryFullName ?? 'a public GitHub repository'}.`);
      }
      value = String(run.runId);
      url = run.htmlUrl;
      break;
    }
    case 'decision': {
      const decision = readDecisionRecord(lines);
      if (decision === null) return fail('meaning_mismatch', 'The record is not a structured decision record.');
      if (decision.subject !== scope.subjectModule) {
        return fail('meaning_mismatch', `The decision record is about "${decision.subject}", not "${scope.subjectModule}".`);
      }
      if (decision.status !== 'accepted') return fail('meaning_mismatch', `The decision status is "${decision.status}", not accepted.`);
      if (!record.author) return fail('meaning_mismatch', 'The decision record has no recorded author to attribute.');
      if (s !== decision.startLine || e !== decision.endLine) {
        return fail('span_mismatch', `The rationale section is lines ${decision.startLine}-${decision.endLine}, not ${s}-${e}.`);
      }
      value = decision.subject;
      break;
    }
    case 'failure_log': {
      const header = readRunLogHeader(lines);
      if (header === null) return fail('meaning_mismatch', 'The record is not a run log written by the REVENANT runner.');
      if (s <= header.lineCount) return fail('span_mismatch', 'The cited span is in the run log header, not the log output.');
      if (e !== s + 1 || !ERROR_LINE.test(span[0]!) || !FRAME_LINE.test(span[1]!)) {
        return fail('meaning_mismatch', 'The cited span must be an error line followed by its first stack frame.');
      }
      value = header.runId;
      break;
    }
    case 'failure_frame': {
      if (s !== e) return fail('span_mismatch', 'A stack frame points at one source line.');
      value = record.path;
      break;
    }
    case 'manifest_runtime':
    case 'pin_runtime': {
      if (s !== e) return fail('span_mismatch', 'A runtime declaration is one line.');
      const read = expectation === 'pin_runtime' ? readRuntimePin(record.path, lines, s - 1) : readManifestRuntime(record.path, lines, s - 1);
      if ('problem' in read) return fail('meaning_mismatch', read.problem);
      value = read.value;
      break;
    }
    case 'docs_runtime':
    case 'ci_runtime': {
      const version = s === e ? (expectation === 'docs_runtime' ? readDocumentedRuntime(span[0]!) : readCiRuntime(span[0]!)) : null;
      if (version === null) return fail('meaning_mismatch', 'The cited span does not declare a single Node.js or Python runtime.');
      if (expectation === 'docs_runtime') {
        const prose = documentationProseLines(record.path, lines);
        if (prose === null) return fail('meaning_mismatch', `${record.path} is not Markdown, the only documentation format the gate reads.`);
        if (!prose[s - 1]) {
          return fail('meaning_mismatch', 'The cited line is not ordinary documentation prose (it is in a comment, code block, front matter or raw HTML block).');
        }
      } else {
        const problem = version.startsWith('Python ')
          ? setupActionVersionProblem(record.path, lines, s - 1, 'python-version', SETUP_PYTHON, 'actions/setup-python')
          : setupNodeVersionProblem(record.path, lines, s - 1);
        if (problem !== null) return fail('meaning_mismatch', problem);
      }
      value = version;
      break;
    }
  }

  return {
    ok: true,
    expectation,
    value,
    author: record.author,
    citation: {
      evidenceId: item.id,
      recordId: record.id,
      repositoryId: record.repositoryId,
      snapshotSha: record.snapshotSha,
      sourceKind: record.kind,
      path: record.path,
      startLine: s,
      endLine: e,
      contentDigest: record.contentDigest,
      excerpt: span.join('\n'),
      url,
    },
  };
}

// ---------------------------------------------------------------------------
// Deterministic readers

const IMPORT_LINE = /^\s*import\s+(?:[\w$*{}\s,]+?\s+from\s+)?['"]([^'"]+)['"]\s*;?\s*$/;
// A declaration statement whose first declarator is a require. It may end the statement (";" or nothing) or
// continue a declaration list (","), as in `var sass = require('node-sass'),`. Continuation lines that do not
// start with const/let/var are not matched.
const REQUIRE_LINE = /^\s*(?:const|let|var)\s+[\w${}\s,:]+?\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)\s*[;,]?\s*$/;
// The whole line must be one affirmative requirement, e.g. "Requires Node.js 20." or "- Supports Node 22".
// Negations, ranges ("20+", "or newer") and other surrounding prose do not match.
const DOCUMENTED_RUNTIME = /^\s*(?:[-*]\s+)?(?:requires|supports)\s+Node(?:\.js)?\s+v?(\d+)(?:\.\d+)*\.?\s*$/i;
// "Requires Python 3.11." or "- Supports Python 3.12.1". Ranges ("3.9+", "or newer") do not match.
const DOCUMENTED_PYTHON = /^\s*(?:[-*]\s+)?(?:requires|supports)\s+Python\s+v?([23])\.(\d{1,2})(?:\.\d+)?\.?\s*$/i;
// python-version: '3.11', "3.11.4", 3.11 or 3.11.4. Unquoted 3.10 is refused in readCiRuntime: YAML reads it as the float 3.1.
const CI_PYTHON = /^\s*python-version:\s*(?:'([23])\.(\d{1,2})(?:\.\d+)?'|"([23])\.(\d{1,2})(?:\.\d+)?"|([23])\.(\d{1,2})(\.\d+)?)\s*(?:#.*)?$/;
const CI_RUNTIME = /^\s*node-version:\s*['"]?v?(\d+)(?:\.(?:\d+|x))*['"]?\s*(?:#.*)?$/;

function readImportedModule(line: string): string | null {
  return IMPORT_LINE.exec(line)?.[1] ?? REQUIRE_LINE.exec(line)?.[1] ?? null;
}

function readDocumentedRuntime(line: string): string | null {
  const node = DOCUMENTED_RUNTIME.exec(line)?.[1];
  if (node !== undefined) return `Node ${node}`;
  const py = DOCUMENTED_PYTHON.exec(line);
  return py === null ? null : `Python ${py[1]}.${py[2]}`;
}

/**
 * For each line, whether it provably starts and ends in executable top-level JavaScript:
 * not inside a block comment, template literal, string or bracket nesting.
 * This is a deliberately narrow scanner. It gives up (all later lines are false) on anything it
 * cannot classify: a `/` that is not a comment (regex or division), `${` in a template,
 * an unterminated or line-continued string, or unbalanced closers.
 */
function topLevelCodeLines(lines: readonly string[]): boolean[] {
  const result: boolean[] = [];
  let mode: 'code' | 'block' | 'template' | 'unknown' = 'code';
  let depth = 0;
  for (const [index, line] of lines.entries()) {
    const startsInCode = mode === 'code' && depth === 0;
    let i = index === 0 && line.startsWith('#!') ? line.length : 0;
    while (i < line.length && mode !== 'unknown') {
      const ch = line[i]!;
      const next = line[i + 1];
      if (mode === 'block') {
        if (ch === '*' && next === '/') {
          mode = 'code';
          i += 2;
        } else {
          i += 1;
        }
      } else if (mode === 'template') {
        if (ch === '\\') i += 2;
        else if (ch === '`') {
          mode = 'code';
          i += 1;
        } else if (ch === '$' && next === '{') mode = 'unknown';
        else i += 1;
      } else if (ch === '/' && next === '/') {
        break;
      } else if (ch === '/' && next === '*') {
        mode = 'block';
        i += 2;
      } else if (ch === '/') {
        mode = 'unknown';
      } else if (ch === '`') {
        mode = 'template';
        i += 1;
      } else if (ch === "'" || ch === '"') {
        const end = endOfString(line, i);
        if (end < 0) mode = 'unknown';
        else i = end + 1;
      } else {
        if (ch === '{' || ch === '(' || ch === '[') depth += 1;
        else if (ch === '}' || ch === ')' || ch === ']') {
          depth -= 1;
          if (depth < 0) mode = 'unknown';
        }
        i += 1;
      }
    }
    result.push(startsInCode && mode === 'code' && depth === 0);
  }
  return result;
}

function endOfString(line: string, start: number): number {
  const quote = line[start];
  for (let j = start + 1; j < line.length; j++) {
    if (line[j] === '\\') j += 1;
    else if (line[j] === quote) return j;
  }
  return -1;
}

/** First line of a thrown error as Node prints it, e.g. "TypeError: util.isString is not a function". */
const ERROR_LINE = /^([A-Z][A-Za-z]*Error)( \[[A-Z0-9_]+\])?: (.{1,300})$/;
/** A V8 stack frame with an absolute POSIX path: "    at fn (/abs/path.js:9:13)" or "    at /abs/path.js:9:13". */
const FRAME_LINE = /^\s+at (?:[^()]+ \()?(\/[^():]+):(\d+):(\d+)\)?$/;

export interface RunLogHeader {
  readonly runId: string;
  readonly step: string;
  readonly exitCode: number;
  readonly appRoot: string;
  readonly lineCount: number;
}

/**
 * Reads the header the runner controller writes at the top of a run log:
 * "# revenant-run: run_<hex>", "# step: <name>", "# exit: <code>", "# app-root: </abs/dir>". All four are required.
 */
export function readRunLogHeader(lines: readonly string[]): RunLogHeader | null {
  const fields = new Map<string, string>();
  let n = 0;
  while (n < lines.length && /^# [a-z-]+: /.test(lines[n]!)) {
    const m = /^# ([a-z-]+): (.*)$/.exec(lines[n]!)!;
    if (fields.has(m[1]!)) return null;
    fields.set(m[1]!, m[2]!);
    n += 1;
  }
  const runId = fields.get('revenant-run');
  const step = fields.get('step');
  const exit = fields.get('exit');
  const appRoot = fields.get('app-root');
  if (runId === undefined || !/^run_[0-9a-f]{24}$/.test(runId)) return null;
  if (step === undefined || !/^[a-z][a-z-]{0,30}$/.test(step)) return null;
  if (exit === undefined || !/^\d{1,3}$/.test(exit)) return null;
  if (appRoot === undefined || !/^\/[A-Za-z0-9._/-]+$/.test(appRoot) || appRoot.endsWith('/') || appRoot.includes('..')) return null;
  return { runId, step, exitCode: Number(exit), appRoot, lineCount: n };
}

function readCiRuntime(line: string): string | null {
  const node = CI_RUNTIME.exec(line)?.[1];
  if (node !== undefined) return `Node ${node}`;
  const py = CI_PYTHON.exec(line);
  if (py === null) return null;
  if (py[5] !== undefined) {
    // Unquoted: YAML reads 3.10 as the float 3.1, so a minor ending in 0 without a patch is ambiguous.
    if (py[7] === undefined && py[6]!.endsWith('0')) return null;
    return `Python ${py[5]}.${py[6]}`;
  }
  return `Python ${py[1] ?? py[3]}.${py[2] ?? py[4]}`;
}

type RuntimeRead = { readonly value: string } | { readonly problem: string };

/** One Node major from a pinned version: 20, v20, 20.x, 20.11.1, ^20, ~20.1. Ranges, aliases and 0.x are refused. */
const NODE_SINGLE_MAJOR = /^(?:v|\^|~)?([1-9]\d*)(?:\.(?:\d+|x|X|\*)){0,2}$/;

/**
 * .nvmrc or .node-version that holds exactly one non-blank line with one pinned Node major, cited at that line.
 * Aliases (lts/*, node, stable), ranges and other runtime pin files are refused.
 */
export function readRuntimePin(path: string, lines: readonly string[], index: number): RuntimeRead {
  if (path !== '.nvmrc' && path !== '.node-version') return { problem: `${path} is not a runtime pin file the gate reads (.nvmrc or .node-version).` };
  const used = lines.map((l, i) => ({ l: l.trim(), i })).filter((x) => x.l !== '');
  if (used.length !== 1) return { problem: `${path} must contain exactly one non-blank line; it has ${used.length}.` };
  if (used[0]!.i !== index) return { problem: `The pinned version is on line ${used[0]!.i + 1}, not the cited line.` };
  const m = /^v?([1-9]\d*)(?:\.\d+){0,2}$/.exec(used[0]!.l);
  if (m === null) return { problem: `${path} does not pin a single Node.js version (aliases such as lts/* and ranges are not read).` };
  return { value: `Node ${m[1]}` };
}

/** engines.node in the root package.json, or requires-python in the root pyproject.toml, at the cited line. */
export function readManifestRuntime(path: string, lines: readonly string[], index: number): RuntimeRead {
  if (path === 'package.json') return readEnginesNode(lines, index);
  if (path === 'pyproject.toml') return readRequiresPython(lines, index);
  return { problem: `${path} is not a manifest whose runtime the gate reads (root package.json or pyproject.toml).` };
}

const JSON_PAIR = /^\s*"([^"\\]*)"\s*:\s*"([^"\\]*)"\s*,?\s*$/;

function readEnginesNode(lines: readonly string[], index: number): RuntimeRead {
  let json: unknown;
  try {
    json = JSON.parse(lines.join('\n'));
  } catch {
    return { problem: 'package.json is not valid JSON.' };
  }
  const engines = typeof json === 'object' && json !== null && !Array.isArray(json) ? (json as Record<string, unknown>)['engines'] : undefined;
  const node = typeof engines === 'object' && engines !== null && !Array.isArray(engines) ? (engines as Record<string, unknown>)['node'] : undefined;
  if (typeof node !== 'string') return { problem: 'package.json has no top-level engines.node string.' };
  const opens = lines.map((l, i) => ({ l, i })).filter((x) => /"engines"\s*:/.test(x.l));
  if (opens.length !== 1) return { problem: `package.json names "engines" on ${opens.length} lines; the gate needs exactly one.` };
  const open = opens[0]!;
  let cited: string | null = null;
  const inline = /^\s*"engines"\s*:\s*\{\s*"node"\s*:\s*"([^"\\]*)"\s*\}\s*,?\s*$/.exec(open.l);
  if (inline !== null) {
    if (open.i === index) cited = inline[1]!;
  } else if (/^\s*"engines"\s*:\s*\{\s*$/.test(open.l)) {
    const nodeLines: number[] = [];
    let close = -1;
    for (let j = open.i + 1; j < lines.length; j++) {
      if (/^\s*\}\s*,?\s*$/.test(lines[j]!)) {
        close = j;
        break;
      }
      const pair = JSON_PAIR.exec(lines[j]!);
      if (pair === null) return { problem: `package.json line ${j + 1} inside engines is not a simple "name": "value" pair.` };
      if (pair[1] === 'node') nodeLines.push(j);
    }
    if (close === -1) return { problem: 'The engines object in package.json is not closed on its own line.' };
    if (nodeLines.length !== 1) return { problem: `engines declares "node" ${nodeLines.length} times.` };
    if (nodeLines[0] === index) cited = JSON_PAIR.exec(lines[index]!)![2]!;
  } else {
    return { problem: 'The engines object in package.json is not laid out one key per line or on one line.' };
  }
  if (cited === null) return { problem: 'The cited line is not the engines.node declaration.' };
  if (cited !== node) return { problem: 'The cited engines.node text does not match the parsed package.json value.' };
  const m = NODE_SINGLE_MAJOR.exec(node.trim());
  if (m === null) return { problem: `engines.node "${node}" is a range or alias, not one pinned Node.js major.` };
  return { value: `Node ${m[1]}` };
}

function readRequiresPython(lines: readonly string[], index: number): RuntimeRead {
  if (lines.slice(0, index + 1).some((l) => l.includes('"""') || l.includes("'''"))) {
    return { problem: 'pyproject.toml has a multi-line string before the cited line, which the gate does not parse.' };
  }
  const m = /^requires-python\s*=\s*(?:"([^"\\]*)"|'([^']*)')\s*(?:#.*)?$/.exec(lines[index] ?? '');
  if (m === null) return { problem: 'The cited line is not a column-0 requires-python = "<specifier>" line.' };
  if (lines.filter((l) => l.includes('requires-python')).length !== 1) return { problem: 'pyproject.toml mentions requires-python more than once.' };
  let header = -1;
  for (let j = index - 1; j >= 0; j--) {
    if (/^\s*\[\[?[^\]]*\]\]?\s*(?:#.*)?$/.test(lines[j]!)) {
      header = j;
      break;
    }
  }
  if (header === -1 || !/^\[project\]\s*(?:#.*)?$/.test(lines[header]!)) return { problem: 'requires-python is not in the [project] table.' };
  let depth = 0;
  for (const l of lines.slice(header + 1, index)) {
    const code = l.replace(/"[^"\\]*"|'[^']*'/g, '').replace(/#.*$/, '');
    for (const ch of code) {
      if (ch === '[' || ch === '{') depth += 1;
      else if (ch === ']' || ch === '}') depth -= 1;
    }
  }
  if (depth !== 0) return { problem: 'requires-python follows an array or inline table that the gate cannot see closed.' };
  const spec = (m[1] ?? m[2] ?? '').trim();
  const v = /^==\s*([23])\.(\d{1,2})(?:\.(?:\d+|\*))?$/.exec(spec) ?? /^~=\s*([23])\.(\d{1,2})\.\d+$/.exec(spec);
  if (v === null) return { problem: `requires-python "${spec}" is a range, not one Python version.` };
  return { value: `Python ${v[1]}.${v[2]}` };
}

// ---------------------------------------------------------------------------
// Context validators. Each fails closed: if the gate cannot establish the context, the claim is rejected.

/**
 * Whether `require` in this file can be taken to be Node's CommonJS loader. Returns a reason when it cannot.
 * The scan covers the whole raw text, including comments and strings, so code in either is treated as a possible binding.
 */
export function requireIdentityProblem(path: string, lines: readonly string[]): string | null {
  if (/\.(?:mjs|mts)$/i.test(path)) return `${path} is an ES module file, where require is not Node's module loader.`;
  const bindings: Array<[RegExp, string]> = [
    [/\b(?:var|let|const|class)\s+require\b/, 'declares a variable named require'],
    [/\bfunction\s*\*?\s*require\b/, 'declares a function named require'],
    [/\bimport\b[^;]*\brequire\b[^;]*\bfrom\b/, 'imports a binding named require'],
    [/\bas\s+require\b/, 'renames a binding to require'],
    [/(?<![.\w$])require\s*(?:=(?![=>])|\+=|-=|\|\|=|&&=|\?\?=)/, 'reassigns require'],
    [/\.\s*require\s*=(?!=)/, 'assigns to a property named require'],
    [/(?<![.\w$])require\s*=>/, 'uses require as a function parameter'],
    [/[({[,]\s*require\s*[,)}\]=:]/, 'uses require as a parameter, destructured name or value'],
    [/^\s*(?:import(?![\w$])\s*[\w${*'"(]|export(?![\w$])\s)/, 'uses ES module syntax, so require may be undefined or replaced'],
    [/\bwith\s*\([^)]*\)\s*\{/, 'contains a with statement, which can change what require refers to'],
    [/\bcreateRequire\b/, 'creates its own require function'],
  ];
  for (const [i, line] of lines.entries()) {
    for (const [pattern, what] of bindings) {
      if (pattern.test(line)) return `The gate cannot establish that require is Node's module loader here: line ${i + 1} ${what}.`;
    }
  }
  return null;
}

/**
 * For a Markdown record, whether each line is ordinary prose: not front matter, a fenced or indented code block,
 * an HTML comment, or a raw HTML block such as <pre> or <script>. Returns null for formats the gate does not parse.
 */
export function documentationProseLines(path: string, lines: readonly string[]): boolean[] | null {
  if (!/\.(?:md|markdown)$/i.test(path)) return null;
  const out: boolean[] = [];
  let front = lines[0] !== undefined && /^---\s*$/.test(lines[0]);
  let fence: { char: string; len: number } | null = null;
  let comment = false;
  let raw: string | null = null;
  for (const [i, line] of lines.entries()) {
    if (front) {
      out.push(false);
      if (i > 0 && /^(?:---|\.\.\.)\s*$/.test(line)) front = false;
      continue;
    }
    if (fence !== null) {
      out.push(false);
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close !== null && close[1]![0] === fence.char && close[1]!.length >= fence.len) fence = null;
      continue;
    }
    if (comment) {
      out.push(false);
      const end = line.lastIndexOf('-->');
      if (end >= 0 && line.indexOf('<!--', end) === -1) comment = false;
      continue;
    }
    if (raw !== null) {
      out.push(false);
      if (new RegExp(`</${raw}\\s*>`, 'i').test(line)) raw = null;
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open !== null) {
      fence = { char: open[1]![0]!, len: open[1]!.length };
      out.push(false);
      continue;
    }
    const start = line.lastIndexOf('<!--');
    if (start >= 0 || line.includes('-->')) {
      out.push(false);
      if (start >= 0 && line.indexOf('-->', start) === -1) comment = true;
      continue;
    }
    const tag = /^ {0,3}<(pre|code|script|style|textarea|template)\b/i.exec(line);
    if (tag !== null) {
      out.push(false);
      if (!new RegExp(`</${tag[1]}\\s*>`, 'i').test(line)) raw = tag[1]!.toLowerCase();
      continue;
    }
    out.push(!/^(?: {4,}|\t)/.test(line));
  }
  return out;
}

interface YamlLine {
  readonly kind: 'blank' | 'comment' | 'scalar' | 'entry' | 'item' | 'other';
  /** Indentation of the dash for items, of the key for entries. */
  readonly indent: number;
  readonly keyIndent: number;
  readonly key: string | null;
  readonly value: string;
  readonly why?: string;
}

function yamlValue(raw: string): { value: string; problem: string | null } {
  const v = raw.trim();
  if (v === '') return { value: '', problem: null };
  if (v.startsWith('"') || v.startsWith("'")) {
    const q = v[0]!;
    let j = 1;
    while (j < v.length && v[j] !== q) j += q === '"' && v[j] === '\\' ? 2 : 1;
    if (j >= v.length) return { value: v, problem: 'a quoted value that continues on another line' };
    return { value: v.slice(0, j + 1), problem: null };
  }
  const cut = v.search(/\s#/);
  const value = cut === -1 ? v : v.slice(0, cut).trimEnd();
  if (/^[&*!]/.test(value)) return { value, problem: 'an anchor, alias or tag' };
  if (/^[[{]/.test(value)) {
    const opens = (value.match(/[[{]/g) ?? []).length;
    const closes = (value.match(/[\]}]/g) ?? []).length;
    if (opens !== closes) return { value, problem: 'a flow collection that continues on another line' };
  }
  return { value, problem: null };
}

/** A narrow, fail-closed reader of GitHub Actions workflow YAML. Unsupported constructs become 'other'. */
function classifyYaml(lines: readonly string[]): YamlLine[] {
  const out: YamlLine[] = [];
  let block: number | null = null;
  for (const [i, line] of lines.entries()) {
    const lead = /^[ \t]*/.exec(line)![0];
    const indent = lead.length;
    const trimmed = line.trim();
    if (block !== null) {
      if (trimmed === '' || indent > block) {
        out.push({ kind: 'scalar', indent, keyIndent: indent, key: null, value: '' });
        continue;
      }
      block = null;
    }
    if (trimmed === '') { out.push({ kind: 'blank', indent, keyIndent: indent, key: null, value: '' }); continue; }
    if (lead.includes('\t')) { out.push({ kind: 'other', indent, keyIndent: indent, key: null, value: '', why: 'tab indentation' }); continue; }
    if (trimmed.startsWith('#')) { out.push({ kind: 'comment', indent, keyIndent: indent, key: null, value: '' }); continue; }
    if (i === 0 && trimmed === '---') { out.push({ kind: 'comment', indent, keyIndent: indent, key: null, value: '' }); continue; }
    const m = /^( *)(-\s+)?([A-Za-z0-9_][A-Za-z0-9_./-]*|"[^"]*"|'[^']*'):(?:\s+(.*))?$/.exec(line);
    if (m !== null) {
      const key = m[3]!.replace(/^["']|["']$/g, '');
      const dash = m[2]?.length ?? 0;
      const keyIndent = indent + dash;
      const { value, problem } = yamlValue(m[4] ?? '');
      if (key === '<<') { out.push({ kind: 'other', indent, keyIndent, key, value, why: 'a merge key' }); continue; }
      if (problem !== null) { out.push({ kind: 'other', indent, keyIndent, key, value, why: problem }); continue; }
      if (/^[|>][-+0-9]*$/.test(value)) block = keyIndent;
      out.push({ kind: dash > 0 ? 'item' : 'entry', indent, keyIndent, key, value });
      continue;
    }
    const item = /^( *)(-\s+)(.+)$/.exec(line);
    if (item !== null) {
      const { value, problem } = yamlValue(item[3]!);
      if (problem !== null) { out.push({ kind: 'other', indent, keyIndent: indent + item[2]!.length, key: null, value, why: problem }); continue; }
      if (/^[|>][-+0-9]*$/.test(value)) block = indent;
      out.push({ kind: 'item', indent, keyIndent: indent + item[2]!.length, key: null, value });
      continue;
    }
    out.push({ kind: 'other', indent, keyIndent: indent, key: null, value: '', why: 'a line that is not a simple key or list item' });
  }
  return out;
}

const SETUP_NODE = /^["']?actions\/setup-node@[A-Za-z0-9._/-]+["']?$/;
const SETUP_PYTHON = /^["']?actions\/setup-python@[A-Za-z0-9._/-]+["']?$/;

/**
 * Whether the line at `index` (0-based) is `node-version:` directly under the `with:` of an
 * `actions/setup-node` step, inside jobs.<id>.steps of a GitHub Actions workflow. Returns a reason when not.
 */
export function setupNodeVersionProblem(path: string, lines: readonly string[], index: number): string | null {
  return setupActionVersionProblem(path, lines, index, 'node-version', SETUP_NODE, 'actions/setup-node');
}

/** The same check for any setup action and version key, e.g. python-version under actions/setup-python. */
export function setupActionVersionProblem(path: string, lines: readonly string[], index: number, key: string, action: RegExp, actionName: string): string | null {
  if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return `${path} is not a GitHub Actions workflow file, the only CI format the gate reads.`;
  const y = classifyYaml(lines);
  const other = y.findIndex((l) => l.kind === 'other');
  if (other !== -1) return `The workflow uses YAML the gate does not parse (line ${other + 1}: ${y[other]!.why}).`;
  const c = y[index];
  if (c === undefined) return 'The cited line is outside the record.';
  if (c.kind === 'scalar') return 'The cited line is inside a multi-line string (for example a run: | shell block), not configuration.';
  if (c.kind !== 'entry' || c.key !== key) return `The cited line is not a ${key} mapping key.`;

  const keyed = (l: YamlLine | undefined): l is YamlLine => l !== undefined && (l.kind === 'entry' || l.kind === 'item');
  const parent = (from: number, indent: number, allowCompact = false): number => {
    for (let j = from - 1; j >= 0; j--) {
      const l = y[j]!;
      if (l.kind === 'blank' || l.kind === 'comment' || l.kind === 'scalar') continue;
      if (l.kind === 'item' && l.key === null && l.keyIndent < indent) return -1;
      if (keyed(l) && l.key !== null && (l.keyIndent < indent || (allowCompact && l.kind === 'entry' && l.keyIndent === indent && l.value === ''))) return j;
    }
    return -1;
  };
  const p = parent(index, c.keyIndent);
  const withLine = y[p];
  if (withLine === undefined || withLine.key !== 'with' || withLine.value !== '') return `${key} is not directly under a with: mapping.`;

  let s = withLine.kind === 'item' ? p : -1;
  if (s === -1) {
    for (let j = p - 1; j >= 0; j--) {
      const l = y[j]!;
      if (l.kind === 'blank' || l.kind === 'comment' || l.kind === 'scalar') continue;
      if (l.keyIndent < withLine.keyIndent) break;
      if (l.kind === 'item' && l.keyIndent === withLine.keyIndent) { s = j; break; }
    }
  }
  const step = y[s];
  if (step === undefined || step.kind !== 'item') return 'The with: mapping is not part of a workflow step.';
  let usesAction = false;
  for (let j = s; j < y.length; j++) {
    const l = y[j]!;
    if (l.kind === 'blank' || l.kind === 'comment' || l.kind === 'scalar') continue;
    if (j > s && (l.keyIndent < step.keyIndent || (l.kind === 'item' && l.indent === step.indent))) break;
    if (l.keyIndent === step.keyIndent && l.key === 'uses' && action.test(l.value)) usesAction = true;
  }
  if (!usesAction) return `The step does not use ${actionName}, so its ${key} is not a runtime declaration.`;

  const sp = parent(s, step.indent, true);
  if (y[sp]?.key !== 'steps' || y[sp]!.value !== '') return 'The step is not in a steps: list.';
  const job = parent(sp, y[sp]!.keyIndent);
  if (job === -1 || y[job]!.value !== '') return 'The steps: list is not inside a job.';
  const jobs = parent(job, y[job]!.keyIndent);
  if (y[jobs]?.key !== 'jobs' || y[jobs]!.keyIndent !== 0 || y[jobs]!.value !== '') return 'The job is not under the top-level jobs: key.';
  return null;
}

interface DecisionRecord {
  readonly subject: string;
  readonly status: string;
  readonly startLine: number;
  readonly endLine: number;
}

/** Reads `Subject:` and `Status:` header lines and the non-empty body of the `## Rationale` section. */
function readDecisionRecord(lines: readonly string[]): DecisionRecord | null {
  const subjects: string[] = [];
  const statuses: string[] = [];
  let heading = -1;
  for (const [i, line] of lines.entries()) {
    if (/^##\s+Rationale\s*$/.test(line)) {
      heading = i;
      break;
    }
    const subject = /^Subject:\s*(\S(?:.*\S)?)\s*$/.exec(line);
    if (subject) subjects.push(subject[1]!);
    const status = /^Status:\s*(\S(?:.*\S)?)\s*$/.exec(line);
    if (status) statuses.push(status[1]!.toLowerCase());
  }
  if (heading === -1 || subjects.length !== 1 || statuses.length !== 1) return null;

  let first = -1;
  let last = -1;
  for (let i = heading + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('#')) break;
    if (line.trim() !== '') {
      if (first === -1) first = i;
      last = i;
    }
  }
  if (first === -1) return null;
  return { subject: subjects[0]!, status: statuses[0]!, startLine: first + 1, endLine: last + 1 };
}

// ---------------------------------------------------------------------------
// Helpers

function assertTrustedInputs(scope: ReportScope, store: TrustedEvidenceStore): void {
  if (typeof scope.repositoryId !== 'string' || scope.repositoryId === '') {
    throw new TypeError('scope.repositoryId must be a non-empty string.');
  }
  if (scope.repositoryFullName !== null && !FULL_NAME.test(scope.repositoryFullName)) throw new TypeError('scope.repositoryFullName must be "owner/name" or null.');
  if (!FULL_SHA.test(scope.snapshotSha)) throw new TypeError('scope.snapshotSha must be a full 40-character SHA.');
  if (typeof scope.subjectModule !== 'string' || scope.subjectModule === '') {
    throw new TypeError('scope.subjectModule must be a non-empty string.');
  }
  if (new Set(store.records.map((r) => r.id)).size !== store.records.length) throw new TypeError('Record IDs must be unique.');
  if (new Set(store.evidence.map((e) => e.id)).size !== store.evidence.length) throw new TypeError('Evidence IDs must be unique.');
  const h = store.history;
  if (h !== undefined) {
    if (typeof h.defaultBranch !== 'string' || h.defaultBranch === '') throw new TypeError('history.defaultBranch must be a non-empty string.');
    const shas = new Set<string>();
    for (const c of h.commits) {
      if (!FULL_SHA.test(c.sha) || !c.parents.every((p) => FULL_SHA.test(p))) throw new TypeError('history commits and parents must be full 40-character SHAs.');
      if (shas.has(c.sha)) throw new TypeError('history commits must be unique.');
      shas.add(c.sha);
    }
    if (h.commits.length > 0 && !shas.has(scope.snapshotSha)) throw new TypeError('history.commits must contain the scope snapshot.');
  }
}

function checkCount(items: readonly EvidenceItem[], min: number, max: number): GateError | null {
  const expected = min === max ? `exactly ${min}` : `${min} to ${max}`;
  if (items.length < min) return gateError('incomplete_coverage', `Expected ${expected} evidence IDs, received ${items.length}.`);
  if (items.length > max) return gateError('excess_evidence', `Expected ${expected} evidence IDs, received ${items.length}.`);
  return null;
}

function splitLines(content: string): string[] {
  const lines = content.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function blobUrl(fullName: string, sha: string, path: string, start: number, end: number): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const anchor = start === end ? `#L${start}` : `#L${start}-L${end}`;
  return `https://github.com/${fullName}/blob/${sha}/${encodedPath}${anchor}`;
}

function shortSha(sha: string): string {
  return sha.slice(0, 12);
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function gateError(code: GateErrorCode, detail: string, evidenceId?: string): GateError {
  return evidenceId === undefined ? { code, detail } : { code, evidenceId, detail };
}

function rejected(kind: ClaimKind | null, errors: GateError[]): RejectedClaim {
  return { status: 'REJECTED', kind, errors };
}

function finish<T>(value: T): T {
  return deepFreeze(value);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
