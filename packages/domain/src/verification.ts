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

export type Verdict =
  | { readonly verdict: 'restored'; readonly explanation: string }
  | { readonly verdict: 'not_reproduced'; readonly explanation: string }
  | { readonly verdict: 'still_failing'; readonly explanation: string }
  | { readonly verdict: 'setup_failure'; readonly explanation: string }
  | { readonly verdict: 'integrity_violation'; readonly explanation: string };

/**
 * FC-6. Restored only when the unmodified run failed a required check for a non-setup reason and the patched run
 * passed every required check. A skipped, missing or setup-failed check is never a pass.
 */
export function verdictFor(before: RunSummary, after: RunSummary | null): Verdict {
  if (before.outcome === 'setup_failure') return { verdict: 'setup_failure', explanation: 'The unmodified run could not be set up, so nothing was measured.' };
  if (before.outcome === 'test_integrity_violation') return { verdict: 'integrity_violation', explanation: 'The unmodified run reported a test-integrity violation, which should be impossible without a patch.' };
  if (before.outcome === 'passed') return { verdict: 'not_reproduced', explanation: 'The unmodified fixture passed every required check, so there was no failure to repair.' };
  if (after === null) return { verdict: 'still_failing', explanation: 'The patched run did not happen.' };
  if (after.outcome === 'setup_failure') return { verdict: 'setup_failure', explanation: 'The patched run could not be set up, so the repair was not measured.' };
  if (after.outcome === 'test_integrity_violation') return { verdict: 'integrity_violation', explanation: 'The patch changed test files, so its result does not count.' };
  const ran = new Map(after.checks.map((c) => [c.name, c.exitCode]));
  const missing = REQUIRED_CHECKS.filter((c) => ran.get(c) !== 0);
  if (after.outcome !== 'passed' || missing.length > 0) {
    return { verdict: 'still_failing', explanation: `The patched run did not pass every required check (${missing.join(', ') || after.failedCheck || 'unknown'}).` };
  }
  return {
    verdict: 'restored',
    explanation: `The unmodified run failed the "${before.failedCheck}" check, and the patched run passed ${REQUIRED_CHECKS.join(', ')} on the same image, inputs and commands.`,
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
