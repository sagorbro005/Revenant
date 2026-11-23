// Verification policy shared by the API, UI and later MCP: run-log evidence and the restored verdict.
import { createHash } from 'node:crypto';
import { createClaimReport, readRunLogHeader } from './evidence-gate.ts';
import type { ClaimResult, ReportScope, SourceRecord } from './evidence-gate.ts';
import { evidenceId } from './analysis.ts';

export type RunOutcome = 'passed' | 'check_failed' | 'setup_failure' | 'test_integrity_violation';

export interface RunSummary {
  readonly outcome: RunOutcome;
  /** Name of the first required check that failed, when outcome is check_failed. */
  readonly failedCheck: string | null;
  /** Every required check that ran, with its exit code. */
  readonly checks: ReadonlyArray<{ readonly name: string; readonly exitCode: number }>;
}

export const REQUIRED_CHECKS = ['install', 'build', 'test', 'oracle'] as const;
const REQUIRED: readonly string[] = REQUIRED_CHECKS;
const OUTCOMES: readonly string[] = ['passed', 'check_failed', 'setup_failure', 'test_integrity_violation'];

export type Verdict =
  | { readonly verdict: 'restored'; readonly explanation: string }
  | { readonly verdict: 'not_reproduced'; readonly explanation: string }
  | { readonly verdict: 'still_failing'; readonly explanation: string }
  | { readonly verdict: 'setup_failure'; readonly explanation: string }
  | { readonly verdict: 'integrity_violation'; readonly explanation: string };

/**
 * Every reason a run summary is malformed, contradictory or incomplete for its outcome. Empty means consistent.
 * Checks run in REQUIRED_CHECKS order and stop at the first failure, so recorded results must be a prefix of that
 * order, each check at most once, with an integer exit code 0..255.
 */
export function summaryProblems(s: RunSummary): string[] {
  if (!OUTCOMES.includes(s.outcome)) return [`unknown outcome "${String(s.outcome)}"`];
  const problems: string[] = [];
  const names = s.checks.map((c) => c.name);
  for (const c of s.checks) {
    if (!REQUIRED.includes(c.name)) problems.push(`unknown check "${c.name}"`);
    if (!Number.isInteger(c.exitCode) || c.exitCode < 0 || c.exitCode > 255) problems.push(`check "${c.name}" has no valid exit code`);
  }
  const dup = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  if (dup.length > 0) problems.push(`more than one result for ${dup.join(', ')}`);
  if (problems.length > 0) return problems;
  if (!names.every((n, i) => n === REQUIRED_CHECKS[i])) problems.push(`checks are not in the required order (${names.join(', ')})`);
  const firstFailure = s.checks.findIndex((c) => c.exitCode !== 0);
  if (firstFailure !== -1 && firstFailure !== s.checks.length - 1) problems.push(`a check ran after "${names[firstFailure]}" failed`);
  if (s.outcome === 'passed') {
    if (s.failedCheck !== null) problems.push(`a passed run names a failed check ("${s.failedCheck}")`);
    if (names.length !== REQUIRED_CHECKS.length || firstFailure !== -1) problems.push('a passed run needs exactly one exit code 0 for each required check');
  } else if (s.outcome === 'check_failed') {
    const last = s.checks.at(-1);
    if (s.failedCheck === null || !REQUIRED.includes(s.failedCheck)) problems.push('a failed run must name a known required check');
    else if (last === undefined || last.name !== s.failedCheck) problems.push(`no recorded result for the failed check "${s.failedCheck}"`);
    else if (last.exitCode === 0) problems.push(`the failed check "${s.failedCheck}" recorded exit code 0`);
  } else if (s.failedCheck !== null) {
    problems.push(`a ${s.outcome} run names a failed check ("${s.failedCheck}")`);
  }
  return problems;
}

/** What the controller recorded about one run, for a like-for-like comparison. null means not recorded. */
export interface RunIdentity {
  readonly image: string | null;
  readonly fixtureDigest: string | null;
  readonly cacheDigest: string | null;
  /** Command line of each required check that ran, as the harness logged it. */
  readonly commands: Readonly<Record<string, string | null>>;
}

export interface IdentityComparison {
  readonly equal: readonly string[];
  readonly differing: readonly string[];
  readonly notCompared: readonly string[];
}

/** Compares only what both runs recorded. Anything missing on either side is listed as not compared. */
export function compareIdentity(before: RunIdentity, after: RunIdentity): IdentityComparison {
  const equal: string[] = [];
  const differing: string[] = [];
  const notCompared: string[] = [];
  const pairs: Array<[string, string | null | undefined, string | null | undefined]> = [
    ['image ID', before.image, after.image],
    ['fixture digest', before.fixtureDigest, after.fixtureDigest],
    ['npm cache digest', before.cacheDigest, after.cacheDigest],
    ...REQUIRED_CHECKS.map((c): [string, string | null | undefined, string | null | undefined] => [`${c} command`, before.commands[c], after.commands[c]]),
  ];
  for (const [label, a, b] of pairs) {
    if (a === null || a === undefined || b === null || b === undefined) notCompared.push(label);
    else (a === b ? equal : differing).push(label);
  }
  return { equal, differing, notCompared };
}

