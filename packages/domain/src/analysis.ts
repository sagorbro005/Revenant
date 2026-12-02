// Collection analysis: proposes claim requests over stored records and publishes only what the evidence gate returns.
// This module never writes claim text, citations, URLs, SHAs or line numbers. Those come from createClaimReport.
// It proposes candidate spans loosely; the gate decides what they mean.

import { createHash } from 'node:crypto';
import { adapterFamilyOf, adapterNamesIn, createClaimReport } from './evidence-gate.ts';
import type { ClaimKind, ClaimResult, Coverage, EvidenceItem, GateError, ReportScope, SourceRecord, TrustedHistory, TrustedManifest } from './evidence-gate.ts';
import { firstParentChain, readCiRunRecord } from './history.ts';
import { PYTHON_PATH, normalizePythonName, readPyprojectDependencies, readPythonRequirements } from './python.ts';

export const ANALYZER_VERSION = 'analysis/3';

export interface AnalysisInput {
  readonly repositoryId: string;
  /** null for a subject without a public GitHub copy; citations then carry no URL. */
  readonly repositoryFullName: string | null;
  readonly snapshotSha: string;
  /** Gate-eligible stored records of one collection (source_file, decision_record, documentation, ci_config, ci_run, manifest, runtime_pin). */
  readonly records: readonly SourceRecord[];
  /** Stored package.json text, or null when none was stored. Untrusted; used only to choose which questions to ask. */
  readonly manifestText: string | null;
  readonly coverage: Coverage;
  /**
   * Stored root requirements.txt and pyproject.toml texts that passed their integrity check, or null when not stored.
   * Untrusted; used only to choose which Python dependency questions to ask.
   */
  readonly pythonManifests?: { readonly requirementsText: string | null; readonly pyprojectText: string | null };
  /** Coverage sources that were not collected (e.g. 'ci_runs'). Used for recovery steps only. */
  readonly notCollected: readonly string[];
  /** Trusted commit graph and run coverage for last_known_good. Absent: history was not provided. */
  readonly history?: TrustedHistory;
}

export type PublishedFinding = Exclude<ClaimResult, { status: 'REJECTED' }>;

export interface Suppressed {
  readonly kind: ClaimKind;
  readonly subject: string | null;
  readonly evidenceIds: readonly string[];
  /** Record paths and lines the request pointed at, for display. Taken from the server-issued evidence items. */
  readonly pointers: ReadonlyArray<{ readonly recordId: string; readonly path: string; readonly startLine: number; readonly endLine: number }>;
  readonly errors: readonly GateError[];
  readonly why: string;
}

export interface RecoveryStep {
  readonly order: number;
  readonly id: string;
  readonly title: string;
  readonly rationale: string;
  readonly basis: ReadonlyArray<{ readonly type: 'finding'; readonly index: number } | { readonly type: 'coverage'; readonly source: string } | { readonly type: 'last_known_good' }>;
  readonly expectedOutcome: string;
  readonly verification: string;
  readonly availability: 'proposed' | 'not_available';
  readonly availabilityNote: string;
}

export interface Analysis {
  readonly analyzerVersion: string;
  readonly subjects: readonly string[];
  readonly notes: readonly string[];
  readonly findings: readonly PublishedFinding[];
  readonly suppressed: readonly Suppressed[];
  /** Requests that were sent to the gate and rejected, but are not worth listing (e.g. a README line that only mentions Node.js). */
  readonly unlistedRejectionCount: number;
  /** Candidate lines never sent to the gate because they matched no question (e.g. an import of an undeclared module). */
  readonly skippedCandidateCount: number;
  readonly steps: readonly RecoveryStep[];
  /** The gate's last_known_good result. Always present: STATED within the scanned history, NO EVIDENCE, or (only on a gate refusal) REJECTED. */
  readonly lastKnownGood: ClaimResult;
}

const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const MAX_SUBJECTS = 50;
const MAX_LINES_PER_KIND = 40;
const LOOSE_MODULE = /(?:require\(\s*|from\s+|^\s*import\s+)['"]([^'"]+)['"]/;
// Any Python line that looks like an import, indented or not. The gate decides which ones are top-level imports.
const LOOSE_PY_MODULE = /^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import\b|import\s+([A-Za-z_][\w.]*))/;
type Runtime = 'node' | 'python';

