import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { loadEnv, resolveLimits } from '../src/config.ts';
import { getCollection } from '../src/db/store.ts';
import { GitHubClient, GitHubError, RequestBudget } from '../src/github/client.ts';
import { RecordedTransport } from '../src/github/recorded.ts';
import type { FixtureManifest } from '../src/github/recorded.ts';
import { FetchTransport, ReadOnlyGuard, TransportError } from '../src/github/transport.ts';
import type { RawResponse, Transport, TransportRequest } from '../src/github/transport.ts';
import { fixedSource, makeService, memoryDb, runImport } from './support/helpers.ts';
import { fetchBackedBy, liveTransport, recordSynthetic } from './support/replay.ts';
import { SyntheticGitHub, T0, defaultRepo } from './support/synthetic-github.ts';

const REQ: TransportRequest = { headers: {}, signal: new AbortController().signal, maxBytes: 1 << 20 };
const OK_REPO = JSON.stringify({ id: 1, full_name: 'a/b', private: false, archived: false, default_branch: 'main', license: null });
const NOW = new Date(T0);

interface Scripted {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

/** A fetch that serves a script of responses in order and counts calls. */
function scriptedFetch(script: Scripted[]): { fetchImpl: typeof fetch; calls: Array<{ url: string; init: RequestInit | undefined }> } {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const step = script[Math.min(calls.length - 1, script.length - 1)]!;
    return new Response(step.body ?? OK_REPO, { status: step.status ?? 200, headers: step.headers ?? {} });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function liveClient(script: Scripted[], opts: { budget?: number; sleeps?: number[]; maxBytes?: number } = {}) {
  const { fetchImpl, calls } = scriptedFetch(script);
  const sleeps = opts.sleeps ?? [];
  const client = new GitHubClient({
    transport: new FetchTransport({ fetchImpl, now: () => NOW }),
    budget: new RequestBudget(opts.budget ?? 20),
    now: () => NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...(opts.maxBytes === undefined ? {} : { maxBytes: opts.maxBytes }),
  });
  return { client, calls, sleeps };
}

const inSeconds = (s: number): string => String(Math.floor(NOW.getTime() / 1000) + s);

describe('Read-only guarantees', () => {
  it('the real transport sends only GET, with no body, redirects disabled and no token header by default', async () => {
    const github = new SyntheticGitHub();
    const seen: Parameters<typeof fetchBackedBy>[1] extends infer O ? (O extends { seen?: infer S } ? NonNullable<S> : never) : never = [];
    const view = await runImport(memoryDb(), github); // synthetic transport run for baseline
    assert.equal(view.status, 'completed');

    const db = memoryDb();
    const service = makeService(db, fixedSource(liveTransport(github, undefined, { seen })));
    service.start(github.repo.owner, github.repo.name);
    await service.idle();
    assert.ok(seen.length >= 14);
    for (const call of seen) {
      assert.equal(call.method, 'GET');
      assert.equal(call.redirect, 'error');
      assert.equal(call.body, undefined);
      assert.equal(new URL(call.url).origin, 'https://api.github.com');
      assert.equal(call.headers['authorization'], undefined, 'no token configured, so no Authorization header');
      assert.equal(call.headers['accept'], 'application/vnd.github+json');
    }
  });

  it('refuses any host other than https://api.github.com before sending anything', async () => {
    const { fetchImpl, calls } = scriptedFetch([{}]);
    const live = new FetchTransport({ fetchImpl, token: 'secret-token-value' });
    const guarded = new ReadOnlyGuard(new SyntheticGitHub());
    for (const bad of [
      'https://evil.test/repos/a/b',
      'http://api.github.com/repos/a/b',
      'https://user:pw@api.github.com/repos/a/b',
      'https://api.github.com.evil.test/repos/a/b',
      'https://api.github.com:8443/repos/a/b',
      'https://raw.githubusercontent.com/a/b/main/x',
      'https://github.com/a/b',
    ]) {
      await assert.rejects(live.get(new URL(bad), REQ), (e: unknown) => e instanceof TransportError && e.code === 'blocked', bad);
      await assert.rejects(guarded.get(new URL(bad), REQ), (e: unknown) => e instanceof TransportError && e.code === 'blocked', bad);
    }
    assert.equal(calls.length, 0, 'fetch was never called, so the token never left the process');
  });

  it('the transport interface has no way to express a write', () => {
    const transport: Transport = new SyntheticGitHub();
    assert.deepEqual(Object.getOwnPropertyNames(Object.getPrototypeOf(transport)).filter((n) => /post|put|patch|delete|write/i.test(n)), []);
    assert.equal(transport.get.length <= 2, true);
  });

  it('rejects unsafe repository names, branch names and SHAs without making a request', async () => {
    const { client, calls } = liveClient([{}]);
    const blocked = (e: unknown): boolean => e instanceof GitHubError && e.code === 'blocked';
    await assert.rejects(async () => client.getRepository('a', '..'), blocked);
    await assert.rejects(async () => client.getRepository('a/b', 'c'), blocked);
    await assert.rejects(async () => client.listCommits('a/b/c', 'f'.repeat(40), 1), blocked);
    await assert.rejects(async () => client.listCommits('a/b', 'not-a-sha', 1), blocked);
    await assert.rejects(async () => client.getBlob('a/b', '../../x'), blocked);
    await assert.rejects(async () => client.getBranch('a/b', '../x'), blocked);
    await assert.rejects(async () => client.getBranch('a/b', ''), blocked);
    await assert.rejects(async () => client.getBranch('a/b', 'x\u0000y'), blocked);
    assert.equal(calls.length, 0);
  });

  it('percent-encodes each segment of a branch name', async () => {
    const { client, calls } = liveClient([{ status: 404 }]);
    await assert.rejects(client.getBranch('a/b', 'feature/new thing#1'));
    assert.equal(new URL(calls[0]!.url).pathname, '/repos/a/b/branches/feature/new%20thing%231');
  });
});

describe('Response handling', () => {
  it('maps statuses to error codes', async () => {
    for (const [status, code] of [[404, 'not_found'], [403, 'forbidden'], [401, 'http_error'], [418, 'http_error']] as const) {
      const { client } = liveClient([{ status }]);
      await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === code, String(status));
    }
  });

  it('treats a body that is not JSON, or has the wrong shape, as invalid_response', async () => {
    for (const body of ['<html>nope</html>', '{"id":"not a number"}', '[]', 'null']) {
      const { client } = liveClient([{ body }]);
      await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === 'invalid_response', body);
    }
  });

  it('strips undeclared fields, including emails and avatar URLs', async () => {
    const { client } = liveClient([{ body: JSON.stringify({ id: 1, full_name: 'a/b', private: false, archived: false, default_branch: 'main', license: null, owner: { email: 'x@y.invalid' } }) }]);
    const page = await client.getRepository('a', 'b');
    assert.equal(JSON.stringify(page.data).includes('invalid'), false);
  });

  it('enforces the response size cap', async () => {
    const { client } = liveClient([{ body: OK_REPO + ' '.repeat(5000) }], { maxBytes: 1000 });
    await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === 'response_too_large');
  });

