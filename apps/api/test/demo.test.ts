// Demo API with a SCRIPTED FAKE runner (test-only; no containers). Real runs are covered by scripts/verify-demo.ts.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VerificationSchema } from '@revenant/contracts';
import { DemoService } from '../src/runner/demo.ts';
import type { ContainerRun } from '../src/runner/runner.ts';
import { EXPECTED_COMMANDS, sha256, treeDigest } from '../src/runner/runner.ts';
import { createApp } from '../src/http/server.ts';
import { fixedSource, makeService, memoryDb } from './support/helpers.ts';
import { tempDir } from './support/replay.ts';
import { SyntheticGitHub } from './support/synthetic-github.ts';

const BEFORE_LOG = [
  '+ npm run build', '', '> revival-sass-demo@1.0.0 build', '> node scripts/build-theme.js', '',
  'TypeError: util.isString is not a function', '    at buildTheme (/home/node/app/scripts/build-theme.js:9:13)', '',
].join('\n');

type Behaviour = {
  before: 'fail_build' | 'pass' | 'setup'; after: 'pass' | 'fail_test' | 'setup'; cache?: 'ok' | 'fail'; capInstall?: boolean;
  /** Image ID the patched container reports; null = docker inspect failed. */
  afterImage?: string | null;
  /** The patched run's fixture.digest file. */
  afterFixtureDigest?: 'missing' | 'malformed';
  /** The patched run's cache-input.digest file. */
  afterCacheDigest?: 'missing' | 'malformed';
  /** A step of the patched run whose log has no "+ command" header. */
  afterNoCommand?: string;
  /** The profile image (pinned image ID); null = it could not be resolved. */
  expectedImage?: string | null;
};
const IMAGE = 'sha256:' + '7'.repeat(64);
const COMMANDS: Record<string, string> = { ...EXPECTED_COMMANDS, 'fill-cache': 'npm ci --ignore-scripts' };

function fakeRunner(b: Behaviour, calls: string[], hold: { promise: Promise<void> | null }) {
  let n = 0;
  return async (work: string, mode: string, phase: 'acquire' | 'execute', mounts: ReadonlyArray<{ host: string; container: string }>, env: Record<string, string>): Promise<ContainerRun> => {
    if (hold.promise !== null) await hold.promise;
    n += 1;
    const runId = `run_${String(n).padStart(24, '0')}`;
    const out = join(work, runId, 'out');
    mkdirSync(join(out, 'steps'), { recursive: true });
    const after = mounts.some((m) => m.container === '/inputs') && env['EXPECT_PATCH_DIGEST'] !== undefined;
    calls.push(`${mode}:${phase}:${after ? 'after' : mode === 'verify' ? 'before' : 'cache'}`);
    const base = {
      runId, phase, mode, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), containerExit: 0, timedOut: false,
      imageId: after && b.afterImage !== undefined ? b.afterImage : IMAGE, environment: 'node=v24.22.3\nnet=lo \nuid=1000', outDir: out, argv: [],
    };
    const step = (name: string, exitCode: number, text = after && b.afterNoCommand === name ? `${name} output without a header\n` : `+ ${COMMANDS[name] ?? name}\n`) => {
      const log = Buffer.from(text, 'utf8');
      const capped = name === 'install' && b.capInstall === true;
      return { name, exitCode, seconds: 0.1, command: text.startsWith('+ ') ? text.split('\n')[0]!.slice(2) : null, log, logSha256: sha256(log), originalLogBytes: capped ? log.length + 5000 : log.length, logTruncated: capped };
    };
    if (mode === 'cache') {
      if (b.cache === 'fail') return { ...base, status: 'infra_network', reason: 'npm ci (cache fill) failed', failedStep: null, steps: [step('fill-cache', 1)] };
      mkdirSync(join(out, 'npm-cache', '_cacache'), { recursive: true });
      writeFileSync(join(out, 'npm-cache', '_cacache', 'index'), 'fake cache');
      writeFileSync(join(out, 'cache.digest'), treeDigest(join(out, 'npm-cache')));
      return { ...base, status: 'completed', reason: 'cache filled', failedStep: null, steps: [step('fill-cache', 0)] };
    }
    const which = after ? b.after : b.before;
    if (which === 'setup') return { ...base, status: 'setup_failure', reason: 'npm cache digest does not match', failedStep: null, steps: [] };
    writeFileSync(join(out, 'input-tree.digest'), 'e'.repeat(64));
    const digestFile = (file: string, value: string, mode: 'missing' | 'malformed' | undefined) => {
      if (mode !== 'missing') writeFileSync(join(out, file), mode === 'malformed' ? value.slice(0, 20) + 'XYZ\n' : value + '\n');
    };
    digestFile('fixture.digest', env['EXPECT_FIXTURE_DIGEST']!, after ? b.afterFixtureDigest : undefined);
    digestFile('cache-input.digest', env['EXPECT_CACHE_DIGEST']!, after ? b.afterCacheDigest : undefined);
    writeFileSync(join(out, 'patch.sha256'), after ? env['EXPECT_PATCH_DIGEST']! : 'none');
    if (after) writeFileSync(join(out, 'tests-integrity.txt'), 'unchanged');
    if (which === 'fail_build') return { ...base, status: 'check_failed', reason: 'build', failedStep: 'build', steps: [step('install', 0), step('build', 1, BEFORE_LOG)] };
    if (which === 'fail_test') return { ...base, status: 'check_failed', reason: 'test', failedStep: 'test', steps: [step('install', 0), step('build', 0), step('test', 1)] };
    mkdirSync(join(out, 'css'), { recursive: true });
    writeFileSync(join(out, 'css', 'ember.css'), '.swatch {\n  background-color: #c2410c;\n}\n');
    writeFileSync(join(out, 'css', 'moss.css'), '.swatch {\n  background-color: #4d7c0f;\n}\n');
    writeFileSync(join(out, 'oracle.json'), JSON.stringify({ ok: true, distinct: true, themes: {} }));
    return { ...base, status: 'passed', reason: 'all required checks passed', failedStep: null, steps: [step('install', 0), step('build', 0), step('test', 0), step('oracle', 0)] };
  };
}

