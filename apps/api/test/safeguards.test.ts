// Deployment safeguards: rate limits, public host, storage admission, retention and failed-run cleanup.
// The demo uses the SCRIPTED FAKE runner (test-only; no containers).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { loadEnv } from '../src/config.ts';
import { createApp } from '../src/http/server.ts';
import { DemoService } from '../src/runner/demo.ts';
import { parseRunArtifacts } from '../src/runner/runner.ts';
import { DEFAULT_BOUNDS, RateLimiter, admitImport, admitVerification, treeBytes } from '../src/safeguards.ts';
import type { Admission } from '../src/safeguards.ts';
import { IMAGE, fakeRunner } from './support/fake-runner.ts';
import type { Behaviour } from './support/fake-runner.ts';
import { fixedSource, makeService, memoryDb } from './support/helpers.ts';
import { tempDir } from './support/replay.ts';
import { SyntheticGitHub } from './support/synthetic-github.ts';

const JSON_HEADERS = { 'content-type': 'application/json' };
const URL_OK = 'https://github.com/synthetic-org/synthetic-app';
const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

function app(opts: Partial<Parameters<typeof createApp>[0]> = {}) {
  const db = memoryDb();
  const service = makeService(db, fixedSource(new SyntheticGitHub()));
  return { service, app: createApp({ db, service, webDist: null, ...opts }) };
}

describe('RateLimiter', () => {
  it('allows the per-client limit per window, then refuses with the remaining wait, and resets after the window', () => {
    let now = 1_000_000;
    const rl = new RateLimiter({ limit: 2, windowMs: 60_000 }, { limit: 100, windowMs: 60_000 }, () => now);
    assert.deepEqual([rl.hit('a').ok, rl.hit('a').ok], [true, true]);
    const refused = rl.hit('a');
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.deepEqual([refused.scope, refused.retryAfterSeconds], ['client', 60]);
    assert.equal(rl.hit('b').ok, true, 'another client has its own window');
    now += 30_000;
    const later = rl.hit('a');
    assert.ok(!later.ok && later.retryAfterSeconds === 30);
    now += 30_000;
    assert.equal(rl.hit('a').ok, true, 'a new window');
  });

  it('enforces a global limit across clients, and refuses new clients when the key table is full', () => {
    const now = 0;
    const g = new RateLimiter({ limit: 10, windowMs: 60_000 }, { limit: 3, windowMs: 60_000 }, () => now);
    assert.deepEqual(['a', 'b', 'c', 'd'].map((k) => g.hit(k).ok), [true, true, true, false]);
    const d = g.hit('e');
    assert.ok(!d.ok && d.scope === 'global');
    const small = new RateLimiter({ limit: 10, windowMs: 60_000 }, { limit: 1000, windowMs: 60_000 }, () => now, 2);
    assert.deepEqual(['a', 'b', 'c'].map((k) => small.hit(k).ok), [true, true, false]);
    assert.equal(small.hit('a').ok, true, 'known clients still work');
  });
});

describe('Storage admission', () => {
  const ok = { collections: 10, databaseBytes: 10 * MiB, freeBytes: 20 * GiB };
  it('admits imports within every bound and refuses at each bound without deleting anything', () => {
    assert.deepEqual(admitImport(ok), { ok: true });
    for (const [m, code, msg] of [
      [{ ...ok, collections: DEFAULT_BOUNDS.maxCollections }, 'storage_limit_reached', /at most 300 collections.*nothing was deleted/],
      [{ ...ok, databaseBytes: DEFAULT_BOUNDS.maxDatabaseBytes }, 'storage_limit_reached', /1\.0 GiB limit/],
      [{ ...ok, freeBytes: DEFAULT_BOUNDS.minFreeBytesForImport - 1 }, 'insufficient_storage', /Less than 1\.0 GiB/],
    ] as const) {
      const a = admitImport(m);
      assert.ok(!a.ok && a.status === 507 && a.code === code && msg.test(a.message), JSON.stringify(a));
    }
  });
  it('admits a verification only with the free-space bound available', () => {
    assert.deepEqual(admitVerification({ freeBytes: 4 * GiB }), { ok: true });
    const a = admitVerification({ freeBytes: 4 * GiB - 1 });
    assert.ok(!a.ok && a.code === 'insufficient_storage');
  });
  it('treeBytes sums regular files, and is 0 for a missing directory', () => {
    const d = tempDir('revenant-bytes-');
    mkdirSync(join(d, 'a', 'b'), { recursive: true });
    writeFileSync(join(d, 'x'), Buffer.alloc(100));
    writeFileSync(join(d, 'a', 'b', 'y'), Buffer.alloc(23));
    assert.equal(treeBytes(d), 123);
    assert.equal(treeBytes(join(d, 'missing')), 0);
  });
});