  it('retries a 5xx once with a short backoff, and counts the retry against the budget', async () => {
    const { client, calls, sleeps } = liveClient([{ status: 502 }, {}]);
    const page = await client.getRepository('a', 'b');
    assert.equal(page.data.full_name, 'a/b');
    assert.equal(calls.length, 2);
    assert.deepEqual(sleeps, [250]);
    assert.equal(client.requestsUsed, 2);
  });

  it('gives up after one retry', async () => {
    const { client, calls } = liveClient([{ status: 500 }, { status: 500 }, {}]);
    await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === 'upstream_error');
    assert.equal(calls.length, 2);
  });

  it('reports network failures and timeouts without leaking details', async () => {
    const failing = (error: Error): typeof fetch => (async () => { throw error; }) as unknown as typeof fetch;
    for (const [error, code] of [[new TypeError('connect ECONNRESET secret.example'), 'upstream_error'], [Object.assign(new Error('t'), { name: 'TimeoutError' }), 'timeout']] as const) {
      const client = new GitHubClient({ transport: new FetchTransport({ fetchImpl: failing(error), token: 'tok' }), budget: new RequestBudget(5), sleep: async () => {} });
      await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => {
        assert.ok(e instanceof GitHubError);
        assert.equal(e.code, code);
        assert.equal(e.message.includes('secret.example'), false);
        assert.equal(e.message.includes('tok'), false);
        return true;
      });
    }
  });

  it('stops at the request budget and never sends the extra request', async () => {
    const { client, calls } = liveClient([{}], { budget: 2 });
    await client.getRepository('a', 'b');
    await client.getRepository('a', 'b');
    await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === 'request_budget_exhausted');
    assert.equal(calls.length, 2);
  });
});

