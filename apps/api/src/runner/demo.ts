// Controlled repair demo for the SYNTHETIC fixture revival-sass-demo.
// Every result comes from a real container run. Claims come only from the evidence gate.
import { analyzeCollection, compareIdentity, computeContentDigest, observeFailure, runIdentityOf, runLogRecord, summarizeRun, verdictFor } from '@revenant/domain';
import type { Analysis, ClaimResult, ExecutionProfile, IdentityComparison, RunIdentity, RunSummary, SourceRecord, Verdict } from '@revenant/domain';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { EXPECTED_COMMANDS, FIXTURE_DIR, HARNESS_DIR, LOG_CAP_BYTES, PATCH_FILE, RUNNER_IMAGE, dataDirIdOf, dockerStatus, pinnedImageId, runContainer, sha256, sweepRunnerLeftovers, treeDigest } from './runner.ts';
import type { ContainerRun, RunLabels } from './runner.ts';
import { DataDirLock } from './ownership.ts';
import type { LockEnv, LockOwner } from './ownership.ts';
import { DEFAULT_BOUNDS, treeBytes } from '../safeguards.ts';
import type { StorageBounds } from '../safeguards.ts';

export const DEMO_REPOSITORY_ID = 'synthetic:revival-sass-demo';
export const DEMO_LABEL = 'SYNTHETIC FIXTURE: revival-sass-demo was written for this demo and is broken on purpose. It is not a real-world project, and REVENANT did not discover this failure.';
const APP_ROOT = '/home/node/app';

export interface FixtureFile {
  readonly path: string;
  readonly kind: 'source_file' | 'documentation' | 'ci_config' | 'manifest' | 'lockfile' | 'license' | 'other';
  readonly recordId: string;
  readonly sizeBytes: number;
  readonly contentDigest: string;
}

export interface RunView {
  readonly runId: string;
  readonly label: 'before' | 'after';
  readonly status: ContainerRun['status'];
  readonly reason: string;
  readonly failedCheck: string | null;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly steps: ReadonlyArray<RunStepView>;
  readonly environment: Readonly<Record<string, string>>;
  /** Container image ID reported by Docker after the run. */
  readonly imageId: string | null;
  /** Fixture and npm cache digests the harness computed inside the container. */
  readonly fixtureDigest: string | null;
  readonly cacheInputDigest: string | null;
  readonly inputTreeDigest: string | null;
  readonly patchSha256: string | null;
  readonly testsUnchanged: boolean | null;
  readonly oracle: unknown;
  readonly css: Readonly<Record<string, string>>;
}

/** Retained log evidence for one step. `sha256` covers exactly the `bytes` bytes kept on disk at `path`. */
export interface RetainedLog {
  readonly sha256: string;
  readonly bytes: number;
  readonly originalBytes: number;
  /** true: the retained bytes are only the first capBytes bytes of a longer log (capped). */
  readonly truncated: boolean;
  readonly capBytes: number;
  /** Relative to the demo data directory. */
  readonly path: string;
}

export interface RunStepView {
  readonly name: string;
  readonly exitCode: number;
  readonly seconds: number;
  readonly command: string | null;
  readonly log: RetainedLog;
  /** Display only: the last lines of the retained log. Not evidence; the digest is over `log`. */
  readonly logTail: string;
}

/** Records written before log retention (format 1) advertise digests of bytes that were not kept; they are not served. */
export const VERIFICATION_FORMAT = 2;

export interface Verification {
  readonly format: typeof VERIFICATION_FORMAT;
  readonly id: string;
  readonly synthetic: true;
  state: 'running' | 'done';
  phase: 'provisioning' | 'before' | 'after' | 'done';
  readonly startedAt: string;
  finishedAt: string | null;
  error: string | null;
  cache: { digest: string; reused: boolean; runId: string | null } | null;
  before: RunView | null;
  after: RunView | null;
  observedFailure: ClaimResult | null;
  verdict: Verdict | null;
  receipt: Record<string, unknown> | null;
  receiptSha256: string | null;
}

type Runner = typeof runContainer;