const INTEGRITY = 'A cited record failed its integrity check. Nothing from it is published.';
function explain(errors: readonly GateError[], fallback: string): string {
  return errors.some((e) => e.code === 'digest_mismatch') ? INTEGRITY : fallback;
}

export function evidenceId(recordId: string, startLine: number, endLine: number): string {
  return `ev_${createHash('sha256').update(`${recordId}\n${startLine}\n${endLine}`).digest('hex').slice(0, 24)}`;
}

function lines(content: string): string[] {
  const out = content.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (out[out.length - 1] === '') out.pop();
  return out;
}

/** Normalized Python dependency names from untrusted root manifests, or null when neither was stored. */
export function readPythonDependencies(m: AnalysisInput['pythonManifests']): string[] | null {
  if (m === undefined || (m.requirementsText === null && m.pyprojectText === null)) return null;
  const names = new Set<string>([
    ...(m.requirementsText === null ? [] : readPythonRequirements(m.requirementsText)),
    ...(m.pyprojectText === null ? [] : (readPyprojectDependencies(m.pyprojectText) ?? [])),
  ]);
  return [...names].sort().slice(0, MAX_SUBJECTS);
}

/** Dependency names from an untrusted package.json. Returns null when it is not a valid JSON object. */
export function readDependencies(text: string | null): string[] | null {
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
  const deps = (json as Record<string, unknown>)['dependencies'];
  if (deps === undefined) return [];
  if (typeof deps !== 'object' || deps === null || Array.isArray(deps)) return null;
  return Object.keys(deps).filter((n) => NPM_NAME.test(n)).sort().slice(0, MAX_SUBJECTS);
}

/**
 * Runtime dependencies and every declared dependency name from an untrusted package.json, for the adapter rule.
 * Returns null when it is not a valid JSON object or a dependency field is not an object.
 */
export function readManifestDeclarations(text: string | null): TrustedManifest | null {
  if (text === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
  const names = (field: string): string[] | null => {
    const v = (json as Record<string, unknown>)[field];
    if (v === undefined) return [];
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
    return Object.keys(v).filter((n) => NPM_NAME.test(n));
  };
  const fields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].map(names);
  if (fields.some((f) => f === null)) return null;
  return { dependencies: [...fields[0]!].sort(), declared: [...new Set(fields.flat() as string[])].sort() };
}

class Issuer {
  readonly items = new Map<string, EvidenceItem>();
  issue(recordId: string, startLine: number, endLine: number): string {
    const id = evidenceId(recordId, startLine, endLine);
    this.items.set(id, { id, recordId, startLine, endLine });
    return id;
  }
}