describe('Rate-limit state comes only from live responses', () => {
  it('a live response with remaining 0 blocks later requests until the reset time without calling fetch', async () => {
    const { client, calls } = liveClient([{ headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inSeconds(3600) } }]);
    await client.getRepository('a', 'b');
    assert.equal(client.rateLimit?.remaining, 0);
    await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => {
      assert.ok(e instanceof GitHubError);
      assert.equal(e.code, 'rate_limited');
      assert.equal(e.resetAt, new Date((Math.floor(NOW.getTime() / 1000) + 3600) * 1000).toISOString());
      return true;
    });
    assert.equal(calls.length, 1);
  });

  it('a live 403 with an exhausted limit waits briefly and retries once when the reset is near', async () => {
    const limited = { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inSeconds(3) } };
    const { client, calls, sleeps } = liveClient([limited, {}]);
    const page = await client.getRepository('a', 'b');
    assert.equal(page.data.full_name, 'a/b');
    assert.equal(calls.length, 2);
    assert.deepEqual(sleeps, [3000]);
  });

  it('never sleeps longer than 10 seconds: a distant reset is reported as rate_limited', async () => {
    const limited = { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': inSeconds(1800) } };
    const { client, calls, sleeps } = liveClient([limited, {}]);
    await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === 'rate_limited' && e.resetAt !== null);
    assert.equal(calls.length, 1);
    assert.deepEqual(sleeps, []);
  });

  it('honors retry-after on a live 429', async () => {
    const { client, sleeps } = liveClient([{ status: 429, headers: { 'retry-after': '2' } }, {}]);
    await client.getRepository('a', 'b');
    assert.deepEqual(sleeps, [2000]);
  });

  it('a live 403 without any limit evidence is forbidden, not rate_limited', async () => {
    const { client } = liveClient([{ status: 403 }]);
    await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === 'forbidden');
  });
});

describe('Recorded replay never uses captured rate-limit headers as current limits (item 6)', () => {
  const manifest: FixtureManifest = {
    format: 1,
    name: 'unit',
    sourceUrl: 'https://github.com/a/b',
    capturedAt: T0,
    capturedWith: 'test',
    apiVersion: '2022-11-28',
    projection: 'test',
    license: { spdx: null, note: 'test' },
    requests: [],
  };
  const exhausted = { limit: 60, remaining: 0, resetAt: new Date(NOW.getTime() + 3_600_000).toISOString() };

  it('ignores rate-limit state offered by a non-live transport', async () => {
    const hostile: Transport = {
      origin: 'recorded_github',
      get: async (): Promise<RawResponse> => ({ status: 200, headers: {}, body: OK_REPO, receivedAt: T0, rateLimit: exhausted }),
    };
    const client = new GitHubClient({ transport: hostile, budget: new RequestBudget(5), now: () => NOW });
    await client.getRepository('a', 'b');
    await client.getRepository('a', 'b');
    assert.equal(client.rateLimit, null);
    assert.equal(client.requestsUsed, 2);
  });

  it('a recorded 403 is forbidden, even if its captured headers said the limit was exhausted', async () => {
    const replay = RecordedTransport.fromEntries(manifest, [
      { key: 'GET /repos/a/b', status: 403, receivedAt: T0, link: null, capturedRateLimit: exhausted, body: null },
    ]);
    const client = new GitHubClient({ transport: replay, budget: new RequestBudget(5), now: () => NOW });
    await assert.rejects(client.getRepository('a', 'b'), (e: unknown) => e instanceof GitHubError && e.code === 'forbidden');
  });

  it('replays a fixture captured with remaining 0 to completion and records no live limit', async () => {
    const github = new SyntheticGitHub();
    github.reportRateLimit = exhausted;
    const { dir, replay } = await recordSynthetic(github);

    // The capture really did contain an exhausted limit, so this test is not vacuous.
    const captured = readdirSync(join(dir, 'responses')).map((f) => JSON.parse(readFileSync(join(dir, 'responses', f), 'utf8')) as { capturedRateLimit: { remaining: number } | null });
    assert.ok(captured.length > 5);
    assert.ok(captured.every((c) => c.capturedRateLimit?.remaining === 0));

    const db = memoryDb();
    const service = makeService(db, fixedSource(replay, replay.replaySource), { now: () => NOW });
    const started = service.start(github.repo.owner, github.repo.name);
    await service.idle();
    const view = getCollection(db, started.collectionId)!;
    assert.equal(view.status, 'completed');
    assert.equal(view.dataOrigin, 'recorded_github');
    assert.equal(view.rateLimitObserved, null);
    assert.equal(view.coverage.some((c) => c.errorCode === 'rate_limited'), false);
    assert.equal(view.requestsUsed, 17, 'requests are counted against the local budget as usual');
  });

  it('a replay fails loudly on a request that was not captured', async () => {
    const replay = RecordedTransport.fromEntries(manifest, []);
    await assert.rejects(replay.get(new URL('https://api.github.com/repos/a/b'), REQ), /No recorded response/);
  });
});

