// Evidence gate: turns an untrusted claim request into a checked claim view.
// Trusted inputs (scope and store) come from server-side ingestion.
// The untrusted request may only pick a claim kind and server-issued evidence IDs.
// All displayed text and citations are built here from validated records.

import { createHash } from 'node:crypto';

export const CLAIM_KINDS = ['module_import', 'selection_rationale', 'runtime_mismatch'] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

export type SourceKind = 'source_file' | 'decision_record' | 'documentation' | 'ci_config';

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
  readonly repositoryFullName: string;
  readonly snapshotSha: string;
  readonly subjectModule: string;
  readonly coverage: Coverage;
}

export interface TrustedEvidenceStore {
  readonly records: readonly SourceRecord[];
  readonly evidence: readonly EvidenceItem[];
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
  readonly url: string;
}

export interface StatedClaim {
  readonly status: 'STATED';
  readonly kind: ClaimKind;
  readonly origin: 'repository_record' | 'maintainer_statement';
  readonly text: string;
  readonly citations: readonly Citation[];
}

export interface InferredClaim {
  readonly status: 'INFERRED';
  readonly kind: ClaimKind;
  readonly relation: 'documented_runtime_differs';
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
  readonly result: 'not_eligible' | 'no_matching_decision' | 'integrity_failed';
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
    const checked = checkEvidence(ctx, item, ['docs_runtime', 'ci_runtime']);
    if (!checked.ok) errors.push(checked.error);
    else if (checked.expectation === 'docs_runtime') docs = checked;
    else ci = checked;
  }
  if (errors.length > 0) return rejected('runtime_mismatch', errors);
  if (!docs || !ci) {
    return rejected('runtime_mismatch', [
      gateError('incomplete_coverage', 'This relation needs one documented runtime and one CI runtime observation.'),
    ]);
  }
  if (docs.value === ci.value) {
    return rejected('runtime_mismatch', [
      gateError('relation_not_satisfied', `The documented and CI runtimes are both Node ${docs.value}.`),
    ]);
  }

  const d = docs.citation;
  const c = ci.citation;
  return {
    status: 'INFERRED',
    kind: 'runtime_mismatch',
    relation: 'documented_runtime_differs',
    text:
      `Inference: the documentation declares Node ${docs.value} (${d.path} line ${d.startLine}) and the CI configuration ` +
      `declares Node ${ci.value} (${c.path} line ${c.startLine}) at revision ${shortSha(d.snapshotSha)}. ` +
      'These records declare different runtimes. They do not show that any build failed or that the difference causes a failure.',
    uncertainty: {
      establishes: `The cited documentation declares Node ${docs.value} and the cited CI configuration declares Node ${ci.value} at this revision.`,
      doesNotEstablish: 'That any build failed, or that the declared runtime difference causes a failure.',
      weakenedBy: [
        `A measured run on Node ${docs.value} that behaves the same as a run on Node ${ci.value}.`,
        `Documentation or configuration at this revision that declares Node ${ci.value} as supported.`,
      ],
    },
    citations: [d, c],
  };
}

// ---------------------------------------------------------------------------
// Evidence validation

type Expectation = 'import' | 'decision' | 'docs_runtime' | 'ci_runtime';

const SOURCE_KIND_FOR: Record<Expectation, SourceKind> = {
  import: 'source_file',
  decision: 'decision_record',
  docs_runtime: 'documentation',
  ci_runtime: 'ci_config',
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
  switch (expectation) {
    case 'import': {
      if (s !== e || readImportedModule(span[0]!) !== scope.subjectModule) {
        return fail('meaning_mismatch', `The cited span is not an import of "${scope.subjectModule}".`);
      }
      if (!topLevelCodeLines(lines)[s - 1]) {
        return fail(
          'meaning_mismatch',
          'The gate cannot establish that the cited line is executable top-level code (it may be in a comment, string, template or nested block, or follow syntax this reader does not handle).',
        );
      }
      value = scope.subjectModule;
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
    case 'docs_runtime':
    case 'ci_runtime': {
      const version = s === e ? (expectation === 'docs_runtime' ? readDocumentedRuntime(span[0]!) : readCiRuntime(span[0]!)) : null;
      if (version === null) return fail('meaning_mismatch', 'The cited span does not declare a single Node.js runtime.');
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
      url: blobUrl(scope.repositoryFullName, record.snapshotSha, record.path, s, e),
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
const CI_RUNTIME = /^\s*node-version:\s*['"]?v?(\d+)(?:\.(?:\d+|x))*['"]?\s*(?:#.*)?$/;

function readImportedModule(line: string): string | null {
  return IMPORT_LINE.exec(line)?.[1] ?? REQUIRE_LINE.exec(line)?.[1] ?? null;
}

function readDocumentedRuntime(line: string): string | null {
  return DOCUMENTED_RUNTIME.exec(line)?.[1] ?? null;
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

function readCiRuntime(line: string): string | null {
  return CI_RUNTIME.exec(line)?.[1] ?? null;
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
  if (!FULL_NAME.test(scope.repositoryFullName)) throw new TypeError('scope.repositoryFullName must be "owner/name".');
  if (!FULL_SHA.test(scope.snapshotSha)) throw new TypeError('scope.snapshotSha must be a full 40-character SHA.');
  if (typeof scope.subjectModule !== 'string' || scope.subjectModule === '') {
    throw new TypeError('scope.subjectModule must be a non-empty string.');
  }
  if (new Set(store.records.map((r) => r.id)).size !== store.records.length) throw new TypeError('Record IDs must be unique.');
  if (new Set(store.evidence.map((e) => e.id)).size !== store.evidence.length) throw new TypeError('Evidence IDs must be unique.');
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
