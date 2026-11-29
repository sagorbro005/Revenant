import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli.ts';
import { loadEnv } from '../src/config.ts';
import { getCollection, listCollections } from '../src/db/store.ts';
import type { RawResponse, Transport } from '../src/github/transport.ts';
import { memoryDb } from './support/helpers.ts';
import { liveTransport, recordSynthetic, tempDir } from './support/replay.ts';
import { SyntheticGitHub } from './support/synthetic-github.ts';

function harness(fixturesDir = tempDir(), liveTransportFactory?: () => Transport) {
  const db = memoryDb();
  const out: string[] = [];
  const err: string[] = [];
  const run = (args: string[]) =>
    runCli(args, { env: loadEnv({}), fixturesDir, out: (l) => out.push(l), err: (l) => err.push(l), db, ...(liveTransportFactory === undefined ? {} : { liveTransport: liveTransportFactory }) });
  return { db, out, err, run, fixturesDir };
}

describe('CLI', () => {
  it('replays a recorded fixture without the network and prints provenance, coverage and the repair flag', async () => {
    const fixturesDir = tempDir();
    const github = new SyntheticGitHub();
    await recordSynthetic(github, {}, join(fixturesDir, 'synthetic-capture'));
    const neverCalled = (): Transport => {
      throw new Error('the live transport must not be created for a replay');
    };
    const h = harness(fixturesDir, neverCalled);
    const code = await h.run(['import', '--recorded', 'synthetic-capture']);
    const text = h.out.join('\n');
    assert.equal(code, 0, h.err.join('\n'));
    assert.match(text, /\[completed\]/);
    assert.match(text, /data origin  recorded_github  \(replay of synthetic-capture@[0-9a-f]{16}\)/);
    assert.match(text, /repair input NO\. Bounded file selection/);
    assert.match(text, /issues\s+complete/);
    assert.match(text, /ci_runs\s+complete/);
    assert.match(text, /ci_jobs\s+complete/);
    assert.match(text, /omissions\s+.*too_large 1/);
    assert.equal(listCollections(h.db)[0]?.dataOrigin, 'recorded_github');
  });

  it('lists and shows collections', async () => {
    const fixturesDir = tempDir();
    await recordSynthetic(new SyntheticGitHub(), {}, join(fixturesDir, 'synthetic-capture'));
    const h = harness(fixturesDir);
    await h.run(['import', '--recorded', 'synthetic-capture']);
    const id = listCollections(h.db)[0]!.id;
    h.out.length = 0;
    assert.equal(await h.run(['list']), 0);
    assert.match(h.out.join('\n'), new RegExp(`${id}\\s+completed\\s+recorded_github`));
    h.out.length = 0;
    assert.equal(await h.run(['show', id]), 0);
    assert.match(h.out.join('\n'), new RegExp(`Collection ${id}`));
    assert.equal(await h.run(['show', 'col_missing']), 1);
  });

  it('rejects bad URLs and fixture names before doing anything', async () => {
    const h = harness(tempDir(), () => {
      throw new Error('no network for a rejected URL');
    });
    assert.equal(await h.run(['import', 'https://evil.test/a/b']), 2);
    assert.match(h.err.join('\n'), /rejected \(unsupported_host\)/);
    assert.equal(await h.run(['import']), 2);
    assert.equal(await h.run(['import', '--recorded', '../etc']), 2);
    assert.equal(await h.run(['import', '--recorded', 'does-not-exist']), 1);
    assert.equal(await h.run(['frobnicate']), 2);
    assert.equal(await h.run(['import', 'https://github.com/a/b', '--files', '0']), 1);
    assert.equal(listCollections(h.db).length, 0);
  });

  it('captures a live import into a fixture, refuses to overwrite it, and the replay has identical fingerprints', async () => {
    const fixturesDir = tempDir();
    const github = new SyntheticGitHub();
    const h = harness(fixturesDir, () => liveTransport(github, undefined, { rateLimit: { limit: 60, remaining: 30, resetEpochSeconds: 1_900_000_000 } }));
    assert.equal(await h.run(['capture', 'https://github.com/synthetic-org/synthetic-app', '--name', 'captured-sample']), 0, h.err.join('\n'));
    const dir = join(fixturesDir, 'captured-sample');
    assert.ok(existsSync(join(dir, 'manifest.json')));
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.capturedAt, github.now);
    assert.equal(manifest.license.spdx, 'MIT');
    assert.match(manifest.projection, /never replayed as current limits/);

    // Captured limit headers are kept as provenance only.
    const first = JSON.parse(readFileSync(join(dir, readdirSync(join(dir, 'responses')).map((f) => `responses/${f}`)[0]!), 'utf8'));
    assert.equal(first.capturedRateLimit.remaining, 30);

    h.err.length = 0;
    assert.equal(await h.run(['capture', 'https://github.com/synthetic-org/synthetic-app', '--name', 'captured-sample']), 1);
    assert.match(h.err.join('\n'), /Refusing to overwrite/);

    assert.equal(await h.run(['import', '--recorded', 'captured-sample']), 0);
    const [replay, live] = listCollections(h.db).map((c) => getCollection(h.db, c.id)!);
    // listCollections is newest first, so the replay comes first.
    assert.equal(replay!.dataOrigin, 'recorded_github');
    assert.equal(live!.dataOrigin, 'live_github');
    assert.deepEqual(replay!.fingerprints, live!.fingerprints);
    assert.equal(replay!.rateLimitObserved, null);
    assert.equal(live!.rateLimitObserved?.remaining, 30);
  });

  it('prints the live rate limit', async () => {
    const reset = Math.floor(Date.now() / 1000) + 600;
    const stub: Transport = {
      origin: 'live_github',
      get: async (): Promise<RawResponse> => ({
        status: 200,
        headers: {},
        body: JSON.stringify({ resources: { core: { limit: 60, remaining: 53, reset } } }),
        receivedAt: new Date().toISOString(),
        rateLimit: null,
      }),
    };
    const h = harness(tempDir(), () => stub);
    assert.equal(await h.run(['rate-limit']), 0);
    assert.match(h.out.join('\n'), /core: 53 of 60 remaining, resets .* \(token not set\)/);
  });
});