describe('HTTP safeguards', () => {
  it('rate-limits imports per client, counting invalid requests, with retry-after', async () => {
    const { app: a } = app({ rateLimits: { imports: new RateLimiter({ limit: 2, windowMs: 600_000 }, { limit: 100, windowMs: 600_000 }), verifications: new RateLimiter({ limit: 1, windowMs: 600_000 }, { limit: 100, windowMs: 600_000 }) } });
    const post = (payload: unknown) => a.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: payload as object });
    assert.equal((await post({ url: 42 })).statusCode, 400, 'invalid, but counted');
    assert.equal((await post({ url: URL_OK })).statusCode, 202);
    const third = await post({ url: URL_OK });
    assert.equal(third.statusCode, 429);
    assert.equal(third.json().error.code, 'too_many_requests');
    assert.equal(third.headers['retry-after'], '600');
  });

  it('refuses an import when storage admission says no, before touching the import service', async () => {
    const refusal: Admission = { ok: false, status: 507, code: 'storage_limit_reached', message: 'full' };
    const { app: a, service } = app({ storage: { import: () => refusal, verification: () => ({ ok: true }) } });
    const res = await a.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: { url: URL_OK } });
    assert.equal(res.statusCode, 507);
    assert.equal(res.json().error.code, 'storage_limit_reached');
    await service.idle();
    assert.equal((await a.inject({ method: 'GET', url: '/api/collections' })).json().collections.length, 0);
  });

  it('refuses a verification on low disk and when rate-limited, without starting a run', async () => {
    const calls: string[] = [];
    const demo = new DemoService({ dataDir: tempDir('revenant-sg-demo-'), runner: fakeRunner({ before: 'fail_build', after: 'pass' }, calls, { promise: null }), docker: () => ({ available: true, detail: 'fake' }), imageId: () => IMAGE });
    const low: Admission = { ok: false, status: 507, code: 'insufficient_storage', message: 'low disk' };
    const { app: a } = app({ demo, storage: { import: () => ({ ok: true }), verification: () => low } });
    const res = await a.inject({ method: 'POST', url: '/api/demo/verifications' });
    assert.equal(res.statusCode, 507);
    assert.equal(res.json().error.code, 'insufficient_storage');
    const { app: b } = app({ demo, rateLimits: { imports: new RateLimiter({ limit: 9, windowMs: 1000 }, { limit: 9, windowMs: 1000 }), verifications: new RateLimiter({ limit: 1, windowMs: 600_000 }, { limit: 9, windowMs: 600_000 }) } });
    assert.equal((await b.inject({ method: 'POST', url: '/api/demo/verifications' })).statusCode, 202);
    await demo.idle();
    assert.equal((await b.inject({ method: 'POST', url: '/api/demo/verifications' })).statusCode, 429);
    assert.equal(calls.filter((c) => c.startsWith('verify:execute:before')).length, 1);
  });

  it('answers a configured public host, still refuses other hosts, and keeps the same-origin rule', async () => {
    const { app: a } = app({ publicHost: 'revenant.example.org' });
    const get = (headers: Record<string, string>) => a.inject({ method: 'GET', url: '/api/health', headers });
    assert.equal((await get({ host: 'revenant.example.org' })).statusCode, 200);
    assert.equal((await get({ host: 'localhost:4180' })).statusCode, 200);
    assert.equal((await get({ host: 'evil.example.org' })).json().error.code, 'forbidden_host');
    assert.equal((await get({ host: 'revenant.example.org.evil.test' })).statusCode, 403);
    assert.equal((await get({ host: 'revenant.example.org', origin: 'https://revenant.example.org' })).statusCode, 200);
    assert.equal((await get({ host: 'revenant.example.org', origin: 'https://evil.example.org' })).json().error.code, 'forbidden_origin');
    const { app: plain } = app();
    assert.equal((await plain.inject({ method: 'GET', url: '/api/health', headers: { host: 'revenant.example.org' } })).statusCode, 403, 'not accepted unless configured');
  });

  it('uses X-Forwarded-For only behind a trusted loopback proxy, so each client gets its own limit', async () => {
    const limits = () => ({ imports: new RateLimiter({ limit: 1, windowMs: 600_000 }, { limit: 100, windowMs: 600_000 }), verifications: new RateLimiter({ limit: 1, windowMs: 600_000 }, { limit: 100, windowMs: 600_000 }) });
    const post = (a: ReturnType<typeof app>['app'], xff: string) => a.inject({ method: 'POST', url: '/api/imports', headers: { ...JSON_HEADERS, 'x-forwarded-for': xff }, payload: { url: 42 }, remoteAddress: '127.0.0.1' });
    const behind = app({ trustLoopbackProxy: true, rateLimits: limits() }).app;
    assert.equal((await post(behind, '203.0.113.5')).statusCode, 400);
    assert.equal((await post(behind, '203.0.113.6')).statusCode, 400, 'a different client behind the proxy');
    assert.equal((await post(behind, '203.0.113.5')).statusCode, 429);
    const direct = app({ rateLimits: limits() }).app;
    assert.equal((await post(direct, '203.0.113.5')).statusCode, 400);
    assert.equal((await post(direct, '203.0.113.6')).statusCode, 429, 'without trust, a forged header does not create a new client');
    const notLoopback = app({ trustLoopbackProxy: true, rateLimits: limits() }).app;
    const from = (xff: string) => notLoopback.inject({ method: 'POST', url: '/api/imports', headers: { ...JSON_HEADERS, 'x-forwarded-for': xff }, payload: { url: 42 }, remoteAddress: '198.51.100.9' });
    assert.equal((await from('203.0.113.5')).statusCode, 400);
    assert.equal((await from('203.0.113.6')).statusCode, 429, 'a non-loopback peer cannot pick its address');
  });

  it('loadEnv validates the public host and proxy setting', () => {
    assert.equal(loadEnv({ REVENANT_PUBLIC_HOST: 'Revenant.Example.org' }).publicHost, 'revenant.example.org');
    assert.equal(loadEnv({}).publicHost, null);
    assert.equal(loadEnv({ REVENANT_TRUST_PROXY: 'loopback' }).trustLoopbackProxy, true);
    for (const bad of ['https://x.org', 'x.org:443', 'x.org/path', 'localhost', '-x.org', 'a b.org']) {
      assert.throws(() => loadEnv({ REVENANT_PUBLIC_HOST: bad }), /REVENANT_PUBLIC_HOST/, bad);
    }
    assert.throws(() => loadEnv({ REVENANT_TRUST_PROXY: 'any' }), /REVENANT_TRUST_PROXY/);
    assert.equal(loadEnv({}).host, '127.0.0.1');
    assert.equal(loadEnv({ REVENANT_HOST: '0.0.0.0' }).host, '0.0.0.0');
    assert.throws(() => loadEnv({ REVENANT_HOST: '10.0.0.1' }), /REVENANT_HOST/);
    assert.equal(loadEnv({ PORT: '10000' }).port, 10000);
    assert.equal(loadEnv({ REVENANT_PORT: '4190', PORT: '10000' }).port, 4190);
    assert.equal(loadEnv({ RENDER_EXTERNAL_HOSTNAME: 'revenant-app.onrender.com' }).publicHost, 'revenant-app.onrender.com');
    assert.equal(loadEnv({ REVENANT_PUBLIC_HOST: 'custom.example.org', RENDER_EXTERNAL_HOSTNAME: 'revenant-app.onrender.com' }).publicHost, 'custom.example.org');
  });
});