describe('Token handling', () => {
  const CANARY = 'ghp_CANARY0123456789abcdefghijklmnopqrstu';

  it('sends the token only to api.github.com and never stores, logs or returns it', async () => {
    const github = new SyntheticGitHub();
    const seen: Array<{ url: string; method: string | undefined; headers: Record<string, string>; redirect: string | undefined; body: unknown }> = [];
    const logs: Array<Record<string, unknown>> = [];
    const db = memoryDb();
    const service = makeService(db, fixedSource(liveTransport(github, CANARY, { seen })), { log: (e) => logs.push(e) });
    const ok = service.start(github.repo.owner, github.repo.name);
    await service.idle();

    // A second, failing import over the same token path.
    const failing = new SyntheticGitHub(defaultRepo({ owner: 'other-org', name: 'broken' }));
    failing.overrides.push(() => ({ status: 500, headers: {}, body: '{}', receivedAt: T0, rateLimit: null }));
    const failService = makeService(db, fixedSource(liveTransport(failing, CANARY, { seen })), { log: (e) => logs.push(e), sleep: async () => {} });
    const bad = failService.start('other-org', 'broken');
    await failService.idle();

    assert.ok(seen.length > 14);
    assert.ok(seen.every((c) => c.headers['authorization'] === `Bearer ${CANARY}`), 'the token is attached, so this test is not vacuous');
    assert.ok(seen.every((c) => new URL(c.url).origin === 'https://api.github.com'));

    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map((t) => t.name);
    const stored = JSON.stringify(tables.map((t) => db.prepare(`SELECT * FROM ${t}`).all()));
    const views = JSON.stringify([getCollection(db, ok.collectionId), getCollection(db, bad.collectionId)]);
    assert.equal(getCollection(db, bad.collectionId)?.status, 'failed');
    for (const [label, text] of [['database', stored], ['logs', JSON.stringify(logs)], ['api views', views]] as const) {
      assert.equal(text.includes(CANARY), false, `${label} contain the token`);
      assert.equal(text.includes('CANARY'), false, `${label} contain part of the token`);
    }
  });

  it('configuration errors name the variable and never echo its value', () => {
    assert.throws(() => loadEnv({ GITHUB_TOKEN: CANARY, REVENANT_PORT: 'not-a-port' }), (e: unknown) => {
      const message = (e as Error).message;
      assert.match(message, /REVENANT_PORT/);
      assert.equal(message.includes(CANARY), false);
      assert.equal(message.includes('not-a-port'), false);
      return true;
    });
    assert.equal(loadEnv({ GITHUB_TOKEN: CANARY }).githubToken, CANARY);
    assert.equal(loadEnv({ GITHUB_TOKEN: '' }).githubToken, undefined);
    assert.equal(loadEnv({}).dbPath, './data/revenant.db');
  });
});

describe('Limits', () => {
  it('accept documented defaults and reject values outside 1..maximum', () => {
    assert.deepEqual({ ...resolveLimits() }, { commits: 100, tags: 30, releases: 20, files: 30, fileBytes: 102400, ciRuns: 50, ciJobRuns: 8, pullRequests: 50, issues: 50 });
    assert.equal(resolveLimits({ ciJobRuns: 20, ciRuns: 100 }).ciJobRuns, 20);
    assert.equal(resolveLimits({ files: 100, fileBytes: 512 * 1024 }).files, 100);
    for (const bad of [{ files: 0 }, { files: 101 }, { commits: 101 }, { fileBytes: 512 * 1024 + 1 }, { tags: 1.5 }, { releases: -1 }, { ciJobRuns: 21 }, { ciRuns: 0 }, { pullRequests: 101 }, { issues: 101 }]) {
      assert.throws(() => resolveLimits(bad), RangeError, JSON.stringify(bad));
    }
  });
});