export interface DemoServiceOptions {
  readonly dataDir: string;
  /** Replaceable in tests. Must run real containers in production. */
  readonly runner?: Runner;
  readonly docker?: () => { available: boolean; detail: string };
  /** Local image ID of the pinned runner image (the profile value). Replaceable in tests. */
  readonly imageId?: () => string | null;
  /** Storage bounds (retention, cache size). Defaults to DEFAULT_BOUNDS. */
  readonly bounds?: StorageBounds;
  /** Lock settings (stale time, process checks). Replaceable in tests. */
  readonly lock?: LockEnv;
  /** Docker sweep of an abandoned owner's labelled containers and volumes. Defaults to the real one with the real runner. */
  readonly sweepDocker?: (labels: RunLabels) => { containers: number; volumes: number; docker: boolean };
  readonly fixtureDir?: string;
  readonly patchFile?: string;
}

const KIND = (path: string): FixtureFile['kind'] => {
  if (path === 'package.json') return 'manifest';
  if (path === 'package-lock.json') return 'lockfile';
  if (path === 'LICENSE') return 'license';
  if (/^README(\.md)?$/i.test(path)) return 'documentation';
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return 'ci_config';
  if (/\.(?:c?js|mjs|ts)$/.test(path)) return 'source_file';
  return 'other';
};

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) {
        if (!(d === dir && (name === 'node_modules' || name === 'dist'))) walk(full);
      } else out.push(relative(dir, full).split('\\').join('/'));
    }
  };
  walk(dir);
  return out;
}