describe('Runner storage: retention, caches and failed-run leftovers', () => {
  const demoWith = (dataDir: string, b: Behaviour, bounds = DEFAULT_BOUNDS) =>
    new DemoService({ dataDir, runner: fakeRunner(b, [], { promise: null }), docker: () => ({ available: true, detail: 'fake' }), imageId: () => IMAGE, bounds });

  it('keeps only the newest maxVerifications records with their logs, and never touches older-format records', async () => {
    const dataDir = tempDir('revenant-retain-');
    mkdirSync(join(dataDir, 'verifications'), { recursive: true });
    const legacy = `ver_${'a'.repeat(24)}`;
    writeFileSync(join(dataDir, 'verifications', `${legacy}.json`), JSON.stringify({ id: legacy, state: 'done', startedAt: '2026-01-01T00:00:00.000Z' }));
    const demo = demoWith(dataDir, { before: 'fail_build', after: 'pass' }, { ...DEFAULT_BOUNDS, maxVerifications: 2 });
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      ids.push(demo.start().id);
      await demo.idle();
    }
    const records = readdirSync(join(dataDir, 'verifications')).sort();
    assert.deepEqual(records, [...ids.slice(2).map((id) => `${id}.json`), `${legacy}.json`].sort());
    assert.deepEqual(readdirSync(join(dataDir, 'logs')).sort(), ids.slice(2).sort());
    assert.equal(demo.pruned, 2);
    assert.equal(demo.get(ids[0]!), null);
    assert.equal(demo.get(ids[3]!)!.verdict!.verdict, 'restored');
  });

  it('removes the work directory after a failed run, and sweeps leftover work directories at startup', async () => {
    const dataDir = tempDir('revenant-work-');
    const failing = demoWith(dataDir, { before: 'fail_build', after: 'pass', cache: 'fail' });
    const { id } = failing.start();
    await failing.idle();
    assert.equal(failing.get(id)!.verdict!.verdict, 'setup_failure');
    assert.deepEqual(readdirSync(join(dataDir, 'work')), [], 'nothing left after a failed acquisition');
    mkdirSync(join(dataDir, 'work', `ver_${'b'.repeat(24)}`, 'run_x', 'out'), { recursive: true });
    writeFileSync(join(dataDir, 'work', `ver_${'b'.repeat(24)}`, 'run_x', 'out', 'leftover'), 'x');
    const next = demoWith(dataDir, { before: 'fail_build', after: 'pass' });
    assert.equal(next.sweptWorkDirs, 0, 'construction removes nothing');
    assert.equal(existsSync(join(dataDir, 'work', `ver_${'b'.repeat(24)}`)), true);
    assert.equal(next.claim().ok, false, 'the first service still owns the directory');
    assert.equal(existsSync(join(dataDir, 'work', `ver_${'b'.repeat(24)}`)), true, 'a refused claim removes nothing');
    failing.close();
    assert.equal(next.claim().ok, true);
    assert.equal(next.sweptWorkDirs, 1);
    assert.deepEqual(readdirSync(join(dataDir, 'work')), []);
    next.close();
  });

  it('keeps one npm cache: other lockfile caches are removed, and an oversized acquisition is refused and not kept', async () => {
    const dataDir = tempDir('revenant-cache-');
    mkdirSync(join(dataDir, 'cache', 'f'.repeat(24), 'npm-cache'), { recursive: true });
    writeFileSync(join(dataDir, 'cache', 'f'.repeat(24), 'npm-cache', 'old'), 'stale');
    const demo = demoWith(dataDir, { before: 'fail_build', after: 'pass' });
    demo.start();
    await demo.idle();
    const caches = readdirSync(join(dataDir, 'cache'));
    assert.equal(caches.length, 1);
    assert.notEqual(caches[0], 'f'.repeat(24));

    const small = tempDir('revenant-cache-small-');
    const tiny = demoWith(small, { before: 'fail_build', after: 'pass' }, { ...DEFAULT_BOUNDS, maxCacheBytes: 4 });
    const { id } = tiny.start();
    await tiny.idle();
    const v = tiny.get(id)!;
    assert.equal(v.verdict!.verdict, 'setup_failure');
    assert.match(v.error ?? '', /more than the 4-byte bound\. It was not kept/);
    assert.deepEqual(existsSync(join(small, 'cache')) ? readdirSync(join(small, 'cache')) : [], []);
  });

  it('a run whose outputs the controller refused to copy is a setup failure with that reason', () => {
    const out = join(tempDir('revenant-copy-'), 'out');
    const p = parseRunArtifacts(out, 'verify', { containerExit: 0, timedOut: false, copied: false, copyProblem: 'The run outputs had 99 bytes, more than the 10-byte bound for this phase. They were discarded.', expectPatch: false });
    assert.equal(p.status, 'setup_failure');
    assert.match(p.reason, /more than the 10-byte bound/);
  });
});
