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

/**
 * Maps a recorded run (controller status, failed check, executed steps) to the summary the verdict policy reads.
 * Any status other than passed, check_failed or test_integrity_violation is a setup failure. Non-check steps
 * (patch, fill-cache) are left out. Used by the API when it decides and by clients when they re-check a verdict.
 */
export function summarizeRun(r: { readonly status: string; readonly failedCheck: string | null; readonly steps: ReadonlyArray<{ readonly name: string; readonly exitCode: number }> }): RunSummary {
  const outcome: RunOutcome = r.status === 'passed' ? 'passed' : r.status === 'check_failed' ? 'check_failed' : r.status === 'test_integrity_violation' ? 'test_integrity_violation' : 'setup_failure';
  return { outcome, failedCheck: r.failedCheck, checks: r.steps.filter((s) => REQUIRED.includes(s.name)).map((s) => ({ name: s.name, exitCode: s.exitCode })) };
}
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
  /** Image ID Docker reported for the finished container (`sha256:` + 64 hex). */
  readonly image: string | null;
  /** Fixture and npm cache tree digests computed inside the container (64 hex). */
  readonly fixtureDigest: string | null;
  readonly cacheDigest: string | null;
  /**
   * One entry per step the run executed: the command line the harness logged, or null if the log had no command
   * header. A required check without an entry was not reached (an earlier check failed); that is not missing evidence.
   */
  readonly commands: Readonly<Record<string, string | null>>;
}

/** What the controller expected before either run started. null means the controller could not establish it. */
export interface ExecutionProfile {
  readonly image: string | null;
  readonly fixtureDigest: string | null;
  readonly cacheDigest: string | null;
  /** The exact command line of every required check. */
  readonly commands: Readonly<Record<string, string>>;
}

export interface IdentityComparison {
  /** Recorded for both runs, well formed, equal to each other and to the profile. */
  readonly equal: readonly string[];
  /** Recorded for both runs but different between them. */
  readonly differing: readonly string[];
  /** Equal between the runs (or recorded by the only run that executed the check) but not what the profile expects. */
  readonly unexpected: readonly string[];
  /** Essential evidence that should exist and does not, or is malformed. */
  readonly missing: readonly string[];
  /** Required checks that a run did not execute because an earlier check failed. Not missing evidence. */
  readonly notReached: readonly string[];
}

/**
 * The identity a recorded run carries: the image ID Docker reported, the digests computed in the container, and one
 * command entry per executed step. Used by the API when it decides and by clients when they re-check.
 */
export function runIdentityOf(r: {
  readonly imageId: string | null;
  readonly fixtureDigest: string | null;
  readonly cacheInputDigest: string | null;
  readonly steps: ReadonlyArray<{ readonly name: string; readonly command: string | null }>;
}): RunIdentity {
  return { image: r.imageId, fixtureDigest: r.fixtureDigest, cacheDigest: r.cacheInputDigest, commands: Object.fromEntries(r.steps.map((s) => [s.name, s.command])) };
}

const IMAGE_ID = /^sha256:[0-9a-f]{64}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ESSENTIAL = ['image ID', 'fixture digest', 'npm cache digest'] as const;
const RUN_NAME = { before: 'unmodified run', after: 'patched run' } as const;
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Compares the two runs with each other and with the expected execution profile. Every essential identity (image
 * ID, fixture digest, npm cache digest) must be recorded and well formed for both runs and the profile. Every
 * required check a run executed must have a recorded command. Checks a run did not reach are listed separately.
 */
export function compareIdentity(before: RunIdentity, after: RunIdentity, profile: ExecutionProfile): IdentityComparison {
  const equal: string[] = [];
  const differing: string[] = [];
  const unexpected: string[] = [];
  const missing: string[] = [];
  const notReached: string[] = [];
  const essentials: Array<[string, RegExp, string | null, string | null, string | null]> = [
    ['image ID', IMAGE_ID, before.image, after.image, profile.image],
    ['fixture digest', DIGEST, before.fixtureDigest, after.fixtureDigest, profile.fixtureDigest],
    ['npm cache digest', DIGEST, before.cacheDigest, after.cacheDigest, profile.cacheDigest],
  ];
  for (const [label, re, a, b, p] of essentials) {
    const absent = [
      ...(typeof a === 'string' && re.test(a) ? [] : [`${label} of the ${RUN_NAME.before}`]),
      ...(typeof b === 'string' && re.test(b) ? [] : [`${label} of the ${RUN_NAME.after}`]),
      ...(typeof p === 'string' && re.test(p) ? [] : [`expected ${label}`]),
    ];
    if (absent.length > 0) missing.push(...absent);
    else if (a !== b) differing.push(label);
    else if (a !== p) unexpected.push(label);
    else equal.push(label);
  }
  for (const check of REQUIRED_CHECKS) {
    const label = `${check} command`;
    const expected = profile.commands[check];
    const ran = { before: hasOwn(before.commands, check), after: hasOwn(after.commands, check) };
    const value = { before: ran.before ? before.commands[check] : undefined, after: ran.after ? after.commands[check] : undefined };
    if (!ran.before && !ran.after) {
      notReached.push(`${check} (reached by neither run)`);
      continue;
    }
    for (const side of ['before', 'after'] as const) {
      if (!ran[side]) notReached.push(`${check} (not reached by the ${RUN_NAME[side]})`);
      else if (typeof value[side] !== 'string' || value[side]!.trim() === '') missing.push(`${label} of the ${RUN_NAME[side]}`);
    }
    if (typeof expected !== 'string' || expected.trim() === '') {
      missing.push(`expected ${label}`);
      continue;
    }
    const recorded = (['before', 'after'] as const).filter((s) => ran[s] && typeof value[s] === 'string' && value[s]!.trim() !== '').map((s) => value[s]!);
    if (recorded.length !== (ran.before ? 1 : 0) + (ran.after ? 1 : 0)) continue; // already listed as missing
    if (recorded.length === 2 && recorded[0] !== recorded[1]) differing.push(label);
    else if (recorded.some((r) => r !== expected)) unexpected.push(label);
    else if (recorded.length === 2) equal.push(label);
  }
  return { equal, differing, unexpected, missing, notReached };
}

