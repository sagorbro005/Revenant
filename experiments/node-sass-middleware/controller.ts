// Host controller for the milestone 1.5 feasibility experiment.
// It only runs `docker` with fixed argument arrays (no shell) and never executes repository files on the host.
// Usage (from this directory):
//   node controller.ts preflight
//   node controller.ts acquire-before
//   node controller.ts run <runId> <historical|before|after>
//   node controller.ts stage-after <patchFile>
//   node controller.ts acquire-after
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { containerName, dockerRunArgs, LIMITS, volumeName } from './docker-args.ts';
import type { RunSpec } from './docker-args.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const HARNESS = join(HERE, 'harness');
const WORK = join(HERE, 'work');
const RUNS = join(HERE, 'runs');
export const IMAGES = {
  node24: 'node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496',
  node20: 'node:20.20.2-bookworm@sha256:8f693eaa7e0a8e71560c9a82b55fd54c2ae920a2ba5d2cde28bac7d1c01c9ba5',
} as const;
const WALL_LIMIT_MS = { acquire: 30 * 60_000, execute: 45 * 60_000 } as const;
const LARGE = new Set(['source.tar', 'npm-cache.tar', 'linux-x64-115_binding.node']);

function docker(args: string[], allowFail = false): string {
  const r = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) throw new Error(`docker ${args[0]} failed: ${(r.stderr || r.stdout).slice(0, 500)}`);
  return (r.stdout ?? '').trim();
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function writeSums(dir: string): void {
  const lines = readdirSync(dir).filter((f) => f !== 'SHA256SUMS').sort().map((f) => `${sha256File(join(dir, f))}  ${f}`);
  writeFileSync(join(dir, 'SHA256SUMS'), lines.join('\n') + '\n');
}

function platformDigest(image: string): string {
  const local = docker(['image', 'inspect', '--format', '{{json .RepoDigests}} {{.Id}}', image], true);
  return local;
}

interface RunResult {
  readonly runId: string;
  readonly outDir: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly args: string[];
}

async function runContainer(runId: string, spec: RunSpec): Promise<RunResult> {
  const args = dockerRunArgs(spec);
  const raw = join(WORK, 'raw', runId);
  if (existsSync(raw)) throw new Error(`raw output for ${runId} already exists; run IDs are single-use`);
  mkdirSync(raw, { recursive: true });
  docker(['volume', 'create', volumeName(spec)]);
  const startedAt = new Date().toISOString();
  let timedOut = false;
  const exitCode: number | null = await new Promise((done) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const keep = (d: Buffer) => { tail = (tail + d.toString('utf8')).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => {
      timedOut = true;
      docker(['kill', containerName(spec)], true);
    }, WALL_LIMIT_MS[spec.phase]);
    child.on('close', (code) => {
      clearTimeout(timer);
      writeFileSync(join(raw, 'docker-run-output.txt'), tail);
      done(code);
    });
  });
  const finishedAt = new Date().toISOString();
  docker(['cp', `${containerName(spec)}:/home/node/out`, raw], true);
  docker(['rm', '-f', containerName(spec)], true);
  docker(['volume', 'rm', '-f', volumeName(spec)], true);
  return { runId, outDir: join(raw, 'out'), exitCode, timedOut, startedAt, finishedAt, args };
}

function readIf(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : null;
}

function steps(outDir: string) {
  const order = (readIf(join(outDir, 'steps', 'ORDER')) ?? '').split('\n').filter(Boolean);
  return order.map((name) => ({
    name,
    exit: Number(readIf(join(outDir, 'steps', `${name}.exit`))),
    seconds: Number(readIf(join(outDir, 'steps', `${name}.time`))),
    logSha256: readIf(join(outDir, 'steps', `${name}.sha256`)),
  }));
}

