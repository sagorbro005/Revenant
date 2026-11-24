// Verification runner for the SYNTHETIC fixture revival-sass-demo.
// The host side only runs `docker` with fixed argument arrays (no shell) and never executes fixture code itself.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerName, dockerRunArgs, LIMITS, volumeName } from './docker-args.ts';
import type { RunSpec } from './docker-args.ts';
import { DEFAULT_BOUNDS, freeBytes } from '../safeguards.ts';
import type { StorageBounds } from '../safeguards.ts';
import { copyOutBounded, dockerCpSource } from './extract.ts';

/** Docker labels on every runner container and volume. */
export const LABEL_DATADIR = 'revenant.datadir';
export const LABEL_OWNER = 'revenant.owner';
export interface RunLabels {
  /** Stable ID of the runner data directory (hash of its absolute path). */
  readonly dataDirId: string;
  /** Token of the controller that holds that directory's lock. */
  readonly owner: string;
}

export const dataDirIdOf = (dir: string): string => createHash('sha256').update(resolve(dir)).digest('hex').slice(0, 16);

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '../../../..');
export const FIXTURE_DIR = join(REPO_ROOT, 'fixtures', 'revival-sass-demo');
export const PATCH_FILE = join(REPO_ROOT, 'fixtures', 'revival-sass-demo.repair.patch');
export const HARNESS_DIR = resolve(HERE, '../../runner-harness');
export const RUNNER_IMAGE = 'node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496';
const WALL_MS = { acquire: 10 * 60_000, execute: 10 * 60_000 } as const;
const EXCLUDE = new Set(['node_modules', 'dist']);

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Same algorithm as tree_digest in demo.sh: sha256 of `sha256sum` lines for ./paths sorted bytewise. */
export function treeDigest(dir: string): string {
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) {
        if (!EXCLUDE.has(name) || d !== dir) walk(full);
      } else files.push('./' + relative(dir, full).split('\\').join('/'));
    }
  };
  walk(dir);
  files.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return sha256(files.map((f) => `${sha256(readFileSync(join(dir, f)))}  ${f}\n`).join(''));
}

/** Must equal LOG_CAP in runner-harness/demo.sh (a test checks this). */
export const LOG_CAP_BYTES = 262_144;

/**
 * The execution profile's command lines: exactly what demo.sh logs as the first line ("+ ...") of each required
 * check in verify mode, with $OUT expanded to /home/node/out (a test reads demo.sh and checks this).
 */
export const EXPECTED_COMMANDS: Readonly<Record<'install' | 'build' | 'test' | 'oracle', string>> = Object.freeze({
  install: 'npm ci --offline --no-audit --no-fund',
  build: 'npm run build',
  test: 'npm test',
  oracle: 'node /harness/css-oracle.mjs /home/node/out/css /harness/expected.json /home/node/out/oracle.json',
});

export interface StepResult {
  readonly name: string;
  readonly exitCode: number;
  readonly seconds: number;
  /** Command line the harness logged as the first line ("+ ..."), or null. */
  readonly command: string | null;
  /** The retained log bytes, exactly as copied from the container (at most LOG_CAP_BYTES). */
  readonly log: Buffer;
  /** sha256 of exactly `log`. Recorded in the container and recomputed on the host. */
  readonly logSha256: string;
  /** Size of the original log in the container. Greater than log.length only when the log was capped. */
  readonly originalLogBytes: number;
  readonly logTruncated: boolean;
}

export type RunStatus = 'passed' | 'check_failed' | 'setup_failure' | 'test_integrity_violation' | 'infra_network' | 'completed';

export interface ContainerRun {
  readonly runId: string;
  readonly phase: RunSpec['phase'];
  readonly mode: string;
  readonly status: RunStatus;
  readonly reason: string;
  readonly failedStep: string | null;
  readonly steps: readonly StepResult[];
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly containerExit: number | null;
  readonly timedOut: boolean;
  /** Image ID Docker reports for the finished container (`docker inspect`), or null if it could not be read. */
  readonly imageId: string | null;
  readonly environment: string;
  readonly outDir: string;
  readonly argv: readonly string[];
}

