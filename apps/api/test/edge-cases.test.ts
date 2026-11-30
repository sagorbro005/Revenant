// Edge cases for any public repository (lock-down pass, November 30). All repositories are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createApp } from '../src/http/server.ts';
import type { RawResponse, Transport } from '../src/github/transport.ts';
import { collectionFindings } from '../src/findings.ts';
import { collectionHistory } from '../src/history-view.ts';
import { getCollection } from '../src/db/store.ts';
import { count, fixedSource, makeService, memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub, defaultRepo, linearCommits, syntheticRun } from './support/synthetic-github.ts';

const cov = (view: { coverage: ReadonlyArray<{ source: string; state: string; returned: number | null }> }, s: string) => view.coverage.find((c) => c.source === s)!;

describe('Default branch other than main', () => {
  for (const branch of ['master', 'trunk', 'release/2.x']) {
    it(`pins "${branch}", reads its runs and links the chain`, async () => {
      const db = memoryDb();
      const commits = linearCommits(3, branch);
      const github = new SyntheticGitHub(defaultRepo({ defaultBranch: branch, commits, runs: [syntheticRun(700, commits[0]!.sha, { branch })] }));
      const view = await runImport(db, github);
      assert.equal(view.status, 'completed');
      assert.equal(view.repository?.defaultBranch, branch);
      assert.equal(view.pinnedSha, commits[0]!.sha);
      assert.ok(github.requests.some((r) => r.includes(`/actions/runs?branch=${encodeURIComponent(branch)}`)), 'the run list asks for the real default branch');
      const f = collectionFindings(db, view.id);
      assert.ok(f.kind === 'ok' && f.body.lastKnownGood.status === 'STATED', 'a push run on the non-main default branch qualifies');
      const h = collectionHistory(db, view.id);
      assert.ok(h.kind === 'ok' && h.body.chain.length === 3 && h.body.defaultBranch === branch);
    });
  }
});

describe('Truncation at the default limits', () => {
  it('more than 100 commits, 50 pull requests, 50 issues and 30 selected files are all reported as truncated or omitted, never silently cut', async () => {
    const db = memoryDb();
    const commits = linearCommits(105);
    const files = Array.from({ length: 40 }, (_, i) => ({ path: `docs/adr/${String(i).padStart(4, '0')}-decision.md`, content: `# ADR ${i}\n` }));
    const github = new SyntheticGitHub(
      defaultRepo({
        commits,
        files: [{ path: 'package.json', content: '{"name":"big"}\n' }, ...files],
        pulls: Array.from({ length: 55 }, (_, i) => ({ number: i + 1, title: `PR ${i}`, state: 'open' as const, mergedAt: null, mergeCommitSha: null, headSha: commits[0]!.sha })),
        issues: Array.from({ length: 55 }, (_, i) => ({ number: 100 + i, title: `Issue ${i}`, state: 'open' as const })),
      }),
    );
    const view = await runImport(db, github);
    assert.equal(view.status, 'completed');
    assert.deepEqual([cov(view, 'commits').state, cov(view, 'commits').returned], ['truncated', 100]);
    assert.deepEqual([cov(view, 'pull_requests').state, cov(view, 'pull_requests').returned], ['truncated', 50]);
    assert.deepEqual([cov(view, 'issues').state, cov(view, 'issues').returned], ['truncated', 50]);
    assert.equal(cov(view, 'files').state, 'partial');
    assert.equal(cov(view, 'files').returned, 30);
    assert.equal(view.omissions.filter((o) => o.reason === 'file_limit').length, 11, '41 candidates, 30 stored, 11 listed as omitted');
    assert.equal(view.completeness, 'partial');
    const h = collectionHistory(db, view.id);
    assert.ok(h.kind === 'ok' && h.body.stop === 'window_boundary');
  });
});

describe('Empty repository', () => {
  it('fails cleanly with a stated reason when the default branch does not resolve (GitHub returns 404 for an empty repository)', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    github.overrides.push((url) => (url.pathname.includes('/branches/') ? { status: 404, headers: {}, body: '{"message":"Branch not found"}', receivedAt: github.now, rateLimit: null } : undefined));
    const view = await runImport(db, github);
    assert.equal(view.status, 'failed');
    assert.equal(view.error?.code, 'default_branch_not_found');
    assert.equal(count(db, 'source_records'), 0);
    assert.equal(collectionFindings(db, view.id).kind, 'not_completed');
    assert.equal(collectionHistory(db, view.id).kind, 'not_completed');
  });
  it('a 409 on the commit list ("Git Repository is empty") leaves commits failed and the rest of the collection usable', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    github.overrides.push((url) => (url.pathname.endsWith('/commits') ? { status: 409, headers: {}, body: '{"message":"Git Repository is empty."}', receivedAt: github.now, rateLimit: null } : undefined));
    const view = await runImport(db, github);
    assert.equal(view.status, 'completed');
    assert.deepEqual([cov(view, 'commits').state], ['failed']);
    const f = collectionFindings(db, view.id);
    assert.ok(f.kind === 'ok' && f.body.lastKnownGood.status === 'NO EVIDENCE' && f.body.lastKnownGood.searched.history?.stop === 'not_collected');
    const h = collectionHistory(db, view.id);
    assert.ok(h.kind === 'ok' && h.body.stop === 'not_collected' && h.body.chain.length === 0);
  });
});