/**
 * Why the identity evidence does not show the two runs are comparable. Empty means comparable: every essential
 * identity is confirmed, and every required check that both runs executed has the same expected command.
 */
export function identityProblems(before: RunSummary, after: RunSummary, identity: IdentityComparison | null): string[] {
  if (identity === null) return ['the controller did not compare the two runs'];
  const problems: string[] = [];
  if (identity.missing.length > 0) problems.push(`missing or malformed: ${identity.missing.join(', ')}`);
  if (identity.differing.length > 0) problems.push(`different between the runs: ${identity.differing.join(', ')}`);
  if (identity.unexpected.length > 0) problems.push(`not the expected execution profile: ${identity.unexpected.join(', ')}`);
  if (problems.length > 0) return problems;
  const unconfirmed = [
    ...ESSENTIAL.filter((l) => !identity.equal.includes(l)),
    ...before.checks.filter((c) => after.checks.some((a) => a.name === c.name)).map((c) => `${c.name} command`).filter((l) => !identity.equal.includes(l)),
  ];
  if (unconfirmed.length > 0) problems.push(`not confirmed: ${unconfirmed.join(', ')}`);
  return problems;
}

/**
 * FC-6. Restored only when:
 * - both run summaries are consistent;
 * - the unmodified run failed a known required check with a recorded nonzero exit code;
 * - the patched run recorded exactly one exit code 0 for every required check;
 * - the identity comparison confirms the same expected image ID, fixture digest and npm cache digest for both runs,
 *   and the same expected command for every required check both runs executed.
 * Checks the unmodified run did not reach after its failure are allowed and named. Missing identity evidence is not.
 * still_failing needs the same comparability, so a failure cannot be blamed on the patch when the runs differ.
 */
export function verdictFor(before: RunSummary, after: RunSummary | null, identity: IdentityComparison | null): Verdict {
  const bad = [...summaryProblems(before).map((p) => `unmodified run: ${p}`), ...(after === null ? [] : summaryProblems(after).map((p) => `patched run: ${p}`))];
  if (bad.length > 0) return { verdict: 'integrity_violation', explanation: `The recorded check results are inconsistent, so they do not support a verdict (${bad.join('; ')}).` };
  if (before.outcome === 'setup_failure') return { verdict: 'setup_failure', explanation: 'The unmodified run could not be set up, so nothing was measured.' };
  if (before.outcome === 'test_integrity_violation') return { verdict: 'integrity_violation', explanation: 'The unmodified run reported a test-integrity violation, which should be impossible without a patch.' };
  if (before.outcome === 'passed') return { verdict: 'not_reproduced', explanation: 'The unmodified fixture passed every required check, so there was no failure to repair.' };
  if (after === null) return { verdict: 'still_failing', explanation: 'The patched run did not happen.' };
  if (after.outcome === 'setup_failure') return { verdict: 'setup_failure', explanation: 'The patched run could not be set up, so the repair was not measured.' };
  if (after.outcome === 'test_integrity_violation') return { verdict: 'integrity_violation', explanation: 'The patch changed test files, so its result does not count.' };
  const notComparable = identityProblems(before, after, identity);
  if (notComparable.length > 0) {
    return { verdict: 'setup_failure', explanation: `The two runs cannot be shown to be comparable (${notComparable.join('; ')}), so the patch's effect was not measured.` };
  }
  const id = identity!;
  if (after.outcome !== 'passed') {
    return { verdict: 'still_failing', explanation: `The patched run failed the "${after.failedCheck}" check with exit code ${after.checks.at(-1)!.exitCode}. Both runs used the expected ${id.equal.join(', ')}.` };
  }
  const failed = before.checks.at(-1)!;
  const notReached = id.notReached.length > 0 ? ` Not reached by the unmodified run after its failure, so not compared: ${id.notReached.map((n) => n.split(' ')[0]).join(', ')}.` : '';
  return {
    verdict: 'restored',
    explanation: `The unmodified run failed the "${failed.name}" check with exit code ${failed.exitCode}, and the patched run recorded exit code 0 once for each of ${REQUIRED_CHECKS.join(', ')}. The controller confirmed for both runs, against the expected execution profile: ${id.equal.join(', ')}.${notReached}`,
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