const parseEnv = (text: string): Record<string, string> =>
  Object.fromEntries(text.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const readIf = (p: string): string | null => (existsSync(p) ? readFileSync(p, 'utf8').trim() : null);
const tail = (s: string, lines = 40): string => s.split('\n').slice(-lines).join('\n');

export class DemoService {
  readonly #o: DemoServiceOptions;
  readonly #fixture: string;
  readonly #patch: string;
  readonly #runner: Runner;
  #current: Verification | null = null;
  #latest: Verification | null = null;
  readonly #bounds: StorageBounds;
  #lock: DataDirLock | null = null;
  /** Work directories of an abandoned earlier owner, removed when this service claimed the data directory. */
  sweptWorkDirs = 0;
  /** Docker leftovers of an abandoned earlier owner removed at claim, or null when no Docker sweep ran. */
  sweptDocker: { containers: number; volumes: number; docker: boolean } | null = null;
  /** The earlier owner whose lock was taken over, if any. */
  recoveredFrom: (LockOwner & { why: string }) | null = null;
  /** Verification records removed by retention since construction. */
  pruned = 0;

  /**
   * Becomes the only controller of this data directory, or refuses. Only after the lock is held are leftovers
   * removed: while it is held no other controller can be working here, so any work directory present, and any
   * container or volume labelled for this directory by another owner, belongs to an owner that is demonstrably gone
   * (its process no longer exists on this host, or it stopped sending heartbeats).
   */
  claim(): { ok: true } | { ok: false; reason: string; owner: LockOwner | null } {
    if (this.#lock !== null && this.#lock.held()) return { ok: true };
    const r = DataDirLock.acquire(this.#o.dataDir, this.#o.lock ?? {});
    if (!r.ok) return { ok: false, reason: r.reason, owner: r.owner };
    this.#lock = r.lock;
    this.recoveredFrom = r.recovered;
    const work = join(this.#o.dataDir, 'work');
    const leftovers = existsSync(work) ? readdirSync(work) : [];
    for (const name of leftovers) rmSync(join(work, name), { recursive: true, force: true });
    this.sweptWorkDirs = leftovers.length;
    // A fake runner (tests) creates no containers, so the real Docker sweep runs only with the real runner.
    const sweep = this.#o.sweepDocker ?? (this.#o.runner === undefined ? sweepRunnerLeftovers : null);
    this.sweptDocker = sweep === null ? null : sweep(this.#labels());
    return { ok: true };
  }

  /** Stops the heartbeat and releases the data directory lock (only if this service still holds it). */
  close(): void {
    this.#lock?.release();
    this.#lock = null;
  }

  #labels(): RunLabels {
    return { dataDirId: dataDirIdOf(this.#o.dataDir), owner: this.#lock!.owner.token };
  }

  constructor(options: DemoServiceOptions) {
    this.#o = options;
    this.#fixture = options.fixtureDir ?? FIXTURE_DIR;
    this.#patch = options.patchFile ?? PATCH_FILE;
    this.#runner = options.runner ?? runContainer;
    this.#bounds = options.bounds ?? DEFAULT_BOUNDS;
    // Construction only reads. Nothing is cleaned up until claim() holds this data directory's lock.
    mkdirSync(join(options.dataDir, 'verifications'), { recursive: true });
    const stored = readdirSync(join(options.dataDir, 'verifications')).filter((f) => f.endsWith('.json')).sort();
    for (const f of stored) {
      try {
        const v = JSON.parse(readFileSync(join(options.dataDir, 'verifications', f), 'utf8')) as Verification;
        if (v.format === VERIFICATION_FORMAT && v.state === 'done' && (this.#latest === null || v.startedAt > this.#latest.startedAt)) this.#latest = v;
      } catch {
        // ignore unreadable files
      }
    }
  }

  /** Fixture snapshot identity: the tree digest, shortened to the 40 hex characters the gate expects for a snapshot. */
  snapshot(): { treeDigest: string; snapshotSha: string } {
    const d = treeDigest(this.#fixture);
    return { treeDigest: d, snapshotSha: d.slice(0, 40) };
  }

  records(snapshotSha: string): { gate: SourceRecord[]; manifest: string | null; files: FixtureFile[] } {
    const gate: SourceRecord[] = [];
    const files: FixtureFile[] = [];
    let manifest: string | null = null;
    for (const path of listFiles(this.#fixture)) {
      const content = readFileSync(join(this.#fixture, path), 'utf8');
      const kind = KIND(path);
      const recordId = `rec_${sha256(`${DEMO_REPOSITORY_ID}\n${snapshotSha}\n${path}`).slice(0, 24)}`;
      const contentDigest = computeContentDigest(content);
      files.push({ path, kind, recordId, sizeBytes: Buffer.byteLength(content), contentDigest });
      if (kind === 'manifest') manifest = content;
      if (kind === 'source_file' || kind === 'documentation' || kind === 'ci_config') {
        gate.push({ id: recordId, repositoryId: DEMO_REPOSITORY_ID, snapshotSha, kind, path, author: null, content, contentDigest });
      }
    }
    return { gate, manifest, files };
  }

  file(path: string): { path: string; content: string; contentDigest: string } | null {
    const allowed = listFiles(this.#fixture);
    if (!allowed.includes(path)) return null;
    const content = readFileSync(join(this.#fixture, path), 'utf8');
    return { path, content, contentDigest: computeContentDigest(content) };
  }

  info() {
    const { treeDigest: digest, snapshotSha } = this.snapshot();
    const { gate, manifest, files } = this.records(snapshotSha);
    const analysis: Analysis = analyzeCollection({
      repositoryId: DEMO_REPOSITORY_ID,
      repositoryFullName: null,
      snapshotSha,
      records: gate,
      manifestText: manifest,
      coverage: { partial: false, description: 'Every file of the synthetic fixture was read.' },
      notCollected: [],
    });
    const patch = readFileSync(this.#patch, 'utf8');
    return {
      label: DEMO_LABEL,
      synthetic: true as const,
      fixture: { name: 'revival-sass-demo', treeDigest: digest, snapshotSha, files },
      image: RUNNER_IMAGE,
      patch: { text: patch, sha256: sha256(readFileSync(this.#patch)) },
      docker: (this.#o.docker ?? dockerStatus)(),
      findings: analysis,
      current: this.#current,
      latest: this.#latest,
    };
  }

  get(id: string): Verification | null {
    if (this.#current?.id === id) return this.#current;
    if (this.#latest?.id === id) return this.#latest;
    const p = join(this.#o.dataDir, 'verifications', `${id}.json`);
    if (!existsSync(p)) return null;
    const v = JSON.parse(readFileSync(p, 'utf8')) as Verification;
    return v.format === VERIFICATION_FORMAT ? v : null;
  }

  /**
   * The retained bytes of one step log, re-hashed on read. `integrity_failed` means the stored bytes no longer match
   * the digest the verification advertises.
   */
  log(id: string, runId: string, step: string): { kind: 'ok'; bytes: Buffer; log: RetainedLog } | { kind: 'not_found' } | { kind: 'integrity_failed'; log: RetainedLog } {
    const v = this.get(id);
    const run = [v?.before, v?.after].find((r) => r?.runId === runId);
    const s = run?.steps.find((x) => x.name === step);
    if (s === undefined) return { kind: 'not_found' };
    const p = join(this.#o.dataDir, s.log.path);
    if (!existsSync(p)) return { kind: 'integrity_failed', log: s.log };
    const bytes = readFileSync(p);
    return sha256(bytes) === s.log.sha256 && bytes.length === s.log.bytes ? { kind: 'ok', bytes, log: s.log } : { kind: 'integrity_failed', log: s.log };
  }

  /** Starts a verification, or returns the one already running (single-flight). */
  start(): { id: string; shared: boolean; unavailable?: string } {
    if (this.#current !== null && this.#current.state === 'running') return { id: this.#current.id, shared: true };
    const claimed = this.claim();
    if (!claimed.ok) return { id: '', shared: false, unavailable: `${claimed.reason} Verifications run only from the controller that owns the data directory.` };
    const docker = (this.#o.docker ?? dockerStatus)();
    if (!docker.available) return { id: '', shared: false, unavailable: docker.detail };
    const v: Verification = {
      format: VERIFICATION_FORMAT,
      id: `ver_${randomBytes(12).toString('hex')}`, synthetic: true, state: 'running', phase: 'provisioning', startedAt: new Date().toISOString(), finishedAt: null,
      error: null, cache: null, before: null, after: null, observedFailure: null, verdict: null, receipt: null, receiptSha256: null,
    };
    this.#current = v;
    void this.#run(v).catch((e: unknown) => {
      v.error = e instanceof Error ? e.message.slice(0, 300) : 'Unexpected error';
      v.verdict = { verdict: 'setup_failure', explanation: `The verification could not run: ${v.error}` };
    }).finally(() => {
      // Failed-run leftovers: the work directory (inputs copies, raw container outputs) is removed on every outcome.
      rmSync(join(this.#o.dataDir, 'work', v.id), { recursive: true, force: true });
      v.state = 'done';
      v.phase = 'done';
      v.finishedAt = new Date().toISOString();
      this.#persist(v);
      this.#latest = v;
      this.pruned += this.#prune();
    });
    return { id: v.id, shared: false };
  }

  /** Waits for the current verification (tests and scripts). */
  async idle(): Promise<void> {
    while (this.#current !== null && this.#current.state === 'running') await new Promise((r) => setTimeout(r, 50));
  }

  #persist(v: Verification): void {
    writeFileSync(join(this.#o.dataDir, 'verifications', `${v.id}.json`), JSON.stringify(v, null, 2) + '\n');
  }

  /**
   * Keeps the newest `maxVerifications` finished records of the current format, with their retained logs, and
   * deletes older ones. Records of other formats (written before log retention) are never touched by the app.
   */
  #prune(): number {
    const dir = join(this.#o.dataDir, 'verifications');
    const kept: Array<{ id: string; startedAt: string }> = [];
    for (const f of readdirSync(dir).filter((n) => /^ver_[0-9a-f]{24}\.json$/.test(n))) {
      try {
        const v = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Partial<Verification>;
        if (v.format === VERIFICATION_FORMAT && v.state === 'done' && typeof v.startedAt === 'string' && v.id === f.slice(0, -5)) kept.push({ id: v.id, startedAt: v.startedAt });
      } catch {
        // unreadable files are left alone
      }
    }
    kept.sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
    const drop = kept.slice(this.#bounds.maxVerifications).filter((r) => r.id !== this.#current?.id && r.id !== this.#latest?.id);
    for (const r of drop) {
      rmSync(join(this.#o.dataDir, 'logs', r.id), { recursive: true, force: true });
      rmSync(join(dir, `${r.id}.json`), { force: true });
    }
    return drop.length;
  }

  async #cache(work: string): Promise<{ dir: string; digest: string; reused: boolean; runId: string | null }> {
    const lock = sha256(readFileSync(join(this.#fixture, 'package-lock.json')));
    const dir = join(this.#o.dataDir, 'cache', lock.slice(0, 24));
    const digestFile = join(dir, 'digest.txt');
    if (existsSync(digestFile) && existsSync(join(dir, 'npm-cache'))) {
      const recorded = readFileSync(digestFile, 'utf8').trim();
      if (treeDigest(join(dir, 'npm-cache')) === recorded) return { dir: join(dir, 'npm-cache'), digest: recorded, reused: true, runId: null };
    }
    // One cache at a time: caches for other lockfile digests are removed before a new one is acquired.
    const root = join(this.#o.dataDir, 'cache');
    if (existsSync(root)) for (const name of readdirSync(root)) rmSync(join(root, name), { recursive: true, force: true });
    const run = await this.#runner(work, 'cache', 'acquire', [{ host: HARNESS_DIR, container: '/harness' }, { host: this.#fixture, container: '/fixture' }], {}, { labels: this.#labels(), bounds: this.#bounds });
    if (run.status !== 'completed') throw new Error(`Dependency acquisition did not complete (${run.status}: ${run.reason}).`);
    const recorded = readIf(join(run.outDir, 'cache.digest'));
    const size = treeBytes(join(run.outDir, 'npm-cache'));
    if (size > this.#bounds.maxCacheBytes) throw new Error(`The acquired npm cache has ${size} bytes, more than the ${this.#bounds.maxCacheBytes}-byte bound. It was not kept.`);
    mkdirSync(dir, { recursive: true });
    cpSync(join(run.outDir, 'npm-cache'), join(dir, 'npm-cache'), { recursive: true });
    const digest = treeDigest(join(dir, 'npm-cache'));
    if (recorded !== digest) throw new Error('The npm cache digest computed on the host does not match the one recorded in the container.');
    writeFileSync(digestFile, digest + '\n');
    return { dir: join(dir, 'npm-cache'), digest, reused: false, runId: run.runId };
  }

  /** Writes each step's retained bytes under logs/<verification>/<run>/ and re-reads them before advertising the digest. */
  #retain(verificationId: string, run: ContainerRun): RunStepView[] {
    const rel = join('logs', verificationId, run.runId);
    mkdirSync(join(this.#o.dataDir, rel), { recursive: true });
    return run.steps.map((s) => {
      const path = `${rel}/${s.name}.log`.split('\\').join('/');
      writeFileSync(join(this.#o.dataDir, path), s.log);
      const stored = readFileSync(join(this.#o.dataDir, path));
      if (sha256(stored) !== s.logSha256 || sha256(s.log) !== s.logSha256) throw new Error(`The retained log of "${s.name}" does not match its digest.`);
      return {
        name: s.name, exitCode: s.exitCode, seconds: s.seconds, command: s.command,
        log: { sha256: s.logSha256, bytes: stored.length, originalBytes: s.originalLogBytes, truncated: s.logTruncated, capBytes: LOG_CAP_BYTES, path },
        logTail: tail(s.log.toString('utf8')),
      };
    });
  }

  async #verifyRun(work: string, verificationId: string, label: 'before' | 'after', cacheDir: string, cacheDigest: string, fixtureDigest: string, patchSha: string): Promise<{ view: RunView; logs: Record<string, string> }> {
    const inputs = join(work, `inputs-${label}`);
    mkdirSync(inputs, { recursive: true });
    cpSync(cacheDir, join(inputs, 'npm-cache'), { recursive: true });
    const env: Record<string, string> = { EXPECT_FIXTURE_DIGEST: fixtureDigest, EXPECT_CACHE_DIGEST: cacheDigest };
    if (label === 'after') {
      cpSync(this.#patch, join(inputs, 'repair.patch'));
      env['EXPECT_PATCH_DIGEST'] = patchSha;
    }
    const run = await this.#runner(work, 'verify', 'execute', [
      { host: HARNESS_DIR, container: '/harness' },
      { host: this.#fixture, container: '/fixture' },
      { host: inputs, container: '/inputs' },
    ], env, { labels: this.#labels(), bounds: this.#bounds });
    const css: Record<string, string> = {};
    const cssDir = join(run.outDir, 'css');
    if (existsSync(cssDir)) for (const f of readdirSync(cssDir)) if (/^[a-z]+\.css$/.test(f)) css[f.slice(0, -4)] = readFileSync(join(cssDir, f), 'utf8');
    const oracleText = readIf(join(run.outDir, 'oracle.json'));
    rmSync(inputs, { recursive: true, force: true });
    const digestIf = (file: string): string | null => {
      const d = readIf(join(run.outDir, file));
      return d !== null && /^[0-9a-f]{64}$/.test(d) ? d : null;
    };
    const view: RunView = {
      runId: run.runId, label, status: run.status, reason: run.reason, failedCheck: run.failedStep, startedAt: run.startedAt, finishedAt: run.finishedAt,
      steps: this.#retain(verificationId, run),
      environment: parseEnv(run.environment),
      imageId: run.imageId,
      fixtureDigest: digestIf('fixture.digest'),
      cacheInputDigest: digestIf('cache-input.digest'),
      inputTreeDigest: readIf(join(run.outDir, 'input-tree.digest')),
      patchSha256: readIf(join(run.outDir, 'patch.sha256')),
      testsUnchanged: label === 'after' ? readIf(join(run.outDir, 'tests-integrity.txt')) === 'unchanged' : null,
      oracle: oracleText === null ? null : JSON.parse(oracleText),
      css,
    };
    return { view, logs: Object.fromEntries(run.steps.map((s) => [s.name, s.log.toString('utf8')])) };
  }

  async #run(v: Verification): Promise<void> {
    const work = join(this.#o.dataDir, 'work', v.id);
    mkdirSync(work, { recursive: true });
    const { treeDigest: fixtureDigest, snapshotSha } = this.snapshot();
    const patchSha = sha256(readFileSync(this.#patch));
    // Resolved before any run: what both containers must report. null fails closed in the comparison.
    const expectedImage = (this.#o.imageId ?? pinnedImageId)();
    const cache = await this.#cache(work);
    v.cache = { digest: cache.digest, reused: cache.reused, runId: cache.runId };
    const profile: ExecutionProfile = { image: expectedImage, fixtureDigest, cacheDigest: cache.digest, commands: EXPECTED_COMMANDS };

    v.phase = 'before';
    const before = await this.#verifyRun(work, v.id, 'before', cache.dir, cache.digest, fixtureDigest, patchSha);
    v.before = before.view;
    if (v.before.status === 'check_failed' && v.before.failedCheck !== null) {
      const step = v.before.steps.find((s) => s.name === v.before!.failedCheck)!;
      const fullLog = before.logs[step.name] ?? '';
      const log = runLogRecord({ runId: v.before.runId, step: step.name, exitCode: step.exitCode, appRoot: APP_ROOT, log: fullLog, repositoryId: DEMO_REPOSITORY_ID, snapshotSha });
      const scope = { repositoryId: DEMO_REPOSITORY_ID, repositoryFullName: null, snapshotSha, subjectModule: 'sass', coverage: { partial: false, description: 'Every file of the synthetic fixture and the failing step log.' } };
      v.observedFailure = observeFailure(scope, this.records(snapshotSha).gate, log);
    }

    v.phase = 'after';
    v.after = (await this.#verifyRun(work, v.id, 'after', cache.dir, cache.digest, fixtureDigest, patchSha)).view;
    const comparison: IdentityComparison = compareIdentity(identity(v.before), identity(v.after), profile);
    v.verdict = verdictFor(summary(v.before), summary(v.after), comparison);
    const body = {
      kind: 'revenant-verification-receipt',
      version: 3,
      synthetic: true,
      subject: 'revival-sass-demo (SYNTHETIC FIXTURE, broken on purpose; not a discovered real-world failure)',
      verificationId: v.id,
      image: RUNNER_IMAGE,
      fixtureTreeDigest: fixtureDigest,
      lockfileSha256: sha256(readFileSync(join(this.#fixture, 'package-lock.json'))),
      npmCacheDigest: cache.digest,
      patchSha256: patchSha,
      requiredChecks: ['npm ci --offline', 'npm run build', 'npm test', 'REVENANT CSS oracle'],
      isolation: 'network none; uid 1000; read-only root; all capabilities dropped; no-new-privileges; 2 CPUs; 2 GiB; 512 processes; read-only bind mounts only',
      logRetention: {
        capBytesPerLog: LOG_CAP_BYTES,
        digest: 'sha256 of exactly the retained bytes stored at each step log path (relative to the demo data directory)',
        truncated: 'true means the retained bytes are only the first capBytesPerLog bytes of a longer log (capped); originalBytes is the size of the full log, which was not kept',
      },
      executionProfile: profile,
      identityComparison: comparison,
      before: runReceipt(v.before),
      after: runReceipt(v.after),
      verdict: v.verdict,
      createdAt: new Date().toISOString(),
    };
    v.receipt = body;
    v.receiptSha256 = sha256(JSON.stringify(body));
  }
}

const summary = (r: RunView): RunSummary => summarizeRun(r);

/** Only values the controller or harness recorded for this run (shared mapping in the domain package). */
const identity = (r: RunView): RunIdentity => runIdentityOf(r);

function runReceipt(r: RunView) {
  return {
    runId: r.runId, status: r.status, failedCheck: r.failedCheck, startedAt: r.startedAt, finishedAt: r.finishedAt,
    imageId: r.imageId, node: r.environment['node'] ?? null, network: r.environment['net'] ?? null,
    fixtureDigest: r.fixtureDigest, cacheInputDigest: r.cacheInputDigest, inputTreeDigest: r.inputTreeDigest, patchSha256: r.patchSha256,
    testsUnchanged: r.testsUnchanged,
    steps: r.steps.map((s) => ({ name: s.name, command: s.command, exitCode: s.exitCode, seconds: s.seconds, log: s.log })),
  };
}