describe('Rate limit in the middle of an import, through the HTTP server', () => {
  it('a 429 at the blob stage gives a partial collection, the server keeps answering, and a later import still works', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    let limited = true;
    const tooMany: RawResponse = { status: 429, headers: { 'retry-after': '3600' }, body: '{}', receivedAt: github.now, rateLimit: null };
    github.overrides.push((url) => (limited && url.pathname.includes('/git/blobs/') ? tooMany : undefined));
    // A live-origin wrapper, so the client treats 429 as a GitHub rate limit. The data is still SYNTHETIC.
    const live: Transport = { origin: 'live_github', get: (u, r) => github.get(u, r) };
    const service = makeService(db, fixedSource(live), { sleep: async () => {} });
    const app = createApp({ db, service, logStream: { write: () => {} } });
    try {
      const start = await app.inject({ method: 'POST', url: '/api/imports', headers: { 'content-type': 'application/json' }, payload: { url: 'https://github.com/synthetic-org/synthetic-app' } });
      assert.equal(start.statusCode, 202);
      await service.idle();
      const id = start.json().collectionId as string;
      const view = getCollection(db, id)!;
      assert.equal(view.status, 'completed');
      assert.equal(cov(view, 'files').state, 'partial');
      assert.ok(view.coverage.some((c) => c.errorCode === 'rate_limited'));
      assert.equal(cov(view, 'pull_requests').state, 'not_collected', 'later sources are not collected after the limit');
      assert.equal((await app.inject({ method: 'GET', url: '/api/health' })).statusCode, 200);
      assert.equal((await app.inject({ method: 'GET', url: `/api/collections/${id}/findings` })).statusCode, 200);
      assert.equal((await app.inject({ method: 'GET', url: `/api/collections/${id}/history` })).statusCode, 200);

      limited = false;
      const again = await app.inject({ method: 'POST', url: '/api/imports', headers: { 'content-type': 'application/json' }, payload: { url: 'https://github.com/synthetic-org/synthetic-app' } });
      assert.equal(again.statusCode, 202);
      await service.idle();
      assert.equal(getCollection(db, again.json().collectionId as string)!.status, 'completed');
    } finally {
      await app.close();
    }
  });
  it('a 403 with remaining 0 on the repository request fails the collection cleanly with rate_limited', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    github.overrides.push((url) =>
      url.pathname === '/repos/synthetic-org/synthetic-app'
        ? { status: 403, headers: {}, body: '{}', receivedAt: github.now, rateLimit: { limit: 60, remaining: 0, resetAt: '2099-01-01T00:00:00.000Z' } }
        : undefined,
    );
    const live: Transport = { origin: 'live_github', get: (u, r) => github.get(u, r) };
    const service = makeService(db, fixedSource(live), { sleep: async () => {} });
    const started = service.start('synthetic-org', 'synthetic-app');
    await service.idle();
    const view = getCollection(db, started.collectionId)!;
    assert.equal(view.status, 'failed');
    assert.equal(view.error?.code, 'rate_limited');
  });
});

describe('A rate limit after another blob error still stops later sources', () => {
  it('first blob 404s, a later one is rate-limited: CI runs, PRs and issues are not collected with rate_limited', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    let blobs = 0;
    github.overrides.push((url) => {
      if (!url.pathname.includes('/git/blobs/')) return undefined;
      blobs += 1;
      if (blobs === 2) return { status: 404, headers: {}, body: '{}', receivedAt: github.now, rateLimit: null };
      if (blobs >= 3) return { status: 429, headers: { 'retry-after': '3600' }, body: '{}', receivedAt: github.now, rateLimit: null };
      return undefined;
    });
    const live: Transport = { origin: 'live_github', get: (u, r) => github.get(u, r) };
    const service = makeService(db, fixedSource(live), { sleep: async () => {} });
    const started = service.start('synthetic-org', 'synthetic-app');
    await service.idle();
    const view = getCollection(db, started.collectionId)!;
    assert.equal(cov(view, 'files').state, 'partial');
    for (const s of ['ci_runs', 'ci_jobs', 'pull_requests', 'issues']) {
      const c = view.coverage.find((x) => x.source === s)!;
      assert.deepEqual([c.state, c.errorCode], ['not_collected', 'rate_limited'], s);
    }
    assert.equal(github.requests.some((r) => r.includes('/actions/runs') || r.includes('/pulls') || r.includes('/issues')), false, 'no request after the limit');
  });
});