const MODE_STEPS: Readonly<Record<string, readonly string[]>> = { lock: ['resolve'], cache: ['fill-cache'], verify: ['patch', 'install', 'build', 'test', 'oracle'] };
const MODE_STATUS: Readonly<Record<string, readonly RunStatus[]>> = {
  lock: ['completed', 'infra_network', 'setup_failure'],
  cache: ['completed', 'infra_network', 'setup_failure'],
  verify: ['passed', 'check_failed', 'setup_failure', 'test_integrity_violation'],
};
const CHECKS: readonly string[] = ['install', 'build', 'test', 'oracle'];
const RE = {
  step: /^[a-z][a-z-]{0,31}$/,
  exit: /^(?:0|[1-9][0-9]{0,2})$/,
  seconds: /^[0-9]{1,6}(?:\.[0-9]{1,3})?$/,
  bytes: /^(?:0|[1-9][0-9]{0,11})$/,
  hex64: /^[0-9a-f]{64}$/,
  status: /^[a-z_]{1,40}$/,
} as const;

export interface CompletionFacts {
  /** Exit code of `docker run`, or null if it did not start or report one. */
  readonly containerExit: number | null;
  readonly timedOut: boolean;
  /** Whether `docker cp` of /home/node/out succeeded and the outputs were kept. */
  readonly copied: boolean;
  /** Why outputs were not copied or were discarded (a storage bound), when that was the controller's decision. */
  readonly copyProblem?: string | null;
  /** Whether a patch was supplied (verify mode): the run must then start with a successful patch step. */
  readonly expectPatch: boolean;
  /** Docker's State.OOMKilled for the finished container (host-side). null when it could not be read. */
  readonly oomKilled?: boolean | null;
}

export interface ParsedRun {
  readonly status: RunStatus;
  readonly reason: string;
  readonly failedStep: string | null;
  readonly steps: readonly StepResult[];
  readonly environment: string;
  /** Why the artifacts were rejected. Non-empty only when status is setup_failure for that reason. */
  readonly problems: readonly string[];
}

/** Reads a small text file the harness wrote with a trailing newline. null when absent. */
function textFile(p: string): string | null {
  if (!existsSync(p) || !statSync(p).isFile() || statSync(p).size > 4096) return null;
  return readFileSync(p, 'utf8').replace(/\n$/, '');
}

/**
 * Parses one copied /home/node/out and fails closed. Missing, empty, malformed, duplicate or contradictory artifacts,
 * an incomplete docker run or a failed copy all yield setup_failure with the reason; they never become a pass or an
 * exit code 0. Only well-formed steps are returned (so their retained logs can still be kept for audit).
 */