/** FE-6 classification from step results and fixed log patterns. */
export function classify(outDir: string, result: Pick<RunResult, 'exitCode' | 'timedOut'>) {
  const stopped = readIf(join(outDir, 'stopped_category'));
  const reason = readIf(join(outDir, 'stopped_reason'));
  const log = (n: string) => readIf(join(outDir, 'steps', `${n}.log`)) ?? '';
  const signature: string[] = [];
  const grab = (text: string, re: RegExp, max = 6) => {
    for (const line of text.split('\n')) if (re.test(line) && signature.length < max) signature.push(line.trim().slice(0, 240));
  };
  if (result.timedOut) return { category: 'infra_runner', setupFailure: true, reason: 'controller wall-time limit', signature };
  if (result.exitCode === 137) return { category: 'infra_runner', setupFailure: true, reason: 'container killed (137)', signature };
  if (stopped === null) return { category: 'infra_runner', setupFailure: true, reason: 'harness did not record a result', signature };
  if (stopped === 'setup_failure' || stopped === 'infra_network') return { category: stopped === 'infra_network' ? 'infra_network' : 'setup_failure', setupFailure: true, reason, signature };
  if (stopped === 'test_integrity_violation') return { category: 'test_integrity_violation', setupFailure: false, reason, signature };
  if (stopped === 'install_failed') {
    const install = log('install');
    if (/Killed|out of memory|ENOMEM|signal SIGKILL/i.test(install)) return { category: 'infra_runner', setupFailure: true, reason: 'install killed by a limit', signature };
    if (/not found: (python|make|g\+\+)|gyp ERR! find Python|command not found/i.test(install)) {
      grab(install, /not found|find Python|command not found/i);
      return { category: 'toolchain_missing', setupFailure: true, reason, signature };
    }
    if (/EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ENETUNREACH|ECONNREFUSED|ENOCACHE|cache mode is 'only-if-cached'/i.test(install) && !/gyp ERR!|error:/i.test(install)) {
      grab(install, /EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ENETUNREACH|ENOCACHE|only-if-cached/i);
      return { category: 'setup_failure', setupFailure: true, reason: 'offline install needed an input that was not provisioned', signature };
    }
    if (/gyp ERR!|make: \*\*\*|error: /.test(install)) {
      grab(install, /(\berror:|gyp ERR! (stack|build error|not ok)|make: \*\*\*)/, 10);
      return { category: 'dependency_build_incompatible', setupFailure: false, reason, signature };
    }
    grab(install, /ERR!|error/i);
    return { category: 'unclassified', setupFailure: false, reason, signature };
  }
  // All steps ran. Evaluate required checks.
  const st = Object.fromEntries(steps(outDir).map((s) => [s.name, s.exit]));
  const testLog = log('test');
  const passing = Number(/(\d+) passing/.exec(testLog)?.[1] ?? NaN);
  const failing = Number(/(\d+) failing/.exec(testLog)?.[1] ?? 0);
  const pending = Number(/(\d+) pending/.exec(testLog)?.[1] ?? 0);
  if (st['test'] !== 0 || failing > 0) {
    grab(testLog, /^\s+\d+\) |Error:|AssertionError|Timeout/, 10);
    if (/Node Sass does not yet support|ERR_DLOPEN_FAILED|Cannot find module/.test(testLog)) return { category: 'runtime_incompatible', setupFailure: false, reason: 'tests could not load a dependency', signature, tests: { passing, failing, pending } };
    return { category: 'test_failure', setupFailure: false, reason: `npm test exit ${st['test']}`, signature, tests: { passing, failing, pending } };
  }
  return { category: 'ran', setupFailure: false, reason: 'all steps ran', signature, tests: { passing, failing, pending }, lintExit: st['lint'], cssExit: st['css'] };
}

/** Copies committed evidence (small files) from the raw output to runs/<runId>. */
function keepEvidence(runId: string, outDir: string): string {
  const dest = join(RUNS, runId);
  mkdirSync(dest, { recursive: true });
  if (!existsSync(outDir)) return dest;
  cpSync(outDir, dest, {
    recursive: true,
    filter: (src) => {
      const name = src.split(/[\\/]/).pop() ?? '';
      if (LARGE.has(name)) return false;
      if (statSync(src).isFile() && statSync(src).size > 1_200_000) return false;
      return true;
    },
  });
  return dest;
}

function writeManifest(runId: string, purpose: string, spec: RunSpec, r: RunResult, extra: Record<string, unknown> = {}): void {
  const dest = keepEvidence(runId, r.outDir);
  const cls = spec.phase === 'execute' && spec.script === 'execute.sh' ? classify(r.outDir, r) : { category: readIf(join(r.outDir, 'stopped_category')), reason: readIf(join(r.outDir, 'stopped_reason')) };
  const redact = (a: string) => a.replace(HARNESS, '<experiment>/harness').replace(WORK, '<experiment>/work');
  const manifest = {
    runId,
    purpose,
    phase: spec.phase,
    image: spec.image,
    imageLocal: platformDigest(spec.image),
    host: { platform: process.platform, docker: docker(['version', '--format', '{{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}} {{.Server.KernelVersion}}'], true) },
    limits: { ...LIMITS, wallMs: WALL_LIMIT_MS[spec.phase] },
    argv: ['docker', ...r.args.map(redact)],
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    containerExit: r.exitCode,
    timedOut: r.timedOut,
    inputs: spec.inputsDir === null ? null : readIf(join(spec.inputsDir, 'SHA256SUMS')),
    patchSha256: readIf(join(r.outDir, 'patch.sha256')),
    lockfileSha256: readIf(join(r.outDir, 'lockfile.sha256')),
    steps: steps(r.outDir),
    classification: cls,
    environment: readIf(join(r.outDir, 'environment.txt')),
    ...extra,
  };
  writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(JSON.stringify({ runId, exit: r.exitCode, timedOut: r.timedOut, classification: cls, steps: manifest.steps }, null, 2));
}