/**
 * FC-6. Restored only when both run summaries are consistent, the unmodified run failed a known required check with
 * a recorded nonzero exit code, the patched run recorded exactly one exit code 0 for every required check, and no
 * controller-compared identity differs. A skipped, missing, duplicate or setup-failed check is never a pass.
 * The explanation names only identities the controller actually compared.
 */
export function verdictFor(before: RunSummary, after: RunSummary | null, identity: IdentityComparison | null = null): Verdict {
  const bad = [...summaryProblems(before).map((p) => `unmodified run: ${p}`), ...(after === null ? [] : summaryProblems(after).map((p) => `patched run: ${p}`))];
  if (bad.length > 0) return { verdict: 'integrity_violation', explanation: `The recorded check results are inconsistent, so they do not support a verdict (${bad.join('; ')}).` };
  if (before.outcome === 'setup_failure') return { verdict: 'setup_failure', explanation: 'The unmodified run could not be set up, so nothing was measured.' };
  if (before.outcome === 'test_integrity_violation') return { verdict: 'integrity_violation', explanation: 'The unmodified run reported a test-integrity violation, which should be impossible without a patch.' };
  if (before.outcome === 'passed') return { verdict: 'not_reproduced', explanation: 'The unmodified fixture passed every required check, so there was no failure to repair.' };
  if (after === null) return { verdict: 'still_failing', explanation: 'The patched run did not happen.' };
  if (after.outcome === 'setup_failure') return { verdict: 'setup_failure', explanation: 'The patched run could not be set up, so the repair was not measured.' };
  if (after.outcome === 'test_integrity_violation') return { verdict: 'integrity_violation', explanation: 'The patch changed test files, so its result does not count.' };
  if (identity !== null && identity.differing.length > 0) {
    return { verdict: 'setup_failure', explanation: `The two runs differed in: ${identity.differing.join(', ')}. The comparison does not isolate the patch, so the repair was not measured.` };
  }
  if (after.outcome !== 'passed') {
    return { verdict: 'still_failing', explanation: `The patched run failed the "${after.failedCheck}" check with exit code ${after.checks.at(-1)!.exitCode}.` };
  }
  const failed = before.checks.at(-1)!;
  const compared =
    identity === null
      ? ' The controller did not compare the two runs’ image, inputs or commands.'
      : `${identity.equal.length > 0 ? ` The controller compared ${identity.equal.join(', ')} of both runs and found them equal.` : ''}${identity.notCompared.length > 0 ? ` Not compared: ${identity.notCompared.join(', ')}.` : ''}`;
  return {
    verdict: 'restored',
    explanation: `The unmodified run failed the "${failed.name}" check with exit code ${failed.exitCode}, and the patched run recorded exit code 0 once for each of ${REQUIRED_CHECKS.join(', ')}.${compared}`,
  };
}

/** Builds the trusted run-log record the controller writes for a failing step. The header is the controller's, the body is the captured log. */
export function runLogRecord(fields: { runId: string; step: string; exitCode: number; appRoot: string; log: string; repositoryId: string; snapshotSha: string }): SourceRecord {
  const content = `# revenant-run: ${fields.runId}\n# step: ${fields.step}\n# exit: ${fields.exitCode}\n# app-root: ${fields.appRoot}\n${fields.log.endsWith('\n') ? fields.log : `${fields.log}\n`}`;
  return {
    id: `rec_${createHash('sha256').update(`log\n${fields.runId}\n${fields.step}`).digest('hex').slice(0, 24)}`,
    repositoryId: fields.repositoryId,
    snapshotSha: fields.snapshotSha,
    kind: 'run_log',
    path: `runs/${fields.runId}/${fields.step}.log`,
    author: null,
    content,
    contentDigest: createHash('sha256').update(content, 'utf8').digest('hex'),
  };
}

/**
 * Proposes an observed_failure claim: the first error line followed by a stack frame inside the app root, paired with
 * the source line the frame names. Only the gate decides whether it holds.
 */
export function observeFailure(scope: ReportScope, sources: readonly SourceRecord[], log: SourceRecord): ClaimResult | null {
  const lines = log.content.split('\n');
  const header = readRunLogHeader(lines);
  if (header === null) return null;
  for (let i = header.lineCount; i + 1 < lines.length; i++) {
    if (!/^[A-Z][A-Za-z]*Error\b/.test(lines[i]!)) continue;
    const frame = /^\s+at (?:[^()]+ \()?(\/[^():]+):(\d+):\d+\)?$/.exec(lines[i + 1]!);
    if (frame === null || !frame[1]!.startsWith(`${header.appRoot}/`)) continue;
    const rel = frame[1]!.slice(header.appRoot.length + 1);
    const source = sources.find((s) => s.path === rel && s.kind === 'source_file');
    if (source === undefined) continue;
    const logEv = evidenceId(log.id, i + 1, i + 2);
    const srcEv = evidenceId(source.id, Number(frame[2]), Number(frame[2]));
    return createClaimReport(scope, {
      records: [...sources, log],
      evidence: [
        { id: logEv, recordId: log.id, startLine: i + 1, endLine: i + 2 },
        { id: srcEv, recordId: source.id, startLine: Number(frame[2]), endLine: Number(frame[2]) },
      ],
    }, { kind: 'observed_failure', evidenceIds: [logEv, srcEv] });
  }
  return null;
}