export function analyzeCollection(input: AnalysisInput): Analysis {
  const notes: string[] = [];
  const findings: PublishedFinding[] = [];
  const suppressed: Suppressed[] = [];
  let unlistedRejections = 0;
  let skipped = 0;
  const issuer = new Issuer();
  const byKind = (k: SourceRecord['kind']) => input.records.filter((r) => r.kind === k);
  const paths = new Map(input.records.map((r) => [r.id, r.path]));

  // Issue every candidate span up front so the store is identical for every request.
  const importCandidates: Array<{ record: SourceRecord; line: number; module: string; python: boolean; id: string }> = [];
  for (const r of byKind('source_file')) {
    const python = PYTHON_PATH.test(r.path);
    lines(r.content).forEach((text, i) => {
      if (python) {
        const m = LOOSE_PY_MODULE.exec(text);
        if (m !== null) importCandidates.push({ record: r, line: i + 1, module: normalizePythonName((m[1] ?? m[2]!).split('.')[0]!), python, id: issuer.issue(r.id, i + 1, i + 1) });
        return;
      }
      const m = LOOSE_MODULE.exec(text);
      if (m !== null) importCandidates.push({ record: r, line: i + 1, module: m[1]!, python, id: issuer.issue(r.id, i + 1, i + 1) });
    });
  }
  const runtimeLines = (k: SourceRecord['kind'], match: (text: string, path: string, line: number) => Runtime[]) =>
    byKind(k)
      .flatMap((r) => lines(r.content).flatMap((text, i) => match(text, r.path, i + 1).map((runtime) => ({ record: r, line: i + 1, runtime }))))
      .slice(0, MAX_LINES_PER_KIND);
  const mentions = (text: string): Runtime[] => [
    ...(/\bnode(?:\.js)?\b/i.test(text) ? (['node'] as const) : []),
    ...(/\bpython\b/i.test(text) ? (['python'] as const) : []),
  ];
  const declared = [
    ...runtimeLines('documentation', mentions),
    ...runtimeLines('manifest', (text, path) => (path === 'package.json' && /"node"\s*:/.test(text) ? ['node'] : path === 'pyproject.toml' && /requires-python/.test(text) ? ['python'] : [])),
    ...runtimeLines('runtime_pin', (text, path, line) => ((path === '.nvmrc' || path === '.node-version') && line === 1 && text.trim() !== '' ? ['node'] : [])),
  ];
  const docLines = declared.map((c) => ({ ...c, id: issuer.issue(c.record.id, c.line, c.line) }));
  const ciLines = runtimeLines('ci_config', (text) => [...(/node-version/.test(text) ? (['node'] as const) : []), ...(/python-version/.test(text) ? (['python'] as const) : [])]).map((c) => ({
    ...c,
    id: issuer.issue(c.record.id, c.line, c.line),
  }));
  const rationaleCandidates = byKind('decision_record').flatMap((r) => {
    const ls = lines(r.content);
    const h = ls.findIndex((l) => /^##\s+Rationale\s*$/i.test(l));
    if (h === -1) return [];
    let start = h + 2;
    while (start <= ls.length && ls[start - 1]!.trim() === '') start += 1;
    let end = start;
    while (end + 1 <= ls.length && !/^#/.test(ls[end]!)) end += 1;
    while (end > start && ls[end - 1]!.trim() === '') end -= 1;
    return start <= ls.length ? [{ record: r, start, end, id: issuer.issue(r.id, start, end) }] : [];
  });

  const adapterDocLines = byKind('documentation')
    .flatMap((r) => lines(r.content).flatMap((text, i) => (adapterNamesIn(text).length > 0 ? [{ record: r, line: i + 1, names: new Set(adapterNamesIn(text)) }] : [])))
    .slice(0, MAX_LINES_PER_KIND)
    .map((c) => ({ ...c, id: issuer.issue(c.record.id, c.line, c.line) }));
  const runRecords = byKind('ci_run').map((r) => ({ record: r, id: issuer.issue(r.id, 1, Math.max(1, lines(r.content).length)) }));

  const manifest = readManifestDeclarations(input.manifestText);
  const store = { records: input.records, evidence: [...issuer.items.values()], manifest, ...(input.history === undefined ? {} : { history: input.history }) };
  const scopeFor = (subject: string): ReportScope => ({
    repositoryId: input.repositoryId,
    repositoryFullName: input.repositoryFullName,
    snapshotSha: input.snapshotSha,
    subjectModule: subject,
    coverage: input.coverage,
  });
  const pointers = (ids: readonly string[]) =>
    ids.map((id) => {
      const it = issuer.items.get(id)!;
      return { recordId: it.recordId, path: paths.get(it.recordId) ?? '?', startLine: it.startLine, endLine: it.endLine };
    });
  const ask = (subject: string, kind: ClaimKind, evidenceIds: string[]): ClaimResult => createClaimReport(scopeFor(subject), store, { kind, evidenceIds });

  // Imports of declared runtime dependencies.
  const npmSubjects = readDependencies(input.manifestText);
  const pySubjects = readPythonDependencies(input.pythonManifests);
  if (npmSubjects === null && pySubjects === null) notes.push('No valid package.json was stored, so dependency questions were not asked.');
  else if (npmSubjects !== null && npmSubjects.length === 0) notes.push('The stored package.json declares no runtime dependencies.');
  if (pySubjects !== null && pySubjects.length === 0) notes.push('The stored Python manifests declare no dependencies the gate can read (requirements.txt lines and pyproject.toml [project].dependencies only).');
  const asked = [...(npmSubjects ?? []).map((subject) => ({ subject, python: false })), ...(pySubjects ?? []).map((subject) => ({ subject, python: true }))];
  const subjects = [...new Set(asked.map((a) => a.subject))].sort();
  const imported = new Set<string>();
  for (const { subject, python } of asked) {
    for (const c of importCandidates.filter((x) => x.python === python && x.module === subject)) {
      const r = ask(subject, 'module_import', [c.id]);
      if (r.status === 'REJECTED') {
        suppressed.push({ kind: 'module_import', subject, evidenceIds: [c.id], pointers: pointers([c.id]), errors: r.errors, why: explain(r.errors, 'This line mentions the dependency, but the gate could not establish it as a top-level import.') });
      } else {
        findings.push(r);
        imported.add(subject);
      }
    }
  }
  // Import lines of modules that are not declared dependencies are never sent to the gate.
  skipped += importCandidates.filter((c) => !asked.some((a) => a.python === c.python && a.subject === c.module)).length;

  // Rationale for dependencies that are actually imported.
  for (const subject of [...imported].sort()) {
    const matching = rationaleCandidates.filter((c) => lines(c.record.content).some((l) => l.trim() === `Subject: ${subject}`));
    const request = matching.length === 1 ? [matching[0]!.id] : [];
    const r = ask(subject, 'selection_rationale', request);
    if (r.status === 'REJECTED') {
      suppressed.push({
        kind: 'selection_rationale',
        subject,
        evidenceIds: request,
        pointers: pointers(request),
        errors: r.errors,
        why: explain(r.errors, 'A decision record about this dependency exists, but the gate will not publish it as a maintainer rationale.'),
      });
    } else findings.push(r);
  }

  // Runtime declarations in documentation versus CI.
  let paired = 0;
  for (const d of docLines) {
    for (const c of ciLines.filter((x) => x.runtime === d.runtime)) {
      paired += 1;
      const r = ask(d.runtime, 'runtime_mismatch', [d.id, c.id]);
      if (r.status !== 'REJECTED') findings.push(r);
      else if (r.errors.every((e) => e.code === 'relation_not_satisfied')) {
        suppressed.push({
          kind: 'runtime_mismatch',
          subject: null,
          evidenceIds: [d.id, c.id],
          pointers: pointers([d.id, c.id]),
          errors: r.errors,
          why: d.runtime === 'node' ? 'The declaration and CI name the same Node.js major, so there is no mismatch.' : 'The declaration and CI name the same Python version, so there is no mismatch.',
        });
      } else if (r.errors.some((e) => e.code === 'digest_mismatch')) {
        suppressed.push({ kind: 'runtime_mismatch', subject: null, evidenceIds: [d.id, c.id], pointers: pointers([d.id, c.id]), errors: r.errors, why: 'A cited record failed its integrity check.' });
      } else unlistedRejections += 1;
    }
  }
  // Lines without a partner of the same runtime on the other side are never sent to the gate.
  skipped += docLines.filter((d) => !ciLines.some((c) => c.runtime === d.runtime)).length + ciLines.filter((c) => !docLines.some((d) => d.runtime === c.runtime)).length;
  if (paired === 0) {
    notes.push('No declared runtime and CI runtime line pair was available to compare (Node.js: documentation, package.json engines.node, .nvmrc or .node-version; Python: documentation or pyproject.toml requires-python; CI: actions/setup-node or actions/setup-python).');
  }

  // Documented adapter versus imported adapter (same family). The gate decides; this only pairs candidates.
  const adapterImports = importCandidates.filter((c) => !c.python && adapterFamilyOf(c.module) !== null && (manifest?.dependencies ?? []).includes(c.module));
  for (const d of adapterDocLines) {
    const families = new Set([...d.names].map((n) => adapterFamilyOf(n)));
    const modules = [...new Set(adapterImports.map((c) => c.module))].filter((m) => families.has(adapterFamilyOf(m)) && !(d.names.size === 1 && d.names.has(m)));
    for (const module of modules) {
      // Keep each result with the candidate that produced it, so a suppressed entry never shows one candidate's
      // pointer with another candidate's errors.
      let last: { result: ClaimResult; c: (typeof adapterImports)[number] } | null = null;
      for (const c of adapterImports.filter((x) => x.module === module)) {
        last = { result: ask(module, 'adapter_mismatch', [d.id, c.id]), c };
        if (last.result.status !== 'REJECTED') break;
      }
      if (last === null) continue;
      const { result, c } = last;
      if (result.status !== 'REJECTED') findings.push(result);
      else if (result.errors.every((e) => e.code === 'meaning_mismatch' && e.evidenceId === d.id)) unlistedRejections += 1;
      else {
        suppressed.push({
          kind: 'adapter_mismatch',
          subject: module,
          evidenceIds: [d.id, c.id],
          pointers: pointers([d.id, c.id]),
          errors: result.errors,
          why: explain(result.errors, `The documentation and the code may name different adapters, but the gate could not establish it (${result.errors.map((e) => e.code).join(', ')}).`),
        });
      }
    }
  }

  // Last known good: propose run records nearest first. The gate checks every rule; the first STATED result wins.
  let lastKnownGood: ClaimResult | null = null;
  if (input.history !== undefined && runRecords.length > 0) {
    const { chain } = firstParentChain(input.history.commits, input.snapshotSha);
    const position = new Map(chain.map((sha, i) => [sha, i]));
    const ordered = runRecords
      .map((r) => ({ ...r, at: position.get(readCiRunRecord(r.record.content)?.headSha ?? '') ?? Infinity }))
      .filter((r) => r.at !== Infinity)
      .sort((a, b) => a.at - b.at);
    for (const r of ordered) {
      const result = ask('ci', 'last_known_good', [r.id]);
      if (result.status === 'STATED') {
        lastKnownGood = result;
        break;
      }
    }
  }
  lastKnownGood ??= ask('ci', 'last_known_good', []);

  // Integrity failures are always surfaced, even where no question used the record.
  for (const r of input.records) {
    if (createHash('sha256').update(r.content, 'utf8').digest('hex') !== r.contentDigest && !suppressed.some((s) => s.pointers.some((p) => p.recordId === r.id) && s.errors.some((e) => e.code === 'digest_mismatch'))) {
      suppressed.push({ kind: r.kind === 'ci_run' ? 'last_known_good' : 'module_import', subject: null, evidenceIds: [], pointers: [{ recordId: r.id, path: r.path, startLine: 1, endLine: 1 }], errors: [{ code: 'digest_mismatch', detail: 'The record bytes do not match the digest recorded at ingestion.' }], why: 'This stored record failed its integrity check. Nothing from it is published.' });
    }
  }

  return {
    analyzerVersion: ANALYZER_VERSION,
    subjects,
    notes,
    findings,
    suppressed,
    unlistedRejectionCount: unlistedRejections,
    skippedCandidateCount: skipped,
    steps: deriveRecoverySteps(findings, input.notCollected, lastKnownGood),
    lastKnownGood,
  };
}

/** Ordered, proposed steps derived only from published findings and coverage. Nothing here is executed. */
export function deriveRecoverySteps(findings: readonly PublishedFinding[], notCollected: readonly string[], lastKnownGood?: ClaimResult): RecoveryStep[] {
  const steps: Omit<RecoveryStep, 'order'>[] = [];
  steps.push({
    id: 'reproduce',
    title: 'Reproduce the current state in an isolated runner',
    rationale: 'Any repair starts from a recorded, reproducible result at the pinned commit. A bounded static collection is not enough.',
    basis: notCollected.includes('ci_runs') ? [{ type: 'coverage', source: 'ci_runs' }] : [],
    expectedOutcome: 'Exit codes and logs for install, build and test at the pinned commit, on a stated runtime.',
    verification: 'The same commands, runtime and inputs produce the same outcome in a fresh container.',
    availability: 'not_available',
    availabilityNote: 'Not available for imported repositories in this version (static analysis only). The controlled repair demo runs it for its synthetic fixture.',
  });
  findings.forEach((f, index) => {
    if (f.status === 'INFERRED' && f.kind === 'runtime_mismatch') {
      const [docs, ci] = f.citations;
      // The runtime is read from the CI citation's own excerpt, which the gate has already validated.
      const python = ci?.excerpt.trimStart().startsWith('python-version') === true;
      const where = docs?.sourceKind === 'documentation' ? 'The documentation' : 'The declaration';
      steps.push({
        id: `runtime-${index}`,
        title: python ? 'Decide which Python version the project targets' : 'Decide which Node.js major the project targets',
        rationale: `${where} (${docs?.path} line ${docs?.startLine}) and the CI configuration (${ci?.path} line ${ci?.startLine}) declare different ${python ? 'versions' : 'majors'}. ${f.uncertainty.doesNotEstablish}`,
        basis: [{ type: 'finding', index }],
        expectedOutcome: python ? 'One Python version declared in both places.' : 'One Node.js major declared in both places.',
        verification: 'The required checks pass on that runtime in the isolated runner.',
        availability: 'proposed',
        availabilityNote: 'A decision for a person. REVENANT does not change files here.',
      });
    }
  });
  findings.forEach((f, index) => {
    if (f.status === 'INFERRED' && f.kind === 'adapter_mismatch') {
      const [docs, code] = f.citations;
      steps.push({
        id: `adapter-${index}`,
        title: 'Decide which adapter the project uses',
        rationale: `The documentation (${docs?.path} line ${docs?.startLine}) and the code (${code?.path} line ${code?.startLine}) name different adapters. ${f.uncertainty.doesNotEstablish}`,
        basis: [{ type: 'finding', index }],
        expectedOutcome: 'The documentation and the code name the same adapter.',
        verification: 'The required checks pass with that adapter in the isolated runner.',
        availability: 'proposed',
        availabilityNote: 'A decision for a person. REVENANT does not change files here.',
      });
    }
  });
  findings.forEach((f, index) => {
    if (f.status === 'NO EVIDENCE' && f.kind === 'selection_rationale') {
      steps.push({
        id: `rationale-${index}`,
        title: 'Confirm the reason for the current dependency before replacing it',
        rationale: `${f.text}`,
        basis: [{ type: 'finding', index }],
        expectedOutcome: 'An attributed decision, or an explicit decision to proceed without one.',
        verification: 'A person records the decision. It cannot be verified by running checks.',
        availability: 'proposed',
        availabilityNote: 'A decision for a person.',
      });
    }
  });
  if (lastKnownGood?.status === 'STATED') {
    steps.push({
      id: 'history',
      title: 'Compare the pinned head with the last known good revision',
      rationale: lastKnownGood.text,
      basis: [{ type: 'last_known_good' }],
      expectedOutcome: 'The list of changes between the last known good commit and the pinned head, to narrow down what broke.',
      verification: 'The required checks pass at the last known good commit in the isolated runner before it is used as a baseline.',
      availability: 'proposed',
      availabilityNote: 'A comparison for a person. Running the older revision needs the isolated runner, which is not available for imported repositories in this version.',
    });
  } else if (notCollected.includes('ci_runs')) {
    steps.push({
      id: 'history',
      title: 'Collect CI history to find the last known good revision',
      rationale: 'CI runs were not collected for this collection, so no earlier passing revision is known.',
      basis: [{ type: 'coverage', source: 'ci_runs' }],
      expectedOutcome: 'The nearest ancestor with passing required checks, or a bounded unknown.',
      verification: 'The run is tied to the exact commit SHA and all of its jobs completed successfully.',
      availability: 'not_available',
      availabilityNote: 'Not available for this collection: it has no CI runs (for example a capture made before CI collection existed). A new import collects them.',
    });
  } else if (lastKnownGood !== undefined) {
    steps.push({
      id: 'history',
      title: 'Establish a baseline revision',
      rationale: lastKnownGood.status === 'NO EVIDENCE' ? lastKnownGood.text : 'The gate did not publish a last known good result for this collection.',
      basis: [{ type: 'last_known_good' }],
      expectedOutcome: 'A revision whose required checks pass, measured in the isolated runner.',
      verification: 'The required checks run and pass against that exact revision.',
      availability: 'not_available',
      availabilityNote: 'No qualifying run was found within the scanned history, and measured baseline runs for imported repositories are not available in this version.',
    });
  }
  return steps.map((s, i) => ({ ...s, order: i + 1 }));
}
