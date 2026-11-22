import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { CollectionViewSchema, RecordListSchema, RecordViewSchema } from '@revenant/contracts';
import { createApp } from '../src/http/server.ts';
import { fixedSource, makeService, memoryDb } from './support/helpers.ts';
import { tempDir } from './support/replay.ts';
import { SyntheticGitHub, defaultFiles, defaultRepo } from './support/synthetic-github.ts';

function fakeDist(): string {
  const dir = tempDir('revenant-dist-');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="root"></div><script type="module" src="/assets/app.js"></script>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(dir, 'assets', 'app.css'), 'body{}');
  writeFileSync(join(dir, 'secret.env'), 'TOKEN=x'); // unknown extension: never served
  return dir;
}

async function setup(webDist: string | null = fakeDist()) {
  const db = memoryDb();
  const github = new SyntheticGitHub(defaultRepo({ files: [...defaultFiles(), { path: 'docs/a b#c.md', content: 'x\n' }] }));
  const service = makeService(db, fixedSource(github));
  const app = createApp({ db, service, webDist });
  const res = await app.inject({ method: 'POST', url: '/api/imports', headers: { 'content-type': 'application/json' }, payload: { url: 'https://github.com/synthetic-org/synthetic-app' } });
  await service.idle();
  return { app, db, collectionId: res.json().collectionId as string, github };
}

describe('Built web UI served by the API process', () => {
  it('serves index.html at / with a strict content security policy', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'] as string, /^text\/html/);
    const csp = res.headers['content-security-policy'] as string;
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'(;|$)/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
  });

  it('serves built assets with long caching and the SPA shell for client routes', async () => {
    const { app, collectionId } = await setup();
    const js = await app.inject({ method: 'GET', url: '/assets/app.js' });
    assert.equal(js.statusCode, 200);
    assert.match(js.headers['content-type'] as string, /^text\/javascript/);
    assert.match(js.headers['cache-control'] as string, /immutable/);
    for (const route of ['/demo', `/collections/${collectionId}`, '/records/rec_000000000000000000000000?lines=2-4']) {
      const res = await app.inject({ method: 'GET', url: route });
      assert.equal(res.statusCode, 200, route);
      assert.match(res.body, /id="root"/, route);
      assert.equal(res.headers['cache-control'], 'no-cache');
    }
  });

  it('never serves files outside the build allowlist', async () => {
    const { app } = await setup();
    for (const url of ['/secret.env', '/assets/missing.js', '/../package.json', '/assets/../../package.json', '/%2e%2e/%2e%2e/package.json', '/index.html/..%2f..%2fpackage.json', '/assets/app.js%00.html']) {
      const res = await app.inject({ method: 'GET', url });
      assert.ok(res.statusCode === 404 || (res.statusCode === 200 && /id="root"/.test(res.body)) || res.statusCode === 400, `${url} -> ${res.statusCode}`);
      assert.doesNotMatch(res.body, /TOKEN=|"name": "revenant"|@revenant\/api/, url);
    }
  });

  it('keeps unknown API paths as JSON 404s, not the app shell', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error.code, 'not_found');
  });

  it('still enforces the loopback host rule for UI pages', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'GET', url: '/', headers: { host: 'evil.test' } });
    assert.equal(res.statusCode, 403);
  });

  it('explains how to build when the UI is missing', async () => {
    const { app } = await setup(null);
    const res = await app.inject({ method: 'GET', url: '/' });
    assert.equal(res.statusCode, 503);
    assert.match(res.body, /npm run build:web/);
  });
});

describe('API responses match the shared contracts used by the UI', () => {
  it('collection, record list and record view parse, and permalinks come from stored metadata', async () => {
    const { app, collectionId, github } = await setup();
    const view = CollectionViewSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}` })).json());
    const list = RecordListSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/records` })).json());
    const readme = list.records.find((r) => r.path === 'README.md')!;
    assert.equal(readme.githubUrl, `https://github.com/synthetic-org/synthetic-app/blob/${view.pinnedSha}/README.md`);
    const odd = list.records.find((r) => r.path === 'docs/a b#c.md');
    assert.equal(odd, undefined, 'not selected by the rules, so not stored');

    const withCol = RecordViewSchema.parse((await app.inject({ method: 'GET', url: `/api/records/${readme.recordId}?collection=${collectionId}` })).json());
    assert.equal(withCol.githubUrl, readme.githubUrl);
    assert.equal(withCol.collectionId, collectionId);
    assert.equal(withCol.integrity, 'verified');
    const without = RecordViewSchema.parse((await app.inject({ method: 'GET', url: `/api/records/${readme.recordId}` })).json());
    assert.equal(without.githubUrl, null);
    assert.equal(github.headSha(), view.pinnedSha);
  });

  it('refuses a collection parameter that does not contain the record, or extra query fields', async () => {
    const { app, collectionId } = await setup();
    const list = RecordListSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/records` })).json());
    const rid = list.records[0]!.recordId;
    const other = await app.inject({ method: 'GET', url: `/api/records/${rid}?collection=col_${'0'.repeat(24)}` });
    assert.equal(other.statusCode, 404);
    assert.equal(other.json().error.code, 'record_not_in_collection');
    for (const q of ['?collection=x', `?collection=${collectionId}&url=https://evil.test`]) {
      const res = await app.inject({ method: 'GET', url: `/api/records/${rid}${q}` });
      assert.equal(res.statusCode, 400, q);
      assert.equal(res.json().error.code, 'invalid_query');
    }
  });

  it('percent-encodes path segments in permalinks', async () => {
    const { githubBlobUrl } = await import('@revenant/contracts');
    assert.equal(githubBlobUrl('a/b', 'f'.repeat(40), 'docs/a b#c.md', 3, 5), `https://github.com/a/b/blob/${'f'.repeat(40)}/docs/a%20b%23c.md#L3-L5`);
    assert.equal(githubBlobUrl('a/b/c', 'f'.repeat(40), 'x'), null);
    assert.equal(githubBlobUrl('a/b', 'nope', 'x'), null);
  });
});