export function parseRunArtifacts(outDir: string, mode: string, facts: CompletionFacts): ParsedRun {
  const problems: string[] = [];
  const steps: StepResult[] = [];
  const stepsDir = join(outDir, 'steps');
  const allowed = MODE_STEPS[mode] ?? [];
  const field = (file: string, re: RegExp, label: string): string | null => {
    const t = textFile(join(stepsDir, file));
    if (t === null || t === '') problems.push(`${label} is missing or empty`);
    else if (!re.test(t)) problems.push(`${label} is malformed`);
    else return t;
    return null;
  };

  const orderPath = join(stepsDir, 'ORDER');
  let names: string[] = [];
  if (existsSync(orderPath)) {
    const raw = readFileSync(orderPath, 'utf8');
    if (raw === '' || !raw.endsWith('\n')) problems.push('the step list is empty or incomplete');
    else names = raw.slice(0, -1).split('\n');
  }
  const seen = new Set<string>();
  for (const name of names) {
    if (!RE.step.test(name) || !allowed.includes(name)) {
      problems.push(`unexpected step "${name.slice(0, 40)}"`);
      continue;
    }
    if (seen.has(name)) {
      problems.push(`step "${name}" is listed more than once`);
      continue;
    }
    seen.add(name);
    const exit = field(`${name}.exit`, RE.exit, `exit code of "${name}"`);
    const seconds = field(`${name}.seconds`, RE.seconds, `duration of "${name}"`);
    const bytes = field(`${name}.bytes`, RE.bytes, `log size of "${name}"`);
    const digest = field(`${name}.log.sha256`, RE.hex64, `log digest of "${name}"`);
    const logPath = join(stepsDir, `${name}.log`);
    if (!existsSync(logPath)) problems.push(`log of "${name}" is missing`);
    if (exit === null || seconds === null || bytes === null || digest === null || !existsSync(logPath)) continue;
    const code = Number(exit);
    if (code > 255) {
      problems.push(`exit code of "${name}" is out of range`);
      continue;
    }
    const log = readFileSync(logPath);
    const original = Number(bytes);
    if (sha256(log) !== digest) {
      problems.push(`log of "${name}" does not match its recorded digest`);
      continue;
    }
    if (log.length !== Math.min(original, LOG_CAP_BYTES)) {
      problems.push(`log of "${name}" has ${log.length} bytes, expected ${Math.min(original, LOG_CAP_BYTES)}`);
      continue;
    }
    const first = log.subarray(0, Math.min(log.length, 2048)).toString('utf8').split('\n')[0]!;
    steps.push({ name, exitCode: code, seconds: Number(seconds), command: first.startsWith('+ ') ? first.slice(2) : null, log, logSha256: digest, originalLogBytes: original, logTruncated: original > LOG_CAP_BYTES });
  }

  const environment = textFile(join(outDir, 'environment.txt')) ?? '';
  const fail = (reason: string): ParsedRun => ({ status: 'setup_failure', reason, failedStep: null, steps, environment, problems });
  if (facts.timedOut) return fail('The controller wall-time limit was reached.');
  if (facts.containerExit === 137) return fail('The container was killed (exit 137), probably by a resource limit.');
  if (facts.containerExit === null) return fail('docker run did not start or did not report an exit code.');
  if (facts.containerExit !== 0) return fail(`docker run exited with code ${facts.containerExit} before the harness recorded a result.`);
  if (!facts.copied) return fail(facts.copyProblem ?? 'The run outputs could not be copied from the container.');
  // FC-1: a run that reaches a resource limit is a setup failure, never a result. The kernel can kill one process
  // (memory) or refuse a fork (pids) while the container itself exits normally, so check both signals.
  if (facts.oomKilled === true) return fail('A process was killed at the container memory limit (Docker OOMKilled). A run that reaches a limit is not a result.');
  if (facts.oomKilled === null) return fail('Docker did not report whether the container hit its memory limit.');
  const limitsText = textFile(join(outDir, 'limits.txt'));
  const limitFacts = Object.fromEntries((limitsText ?? '').split('\n').map((l) => l.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k, v]));
  if (limitsText === null || !RE.exit.test(limitFacts['oom_kill'] ?? '') || !RE.bytes.test(limitFacts['pids_max'] ?? '')) {
    return fail('The run did not record its memory and process limit counters.');
  }
  if (Number(limitFacts['oom_kill']) > 0) return fail(`The kernel killed ${limitFacts['oom_kill']} process(es) at the memory limit. A run that reaches a limit is not a result.`);
  if (Number(limitFacts['pids_max']) > 0) return fail(`Process creation was refused ${limitFacts['pids_max']} time(s) at the process limit. A run that reaches a limit is not a result.`);

  const statusText = textFile(join(outDir, 'status'));
  const reason = textFile(join(outDir, 'reason'));
  const status = statusText !== null && RE.status.test(statusText) && (MODE_STATUS[mode] ?? []).includes(statusText as RunStatus) ? (statusText as RunStatus) : null;
  if (status === null) problems.push(statusText === null || statusText === '' ? 'the run status is missing' : 'the run status is not one this mode can report');
  if (reason === null || reason.trim() === '' || reason.includes('\n')) problems.push('the run reason is missing or malformed');
  if (problems.length > 0 || status === null || reason === null) return fail(`The run artifacts were rejected: ${problems.slice(0, 4).join('; ')}.`);

  // Consistency between the status, the reason and the recorded steps.
  const last = steps.at(-1);
  const firstFailure = steps.findIndex((s) => s.exitCode !== 0);
  if (firstFailure !== -1 && firstFailure !== steps.length - 1) problems.push(`a step ran after "${steps[firstFailure]!.name}" failed`);
  const order = steps.map((s) => allowed.indexOf(s.name));
  if (!order.every((n, i) => i === 0 || n > order[i - 1]!)) problems.push('the steps are not in the harness order');
  const checks = steps.map((s) => s.name).filter((n) => CHECKS.includes(n));
  if (mode === 'verify') {
    if (!checks.every((n, i) => n === CHECKS[i])) problems.push('a required check is missing before a later one');
    if (facts.expectPatch && steps.length > 0 && steps[0]!.name !== 'patch') problems.push('the patched run has no patch step');
    if (!facts.expectPatch && seen.has('patch')) problems.push('an unpatched run applied a patch');
    // The harness writes "+ <command>" as the first log line of every step. Without it the command is unknown.
    for (const s of steps) if (s.command === null || s.command.trim() === '') problems.push(`the log of "${s.name}" has no command header`);
  }
  if (status === 'passed' && (checks.length !== CHECKS.length || firstFailure !== -1)) problems.push('a passed run needs exactly one exit code 0 for each required check');
  if (status === 'check_failed') {
    if (!CHECKS.includes(reason)) problems.push(`the failed check "${reason.slice(0, 40)}" is not a required check`);
    else if (last === undefined || last.name !== reason) problems.push(`no recorded result for the failed check "${reason}"`);
    else if (last.exitCode === 0) problems.push(`the failed check "${reason}" recorded exit code 0`);
  }
  if (status === 'test_integrity_violation' && !(steps.length === 1 && steps[0]!.name === 'patch' && steps[0]!.exitCode === 0)) problems.push('a test-integrity result must follow exactly one successful patch step');
  if (status === 'completed' && (steps.length !== allowed.length || firstFailure !== -1)) problems.push('a completed acquisition needs its step with exit code 0');
  if (status === 'infra_network' && (last === undefined || last.exitCode === 0)) problems.push('a network failure needs a failed step');
  if (problems.length > 0) return fail(`The run artifacts are inconsistent: ${problems.slice(0, 4).join('; ')}.`);

  // An offline install that needed a package missing from the cache is a provisioning problem, not a project failure.
  if (status === 'check_failed' && reason === 'install' && /ENOTCACHED|only-if-cached|ENOTFOUND|EAI_AGAIN/.test(last!.log.toString('utf8'))) {
    return { status: 'setup_failure', reason: 'The offline install needed a package that was not in the provisioned cache.', failedStep: null, steps, environment, problems };
  }
  return { status, reason, failedStep: status === 'check_failed' ? reason : null, steps, environment, problems };
}