function setup(b: Behaviour, docker = { available: true, detail: 'fake docker' }) {
  const calls: string[] = [];
  const hold: { promise: Promise<void> | null } = { promise: null };
  const dataDir = tempDir('revenant-demo-');
  const demo = new DemoService({ dataDir, runner: fakeRunner(b, calls, hold), docker: () => docker, imageId: () => (b.expectedImage === undefined ? IMAGE : b.expectedImage) });
  const db = memoryDb();
  const app = createApp({ db, service: makeService(db, fixedSource(new SyntheticGitHub())), demo, webDist: null });
  return { demo, app, calls, hold, dataDir };
}

describe('Controlled repair demo API (fake runner)', () => {
  it('describes the SYNTHETIC fixture, its gate findings, the patch and its digest', async () => {
    const { app } = setup({ before: 'fail_build', after: 'pass' });
    const info = (await app.inject({ method: 'GET', url: '/api/demo' })).json();
    assert.equal(info.synthetic, true);
    assert.match(info.label, /SYNTHETIC FIXTURE.*not a real-world project.*did not discover/);
    assert.match(info.patch.sha256, /^[0-9a-f]{64}$/);
    assert.match(info.patch.text, /-  if \(!util\.isString\(name\)\) \{/);
    const kinds = info.findings.findings.map((f: { status: string; kind: string }) => `${f.status}:${f.kind}`);
    assert.ok(kinds.includes('INFERRED:runtime_mismatch'), JSON.stringify(kinds));
    assert.ok(kinds.includes('STATED:module_import'));
    const runtime = info.findings.findings.find((f: { kind: string }) => f.kind === 'runtime_mismatch');
    assert.deepEqual(runtime.citations.map((c: { path: string; url: string | null }) => [c.path, c.url]), [['README.md', null], ['.github/workflows/ci.yml', null]]);
    assert.ok(info.fixture.files.some((f: { path: string }) => f.path === 'scripts/build-theme.js'));
  });

  it('runs before, then after, publishes the observed failure through the gate, and reports restored with a receipt', async () => {
    const { app, demo, calls, hold } = setup({ before: 'fail_build', after: 'pass' });
    let release!: () => void;
    hold.promise = new Promise<void>((r) => { release = r; });
    const start = await app.inject({ method: 'POST', url: '/api/demo/verifications' });
    assert.equal(start.statusCode, 202);
    const id = start.json().verificationId as string;
    const again = await app.inject({ method: 'POST', url: '/api/demo/verifications' });
    assert.equal(again.json().verificationId, id, 'single-flight');
    assert.equal(again.json().shared, true);
    hold.promise = null;
    release();
    await demo.idle();
    assert.deepEqual(calls, ['cache:acquire:cache', 'verify:execute:before', 'verify:execute:after']);
    const v = (await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}` })).json();
    assert.equal(v.verdict.verdict, 'restored');
    assert.equal(v.observedFailure.status, 'STATED');
    assert.equal(v.observedFailure.origin, 'measured_run');
    assert.deepEqual(v.observedFailure.citations.map((c: { sourceKind: string; path: string; startLine: number }) => [c.sourceKind, c.startLine]), [['run_log', 10], ['source_file', 9]]);
    assert.equal(v.after.testsUnchanged, true);
    const receipt = await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/receipt` });
    assert.match(receipt.headers['content-disposition'] as string, /attachment; filename="revenant-receipt-ver_/);
    const body = receipt.json();
    assert.equal(body.receipt.synthetic, true);
    assert.match(body.receipt.subject, /SYNTHETIC FIXTURE/);
    assert.equal(body.receipt.verdict.verdict, 'restored');
    assert.match(body.receiptSha256, /^[0-9a-f]{64}$/);
  });

  it('a second verification reuses the cache only when its digest still matches', async () => {
    const { demo, calls } = setup({ before: 'fail_build', after: 'pass' });
    demo.start();
    await demo.idle();
    demo.start();
    await demo.idle();
    assert.equal(calls.filter((c) => c.startsWith('cache')).length, 1);
  });

  it('never reports restored when the before-run passed, the after-run failed, or anything was a setup failure', async () => {
    for (const [b, expected] of [
      [{ before: 'pass', after: 'pass' }, 'not_reproduced'],
      [{ before: 'fail_build', after: 'fail_test' }, 'still_failing'],
      [{ before: 'setup', after: 'pass' }, 'setup_failure'],
      [{ before: 'fail_build', after: 'setup' }, 'setup_failure'],
    ] as const) {
      const { demo } = setup(b as Behaviour);
      const { id } = demo.start();
      await demo.idle();
      assert.equal(demo.get(id)!.verdict!.verdict, expected, JSON.stringify(b));
    }
  });

  it('a failed dependency acquisition is a setup failure, and no execution runs', async () => {
    const { demo, calls } = setup({ before: 'fail_build', after: 'pass', cache: 'fail' });
    const { id } = demo.start();
    await demo.idle();
    const v = demo.get(id)!;
    assert.equal(v.verdict!.verdict, 'setup_failure');
    assert.match(v.error ?? '', /acquisition did not complete/);
    assert.deepEqual(calls, ['cache:acquire:cache']);
  });

  it('refuses to start without Docker and says why', async () => {
    const { app, calls } = setup({ before: 'fail_build', after: 'pass' }, { available: false, detail: 'The Docker engine is not reachable.' });
    const res = await app.inject({ method: 'POST', url: '/api/demo/verifications' });
    assert.equal(res.statusCode, 503);
    assert.equal(res.json().error.code, 'runner_unavailable');
    assert.deepEqual(calls, []);
  });

  it('serves only fixture files, and validates IDs', async () => {
    const { app } = setup({ before: 'fail_build', after: 'pass' });
    const ok = await app.inject({ method: 'GET', url: '/api/demo/files?path=scripts/build-theme.js' });
    assert.equal(ok.statusCode, 200);
    assert.match(ok.json().content, /util\.isString/);
    for (const p of ['../package.json', '/etc/passwd', 'scripts/../../README.md', 'node_modules/x', 'C:\\Windows']) {
      assert.equal((await app.inject({ method: 'GET', url: `/api/demo/files?path=${encodeURIComponent(p)}` })).statusCode, 404, p);
    }
    assert.equal((await app.inject({ method: 'GET', url: '/api/demo/verifications/nope' })).statusCode, 400);
    assert.equal((await app.inject({ method: 'GET', url: `/api/demo/verifications/ver_${'0'.repeat(24)}` })).statusCode, 404);
  });

  it('retains the exact bytes behind every advertised log digest and serves them, re-hashed, separately from the UI tail', async () => {
    const { app, demo, dataDir } = setup({ before: 'fail_build', after: 'pass' });
    const { id } = demo.start();
    await demo.idle();
    const v = demo.get(id)!;
    const build = v.before!.steps.find((s) => s.name === 'build')!;
    assert.equal(build.log.sha256, sha256(Buffer.from(BEFORE_LOG)));
    assert.equal(build.log.bytes, Buffer.byteLength(BEFORE_LOG));
    assert.equal(build.log.truncated, false);
    assert.equal(build.command, 'npm run build');
    assert.equal(readFileSync(join(dataDir, build.log.path), 'utf8'), BEFORE_LOG, 'stored bytes are the full retained log, not the tail');
    const res = await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/logs/${v.before!.runId}/build` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body, BEFORE_LOG);
    assert.equal(sha256(res.rawPayload), build.log.sha256);
    assert.equal(res.headers['x-content-sha256'], build.log.sha256);
    assert.equal(res.headers['x-log-truncated'], 'false');
    assert.match(res.headers['content-type'] as string, /^text\/plain/);
    // Every step of both runs is retrievable and matches its digest.
    for (const r of [v.before!, v.after!]) {
      for (const s of r.steps) {
        const got = await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/logs/${r.runId}/${s.name}` });
        assert.equal(sha256(got.rawPayload), s.log.sha256, `${r.label}:${s.name}`);
      }
    }
    const receipt = (await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/receipt` })).json().receipt;
    assert.equal(receipt.version, 3);
    assert.equal(receipt.logRetention.capBytesPerLog, 262144);
    assert.deepEqual(receipt.before.steps.find((s: { name: string }) => s.name === 'build').log, build.log);
  });

  it('labels a capped log as truncated with its original size, and hashes only the retained bytes', async () => {
    const { demo } = setup({ before: 'fail_build', after: 'pass', capInstall: true });
    const { id } = demo.start();
    await demo.idle();
    const install = demo.get(id)!.before!.steps.find((s) => s.name === 'install')!;
    assert.equal(install.log.truncated, true);
    assert.equal(install.log.originalBytes, install.log.bytes + 5000);
    assert.equal(install.log.sha256, sha256(Buffer.from('+ npm ci --offline --no-audit --no-fund\n')));
  });

  it('refuses to serve stored log bytes that were changed or removed after the run', async () => {
    const { app, demo, dataDir } = setup({ before: 'fail_build', after: 'pass' });
    const { id } = demo.start();
    await demo.idle();
    const v = demo.get(id)!;
    const build = v.before!.steps.find((s) => s.name === 'build')!;
    writeFileSync(join(dataDir, build.log.path), BEFORE_LOG.replace('util.isString', 'util.isNumber'));
    const res = await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/logs/${v.before!.runId}/build` });
    assert.equal(res.statusCode, 500);
    assert.equal(res.json().error.code, 'log_integrity_failed');
    rmSync(join(dataDir, build.log.path));
    assert.equal((await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/logs/${v.before!.runId}/build` })).json().error.code, 'log_integrity_failed');
    assert.equal((await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/logs/${v.before!.runId}/oracle` })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: `/api/demo/verifications/${id}/logs/${v.before!.runId}/..%2Fx` })).statusCode, 400);
  });

  const runWith = async (b: Behaviour) => {
    const s = setup(b);
    const { id } = s.demo.start();
    await s.demo.idle();
    return s.demo.get(id)!;
  };

  it('normal early baseline failure: restored, with test and oracle listed as not reached, and the profile in the receipt', async () => {
    const v = await runWith({ before: 'fail_build', after: 'pass' });
    assert.equal(v.verdict!.verdict, 'restored');
    assert.match(v.verdict!.explanation, /confirmed for both runs, against the expected execution profile: image ID, fixture digest, npm cache digest, install command, build command\. Not reached by the unmodified run after its failure, so not compared: test, oracle\./);
    const r = v.receipt as { version: number; executionProfile: { image: string; commands: Record<string, string> }; identityComparison: { missing: string[]; notReached: string[] } };
    assert.equal(r.version, 3);
    assert.equal(r.executionProfile.image, IMAGE);
    assert.deepEqual(r.executionProfile.commands, { ...EXPECTED_COMMANDS });
    assert.deepEqual(r.identityComparison.missing, []);
    assert.deepEqual(r.identityComparison.notReached, ['test (not reached by the unmodified run)', 'oracle (not reached by the unmodified run)']);
  });

  it('missing image inspection, or an unresolvable pinned image, is a setup failure and never restored', async () => {
    const a = await runWith({ before: 'fail_build', after: 'pass', afterImage: null });
    assert.equal(a.verdict!.verdict, 'setup_failure');
    assert.match(a.verdict!.explanation, /missing or malformed: image ID of the patched run/);
    const b = await runWith({ before: 'fail_build', after: 'pass', expectedImage: null });
    assert.equal(b.verdict!.verdict, 'setup_failure');
    assert.match(b.verdict!.explanation, /missing or malformed: expected image ID/);
    const c = await runWith({ before: 'fail_build', after: 'pass', afterImage: 'sha256:' + '8'.repeat(64) });
    assert.equal(c.verdict!.verdict, 'setup_failure');
    assert.match(c.verdict!.explanation, /different between the runs: image ID/);
  });

  it('missing or malformed fixture and cache digest files are a setup failure', async () => {
    for (const [b, expect] of [
      [{ afterFixtureDigest: 'missing' }, /fixture digest of the patched run/],
      [{ afterFixtureDigest: 'malformed' }, /fixture digest of the patched run/],
      [{ afterCacheDigest: 'missing' }, /npm cache digest of the patched run/],
      [{ afterCacheDigest: 'malformed' }, /npm cache digest of the patched run/],
    ] as const) {
      const v = await runWith({ before: 'fail_build', after: 'pass', ...b });
      assert.equal(v.verdict!.verdict, 'setup_failure', JSON.stringify(b));
      assert.match(v.verdict!.explanation, expect);
      // The controller does not pass a malformed value on: it records null, and the response still meets the contract.
      assert.equal(v.after!.fixtureDigest === null || /^[0-9a-f]{64}$/.test(v.after!.fixtureDigest), true);
      assert.equal(v.after!.cacheInputDigest === null || /^[0-9a-f]{64}$/.test(v.after!.cacheInputDigest), true);
      assert.ok(VerificationSchema.safeParse(JSON.parse(JSON.stringify(v))).success, JSON.stringify(b));
    }
  });

  it('a check log without its command header is a setup failure', async () => {
    const v = await runWith({ before: 'fail_build', after: 'pass', afterNoCommand: 'oracle' });
    assert.equal(v.verdict!.verdict, 'setup_failure');
    assert.match(v.verdict!.explanation, /missing or malformed: oracle command of the patched run/);
    const w = await runWith({ before: 'fail_build', after: 'pass', afterNoCommand: 'build' });
    assert.equal(w.verdict!.verdict, 'setup_failure');
    assert.match(w.verdict!.explanation, /build command of the patched run/);
  });

  it('does not serve or list verification records written before log retention (format 1)', async () => {
    const dataDir = tempDir('revenant-demo-old-');
    mkdirSync(join(dataDir, 'verifications'), { recursive: true });
    const old = `ver_${'a'.repeat(24)}`;
    writeFileSync(join(dataDir, 'verifications', `${old}.json`), JSON.stringify({ id: old, synthetic: true, state: 'done', startedAt: '2026-11-23T00:00:00.000Z', receipt: {} }));
    const demo = new DemoService({ dataDir, runner: fakeRunner({ before: 'pass', after: 'pass' }, [], { promise: null }), docker: () => ({ available: true, detail: 'fake' }) });
    assert.equal(demo.get(old), null);
    assert.equal(demo.info().latest, null);
  });

  it('answers 503 when no demo service is configured', async () => {
    const db = memoryDb();
    const app = createApp({ db, service: makeService(db, fixedSource(new SyntheticGitHub())), webDist: null });
    assert.equal((await app.inject({ method: 'GET', url: '/api/demo' })).json().error.code, 'demo_unavailable');
  });
});
