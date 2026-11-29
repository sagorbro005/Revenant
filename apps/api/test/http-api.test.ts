import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/http/server.ts';
import { fixedSource, makeService, memoryDb } from './support/helpers.ts';
import { SyntheticGitHub } from './support/synthetic-github.ts';

const URL_OK = 'https://github.com/synthetic-org/synthetic-app';
const JSON_HEADERS = { 'content-type': 'application/json' };

function setup() {
  const db = memoryDb();
  const github = new SyntheticGitHub();
  const service = makeService(db, fixedSource(github));
  const lines: string[] = [];
  const app = createApp({ db, service, logStream: { write: (l) => lines.push(l) } });
  return { db, github, service, app, lines };
}

async function importOnce(ctx: ReturnType<typeof setup>): Promise<string> {
  const res = await ctx.app.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: { url: URL_OK } });
  assert.equal(res.statusCode, 202);
  await ctx.service.idle();
  return res.json().collectionId as string;
}

describe('Local API', () => {
  it('reports health', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, 'ok');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  it('imports, reports provenance and coverage, lists records and verifies a record on read', async () => {
    const ctx = setup();
    const start = await ctx.app.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: { url: `${URL_OK}.git` } });
    assert.equal(start.statusCode, 202);
    const started = start.json() as Record<string, unknown>;
    assert.deepEqual({ ...started, collectionId: 'x' }, { collectionId: 'x', status: 'running', dataOrigin: 'synthetic_fixture', shared: false });
    await ctx.service.idle();

    const id = start.json().collectionId as string;
    const view = (await ctx.app.inject({ method: 'GET', url: `/api/collections/${id}` })).json();
    assert.equal(view.status, 'completed');
    assert.equal(view.dataOrigin, 'synthetic_fixture');
    assert.equal(view.suitableForRepair, false);
    assert.match(view.suitableForRepairReason, /isolated runner/);
    assert.equal(view.completeness, 'partial');
    assert.equal(view.coverage.length, 9);
    assert.equal(view.coverage.find((c: { source: string }) => c.source === 'ci_runs').state, 'complete');
    assert.equal(view.coverage.find((c: { source: string }) => c.source === 'ci_jobs').state, 'complete');
    assert.match(view.fingerprints.content, /^[0-9a-f]{64}$/);
    assert.equal(view.omissionCounts.too_large, 1);

    const records = (await ctx.app.inject({ method: 'GET', url: `/api/collections/${id}/records` })).json();
    assert.equal(records.records.length, 8);
    assert.equal('content' in records.records[0], false, 'listing carries no content');

    const readme = records.records.find((r: { path: string }) => r.path === 'README.md');
    const record = (await ctx.app.inject({ method: 'GET', url: `/api/records/${readme.recordId}` })).json();
    assert.equal(record.integrity, 'verified');
    assert.equal(record.author, null);
    assert.equal(record.content, '# Synthetic app\r\n\r\nRequires Node.js 20.\r\n');

    const list = (await ctx.app.inject({ method: 'GET', url: '/api/collections' })).json();
    assert.equal(list.collections.length, 1);
  });

  it('rejects bad repository URLs with 400 and makes no GitHub request', async () => {
    const ctx = setup();
    for (const url of ['http://github.com/a/b', 'https://github.com.evil.test/a/b', 'https://user:pw@github.com/a/b', 'https://github.com/a/b/issues', 'https://github.com/a/b?x=1', '']) {
      const res = await ctx.app.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: { url } });
      assert.equal(res.statusCode, 400, url);
      assert.equal(res.json().error.code, 'invalid_repository_url');
    }
    assert.equal(ctx.github.requests.length, 0);
  });

  it('validates the body strictly: extra fields, wrong types, bad JSON, wrong media type and oversize', async () => {
    const ctx = setup();
    const post = (payload: string | object, headers: Record<string, string> = JSON_HEADERS) =>
      ctx.app.inject({ method: 'POST', url: '/api/imports', headers, payload: payload as string });
    // A caller cannot pick a fixture or a transport.
    assert.equal((await post({ url: URL_OK, recorded: 'node-sass-middleware' })).json().error.code, 'invalid_request');
    assert.equal((await post({ url: 42 })).statusCode, 400);
    assert.equal((await post({})).statusCode, 400);
    assert.equal((await post('{not json')).json().error.code, 'invalid_request');
    assert.equal((await post('x=1', { 'content-type': 'text/plain' })).statusCode, 415);
    const big = await post(JSON.stringify({ url: URL_OK, pad: 'x'.repeat(5000) }));
    assert.equal(big.statusCode, 413);
    assert.equal(big.json().error.code, 'payload_too_large');
    assert.equal(ctx.github.requests.length, 0);
  });

  it('answers only loopback host names', async () => {
    const { app } = setup();
    for (const host of ['evil.test', 'localhost.evil.test', '127.0.0.1.evil.test', '192.168.1.5:4180', 'github.com']) {
      const res = await app.inject({ method: 'GET', url: '/api/health', headers: { host } });
      assert.equal(res.statusCode, 403, host);
      assert.equal(res.json().error.code, 'forbidden_host');
    }
    for (const host of ['localhost:4180', '127.0.0.1:4180', '127.0.0.1', '[::1]:4180']) {
      assert.equal((await app.inject({ method: 'GET', url: '/api/health', headers: { host } })).statusCode, 200, host);
    }
  });

  it('rejects cross-origin requests', async () => {
    const { app } = setup();
    const headers = { host: '127.0.0.1:4180' };
    for (const origin of ['https://evil.test', 'http://localhost:4180', 'null', 'not a url']) {
      const res = await app.inject({ method: 'POST', url: '/api/imports', headers: { ...headers, ...JSON_HEADERS, origin }, payload: { url: URL_OK } });
      assert.equal(res.statusCode, 403, origin);
      assert.equal(res.json().error.code, 'forbidden_origin');
    }
    const same = await app.inject({ method: 'GET', url: '/api/health', headers: { ...headers, origin: 'http://127.0.0.1:4180' } });
    assert.equal(same.statusCode, 200);
  });

  it('validates IDs and returns 404 for unknown ones', async () => {
    const { app } = setup();
    for (const url of ['/api/collections/xyz', '/api/collections/col_ZZZ', '/api/records/rec_1', '/api/collections/../x', '/api/collections/col_0000000000000000000000000']) {
      const res = await app.inject({ method: 'GET', url });
      assert.ok(res.statusCode === 400 || res.statusCode === 404, `${url} -> ${res.statusCode}`);
      assert.ok(res.json().error.code.length > 0);
    }
    assert.equal((await app.inject({ method: 'GET', url: `/api/collections/col_${'0'.repeat(24)}` })).json().error.code, 'collection_not_found');
    assert.equal((await app.inject({ method: 'GET', url: `/api/records/rec_${'0'.repeat(24)}` })).json().error.code, 'record_not_found');
    assert.equal((await app.inject({ method: 'GET', url: '/api/nothing' })).json().error.code, 'not_found');
  });

  it('shows integrity failed, and still returns the stored text, after a stored record is tampered with', async () => {
    const ctx = setup();
    const id = await importOnce(ctx);
    // Test-only tamper on a scratch database: drop the trigger, then alter the bytes.
    ctx.db.exec('DROP TRIGGER source_records_no_update');
    ctx.db.prepare("UPDATE source_records SET content = 'tampered' WHERE path = 'README.md'").run();
    const records = (await ctx.app.inject({ method: 'GET', url: `/api/collections/${id}/records` })).json().records;
    const readme = records.find((r: { path: string }) => r.path === 'README.md');
    const record = (await ctx.app.inject({ method: 'GET', url: `/api/records/${readme.recordId}` })).json();
    assert.equal(record.integrity, 'failed');
    assert.equal(record.content, 'tampered');
  });

  it('shares a running import between two requests', async () => {
    const ctx = setup();
    let release!: () => void;
    ctx.github.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const a = await ctx.app.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: { url: URL_OK } });
    const b = await ctx.app.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: { url: 'https://github.com/Synthetic-Org/Synthetic-App' } });
    assert.equal(a.json().collectionId, b.json().collectionId);
    assert.equal(a.json().shared, false);
    assert.equal(b.json().shared, true);
    release();
    await ctx.service.idle();
    const view = (await ctx.app.inject({ method: 'GET', url: `/api/collections/${a.json().collectionId}` })).json();
    assert.equal(view.status, 'completed');
    assert.equal(ctx.github.requests.filter((r) => r === '/repos/synthetic-org/synthetic-app').length, 1, 'one import ran');
  });

  it('logs method, path and status only: no headers, query strings or bodies', async () => {
    const ctx = setup();
    await ctx.app.inject({ method: 'GET', url: '/api/health?secret=QUERYCANARY', headers: { authorization: 'Bearer HEADERCANARY' } });
    await ctx.app.inject({ method: 'POST', url: '/api/imports', headers: JSON_HEADERS, payload: { url: 'https://github.com/a/b?token=BODYCANARY' } });
    const text = ctx.lines.join('\n');
    assert.ok(text.includes('/api/health'), 'requests are logged');
    for (const canary of ['QUERYCANARY', 'HEADERCANARY', 'BODYCANARY']) assert.equal(text.includes(canary), false, canary);
  });
});
