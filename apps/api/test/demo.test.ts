// Demo API with a SCRIPTED FAKE runner (test-only; no containers). Real runs are covered by scripts/verify-demo.ts.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DemoService } from '../src/runner/demo.ts';
import type { ContainerRun } from '../src/runner/runner.ts';
import { treeDigest } from '../src/runner/runner.ts';
import { createApp } from '../src/http/server.ts';
import { fixedSource, makeService, memoryDb } from './support/helpers.ts';
import { tempDir } from './support/replay.ts';
import { SyntheticGitHub } from './support/synthetic-github.ts';

const BEFORE_LOG = [
  '+ npm run build', '', '> revival-sass-demo@1.0.0 build', '> node scripts/build-theme.js', '',
  'TypeError: util.isString is not a function', '    at buildTheme (/home/node/app/scripts/build-theme.js:9:13)', '',
].join('\n');

type Behaviour = { before: 'fail_build' | 'pass' | 'setup'; after: 'pass' | 'fail_test' | 'setup'; cache?: 'ok' | 'fail' };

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
    const base = { runId, phase, mode, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), containerExit: 0, timedOut: false, environment: 'node=v24.22.3\nnet=lo \nuid=1000', outDir: out, argv: [] };
    const step = (name: string, exitCode: number, log = `+ ${name}\n`) => ({ name, exitCode, seconds: 0.1, logSha256: 'f'.repeat(64), log });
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
  const demo = new DemoService({ dataDir: tempDir('revenant-demo-'), runner: fakeRunner(b, calls, hold), docker: () => docker });
  const db = memoryDb();
  const app = createApp({ db, service: makeService(db, fixedSource(new SyntheticGitHub())), demo, webDist: null });
  return { demo, app, calls, hold };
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

  it('answers 503 when no demo service is configured', async () => {
    const db = memoryDb();
    const app = createApp({ db, service: makeService(db, fixedSource(new SyntheticGitHub())), webDist: null });
    assert.equal((await app.inject({ method: 'GET', url: '/api/demo' })).json().error.code, 'demo_unavailable');
  });
});