function spec(name: string, phase: RunSpec['phase'], image: string, script: string, scriptArgs: string[], inputsDir: string | null, env: Record<string, string> = {}): RunSpec {
  return { name, phase, image, harnessDir: HARNESS, inputsDir, env, script, scriptArgs };
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  mkdirSync(WORK, { recursive: true });
  if (cmd === 'preflight') {
    for (const [key, image] of Object.entries(IMAGES)) {
      docker(['pull', '--quiet', '--platform', 'linux/amd64', image]);
      const s = spec(`preflight-${key}`, 'execute', image, 'preflight.sh', [], null);
      const r = await runContainer(`preflight-${key}`, s);
      writeManifest(`preflight-${key}`, `toolchain and header check for ${key}`, s, r);
    }
    return;
  }
  if (cmd === 'acquire-before') {
    const s = spec('a1', 'acquire', IMAGES.node24, 'acquire.sh', ['before'], null);
    const r = await runContainer('a1', s);
    writeManifest('a1', 'acquisition: pinned source, lock-before, npm cache, Node 20 binding (scripts disabled)', s, r);
    if (readIf(join(r.outDir, 'stopped_category')) !== 'completed') return;
    const before = join(WORK, 'inputs', 'before');
    const historical = join(WORK, 'inputs', 'historical');
    for (const d of [before, historical]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }
    for (const f of ['source.tar', 'package-lock.json', 'npm-cache.tar']) {
      cpSync(join(r.outDir, f), join(before, f));
      cpSync(join(r.outDir, f), join(historical, f));
    }
    cpSync(join(r.outDir, 'linux-x64-115_binding.node'), join(historical, 'linux-x64-115_binding.node'));
    writeSums(before);
    writeSums(historical);
    return;
  }
  if (cmd === 'run') {
    const [runId, label] = rest;
    if (runId === undefined || !['historical', 'before', 'after'].includes(label ?? '')) throw new Error('usage: run <runId> historical|before|after');
    const inputs = join(WORK, 'inputs', label!);
    if (!existsSync(join(inputs, 'SHA256SUMS'))) throw new Error(`inputs for ${label} are not staged`);
    const image = label === 'historical' ? IMAGES.node20 : IMAGES.node24;
    const env: Record<string, string> = { npm_config_nodedir: '/usr/local' };
    if (label === 'historical') env['SASS_BINARY_PATH'] = '/inputs/linux-x64-115_binding.node';
    const s = spec(runId, 'execute', image, 'execute.sh', [label!], inputs, env);
    const r = await runContainer(runId, s);
    writeManifest(runId, `execution: ${label}`, s, r);
    return;
  }
  if (cmd === 'stage-after') {
    const [patch] = rest;
    if (patch === undefined) throw new Error('usage: stage-after <patchFile>');
    const staging = join(WORK, 'inputs', 'after-staging');
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging, { recursive: true });
    for (const f of ['source.tar', 'package-lock.json', 'npm-cache.tar']) cpSync(join(WORK, 'inputs', 'before', f), join(staging, f));
    cpSync(resolve(patch), join(staging, 'repair.patch'));
    writeSums(staging);
    console.log(`staged; patch sha256 ${sha256File(join(staging, 'repair.patch'))}`);
    return;
  }
  if (cmd === 'acquire-after') {
    const staging = join(WORK, 'inputs', 'after-staging');
    const s = spec('a2', 'acquire', IMAGES.node24, 'acquire.sh', ['after'], staging);
    const r = await runContainer('a2', s);
    writeManifest('a2', 'acquisition: lock-after derived from lock-before, npm cache for the patched tree (scripts disabled)', s, r);
    if (readIf(join(r.outDir, 'stopped_category')) !== 'completed') return;
    const after = join(WORK, 'inputs', 'after');
    rmSync(after, { recursive: true, force: true });
    mkdirSync(after, { recursive: true });
    for (const f of ['source.tar', 'package-lock.json', 'npm-cache.tar', 'repair.patch']) cpSync(join(r.outDir, f), join(after, f));
    writeSums(after);
    return;
  }
  console.error('usage: node controller.ts preflight | acquire-before | run <id> <label> | stage-after <patch> | acquire-after');
  process.exitCode = 2;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
export { relative };
