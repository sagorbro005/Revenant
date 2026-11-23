// Verification runner for the SYNTHETIC fixture revival-sass-demo.
// The host side only runs `docker` with fixed argument arrays (no shell) and never executes fixture code itself.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerName, dockerRunArgs, LIMITS, volumeName } from './docker-args.ts';
import type { RunSpec } from './docker-args.ts';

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

export interface StepResult {
  readonly name: string;
  readonly exitCode: number;
  readonly seconds: number;
  readonly logSha256: string;
  readonly log: string;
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
  readonly environment: string;
  readonly outDir: string;
  readonly argv: readonly string[];
}

function docker(args: string[], allowFail = false, timeout = 60_000): { ok: boolean; out: string } {
  const r = spawnSync('docker', args, { encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) throw new Error(`docker ${args[0]} failed: ${(r.stderr || r.stdout || String(r.error)).slice(0, 300)}`);
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
}

export function dockerStatus(): { available: boolean; detail: string } {
  const info = docker(['info', '--format', '{{.ServerVersion}}'], true, 20_000);
  if (!info.ok) return { available: false, detail: 'The Docker engine is not reachable. Start Docker Desktop and try again.' };
  // `docker image inspect` does not accept tag@digest references, so check by repository@digest.
  const img = docker(['image', 'inspect', '--format', '{{.Id}}', `node@${RUNNER_IMAGE.split('@')[1]}`], true, 20_000);
  if (!img.ok) return { available: false, detail: `The pinned runner image is not present locally (${RUNNER_IMAGE.split('@')[0]}). Pull it with: docker pull ${RUNNER_IMAGE}` };
  return { available: true, detail: `Docker ${info.out}, image ${img.out.slice(0, 19)}` };
}

const read = (p: string): string => (existsSync(p) ? readFileSync(p, 'utf8').trim() : '');

/** Runs one disposable container and copies its /home/node/out. The container and volume are always removed. */
export async function runContainer(workDir: string, mode: string, phase: RunSpec['phase'], mounts: RunSpec['mounts'], env: Record<string, string>): Promise<ContainerRun> {
  const runId = `run_${randomBytes(12).toString('hex')}`;
  const spec: RunSpec = { name: runId.replace('_', '-'), phase, image: RUNNER_IMAGE, mounts, env, script: 'demo.sh', scriptArgs: [mode] };
  const args = dockerRunArgs(spec);
  const raw = join(workDir, runId);
  mkdirSync(raw, { recursive: true });
  docker(['volume', 'create', volumeName(spec)]);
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
  docker(['cp', `${containerName(spec)}:/home/node/out`, raw], true, 120_000);
  docker(['rm', '-f', containerName(spec)], true);
  docker(['volume', 'rm', '-f', volumeName(spec)], true);
  const outDir = join(raw, 'out');
  const order = read(join(outDir, 'steps', 'ORDER')).split('\n').filter(Boolean);
  const steps = order.map((name) => ({
    name,
    exitCode: Number(read(join(outDir, 'steps', `${name}.exit`))),
    seconds: Number(read(join(outDir, 'steps', `${name}.seconds`))),
    logSha256: read(join(outDir, 'steps', `${name}.sha256`)),
    log: read(join(outDir, 'steps', `${name}.log`)),
  }));
  let status = (read(join(outDir, 'status')) || 'setup_failure') as RunStatus;
  let reason = read(join(outDir, 'reason')) || 'The harness recorded no result.';
  if (timedOut) [status, reason] = ['setup_failure', 'The controller wall-time limit was reached.'];
  else if (containerExit === 137) [status, reason] = ['setup_failure', 'The container was killed (exit 137), probably by a resource limit.'];
  const failedStep = status === 'check_failed' ? reason : null;
  // An offline install that needed a package missing from the cache is a provisioning problem, not a project failure.
  if (failedStep === 'install' && /ENOTCACHED|only-if-cached|ENOTFOUND|EAI_AGAIN/.test(steps.find((s) => s.name === 'install')?.log ?? '')) {
    [status, reason] = ['setup_failure', 'The offline install needed a package that was not in the provisioned cache.'];
  }
  return {
    runId, phase, mode, status, reason, failedStep: status === 'check_failed' ? failedStep : null, steps, startedAt, finishedAt,
    containerExit, timedOut, environment: read(join(outDir, 'environment.txt')), outDir,
    argv: ['docker', ...args.map((a) => a.split(REPO_ROOT).join('<repo>').split(workDir).join('<work>'))],
  };
}

export { LIMITS, cpSync, rmSync, writeFileSync };