function docker(args: string[], allowFail = false, timeout = 60_000): { ok: boolean; out: string } {
  const r = spawnSync('docker', args, { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) throw new Error(`docker ${args[0]} failed: ${(r.stderr || r.stdout || String(r.error)).slice(0, 300)}`);
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
}

/**
 * The local image ID of the pinned runner reference, as Docker reports it, or null. This is the profile value every
 * container's reported image ID must equal. It is resolved from the pinned digest, never from a tag.
 */
export function pinnedImageId(): string | null {
  const r = docker(['image', 'inspect', '--format', '{{.Id}}', `node@${RUNNER_IMAGE.split('@')[1]}`], true, 20_000);
  return r.ok && /^sha256:[0-9a-f]{64}$/.test(r.out) ? r.out : null;
}

/**
 * Removes the containers and volumes of ABANDONED controllers of one runner data directory: those labelled with
 * that directory's ID and an owner token other than the current owner's. Call it only while holding the data
 * directory's lock, which guarantees that every other owner of that directory is gone. Containers of other data
 * directories, and unlabelled containers, are never touched. Best effort; returns what was removed.
 */
export function sweepRunnerLeftovers(labels: RunLabels): { containers: number; volumes: number; docker: boolean } {
  const ps = docker(['ps', '-a', '--filter', `label=${LABEL_DATADIR}=${labels.dataDirId}`, '--format', `{{.ID}}|{{.Label "${LABEL_OWNER}"}}`], true, 20_000);
  if (!ps.ok) return { containers: 0, volumes: 0, docker: false };
  let containers = 0;
  for (const line of ps.out.split('\n')) {
    const [id, owner] = line.split('|');
    if (id !== undefined && /^[0-9a-f]{12,64}$/.test(id) && owner !== labels.owner && docker(['rm', '-f', id], true, 20_000).ok) containers += 1;
  }
  const vols = docker(['volume', 'ls', '--filter', `label=${LABEL_DATADIR}=${labels.dataDirId}`, '--format', `{{.Name}}|{{.Label "${LABEL_OWNER}"}}`], true, 20_000);
  let volumes = 0;
  for (const line of vols.out.split('\n')) {
    const [name, owner] = line.split('|');
    if (name !== undefined && /^rev-run-[0-9a-f]{24}$/.test(name) && owner !== labels.owner && docker(['volume', 'rm', name], true, 20_000).ok) volumes += 1;
  }
  return { containers, volumes, docker: true };
}

export function dockerStatus(): { available: boolean; detail: string } {
  const info = docker(['info', '--format', '{{.ServerVersion}}'], true, 20_000);
  if (!info.ok) return { available: false, detail: 'The Docker engine is not reachable. Start Docker Desktop and try again.' };
  // `docker image inspect` does not accept tag@digest references, so check by repository@digest.
  const img = docker(['image', 'inspect', '--format', '{{.Id}}', `node@${RUNNER_IMAGE.split('@')[1]}`], true, 20_000);
  if (!img.ok) return { available: false, detail: `The pinned runner image is not present locally (${RUNNER_IMAGE.split('@')[0]}). Pull it with: docker pull ${RUNNER_IMAGE}` };
  return { available: true, detail: `Docker ${info.out}, image ${img.out.slice(0, 19)}` };
}

/** Runs one disposable container and copies its /home/node/out. The container and volume are always removed. */
export async function runContainer(
  workDir: string,
  mode: string,
  phase: RunSpec['phase'],
  mounts: RunSpec['mounts'],
  env: Record<string, string>,
  options: {
    readonly bounds?: StorageBounds;
    readonly freeBytes?: (dir: string) => number;
    /** Ownership labels for the container and its volume, so cleanup only ever touches an abandoned owner's runs. */
    readonly labels?: RunLabels;
  } = {},
): Promise<ContainerRun> {
  const runId = `run_${randomBytes(12).toString('hex')}`;
  const labels: Record<string, string> = options.labels === undefined ? {} : { [LABEL_DATADIR]: options.labels.dataDirId, [LABEL_OWNER]: options.labels.owner };
  const spec: RunSpec = { name: runId.replace('_', '-'), phase, image: RUNNER_IMAGE, mounts, env, script: 'demo.sh', scriptArgs: [mode], labels };
  const args = dockerRunArgs(spec);
  const raw = join(workDir, runId);
  mkdirSync(raw, { recursive: true });
  docker(['volume', 'create', ...Object.entries(labels).flatMap(([k, v]) => ['--label', `${k}=${v}`]), volumeName(spec)]);
  const startedAt = new Date().toISOString();
  let timedOut = false;
  const containerExit = await new Promise<number | null>((done) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'ignore', 'ignore'] });
    const timer = setTimeout(() => {
      timedOut = true;
      docker(['kill', containerName(spec)], true);
    }, WALL_MS[phase]);
    child.on('close', (code) => {
      clearTimeout(timer);
      done(code);
    });
    child.on('error', () => {
      clearTimeout(timer);
      done(null);
    });
  });
  const finishedAt = new Date().toISOString();
  // Extraction budget: the copy is streamed and stopped as soon as it would pass the phase's budget, so at most the
  // budget is written for the archive and at most the budget for the extracted files. The free-space check is a
  // precondition (do not start writing onto a nearly full disk), not a quota.
  const bounds = options.bounds ?? DEFAULT_BOUNDS;
  const budget = phase === 'acquire' ? bounds.maxAcquireOutputBytes : bounds.maxExecuteOutputBytes;
  let copyProblem: string | null = null;
  let copied = false;
  if ((options.freeBytes ?? freeBytes)(raw) < bounds.minFreeBytesForVerification + 2 * budget) {
    copyProblem = 'Less free disk than the verification bound plus the extraction budget; run outputs were not copied.';
  } else {
    const r = await copyOutBounded(dockerCpSource(containerName(spec)), raw, budget);
    copied = r.ok;
    if (!r.ok) copyProblem = r.problem;
  }
  const inspected = docker(['inspect', '--format', '{{.Image}} {{.State.OOMKilled}}', containerName(spec)], true, 20_000);
  const [inspectedImage, inspectedOom] = inspected.ok ? inspected.out.split(' ') : [];
  const imageId = inspectedImage !== undefined && /^sha256:[0-9a-f]{64}$/.test(inspectedImage) ? inspectedImage : null;
  const oomKilled = inspectedOom === 'true' ? true : inspectedOom === 'false' ? false : null;
  docker(['rm', '-f', containerName(spec)], true);
  docker(['volume', 'rm', '-f', volumeName(spec)], true);
  const outDir = join(raw, 'out');
  const parsed = parseRunArtifacts(outDir, mode, { containerExit, timedOut, copied, copyProblem, oomKilled, expectPatch: env['EXPECT_PATCH_DIGEST'] !== undefined });
  return {
    runId, phase, mode, status: parsed.status, reason: parsed.reason, failedStep: parsed.failedStep, steps: parsed.steps, startedAt, finishedAt,
    containerExit, timedOut, imageId, environment: parsed.environment, outDir,
    argv: ['docker', ...args.map((a) => a.split(REPO_ROOT).join('<repo>').split(workDir).join('<work>'))],
  };
}

export { LIMITS, cpSync, rmSync, writeFileSync };
