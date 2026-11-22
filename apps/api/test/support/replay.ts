import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_REQUEST_BUDGET } from '../../src/config.ts';
import { GitHubClient, RequestBudget } from '../../src/github/client.ts';
import { RecordedTransport, RecordingTransport } from '../../src/github/recorded.ts';
import { FetchTransport } from '../../src/github/transport.ts';
import type { Transport } from '../../src/github/transport.ts';
import { collect } from '../../src/ingest/collect.ts';
import { resolveLimits } from '../../src/config.ts';
import type { Limits } from '../../src/config.ts';
import type { SyntheticGitHub } from './synthetic-github.ts';

export function tempDir(prefix = 'revenant-test-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/**
 * Records a synthetic repository into a fixture directory, as the capture command does for the live API,
 * then returns a replay transport for it.
 */
export async function recordSynthetic(github: SyntheticGitHub, limits: Partial<Limits> = {}, into?: string): Promise<{ dir: string; replay: RecordedTransport }> {
  const recording = new RecordingTransport(github);
  const client = new GitHubClient({ transport: recording, budget: new RequestBudget(DEFAULT_REQUEST_BUDGET) });
  const result = await collect({
    client,
    owner: github.repo.owner,
    name: github.repo.name,
    limits: resolveLimits(limits),
    findStoredBlob: () => null,
  });
  if (result.status !== 'completed') throw new Error(`recording failed: ${result.errorCode}`);
  const dir = into ?? tempDir();
  recording.write(dir, {
    name: 'synthetic-capture',
    sourceUrl: `https://github.com/${github.repo.owner}/${github.repo.name}`,
    capturedAt: github.now,
    capturedWith: 'test',
    apiVersion: '2022-11-28',
    projection: 'schema-projected',
    license: { spdx: github.repo.license, note: 'synthetic' },
  });
  return { dir, replay: RecordedTransport.fromDirectory(dir) };
}

/** A fetch implementation that answers from a SyntheticGitHub, so the real FetchTransport code path runs. */
export function fetchBackedBy(
  github: SyntheticGitHub,
  options: { rateLimit?: { limit: number; remaining: number; resetEpochSeconds: number }; seen?: Array<{ url: string; method: string | undefined; headers: Record<string, string>; redirect: string | undefined; body: unknown }> } = {},
): typeof fetch {
  return (async (input: URL | string | Request, init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(String(input));
    options.seen?.push({
      url: url.toString(),
      method: init?.method,
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      redirect: init?.redirect,
      body: init?.body,
    });
    const raw = await github.get(url, { headers: {}, signal: new AbortController().signal, maxBytes: 1 << 20 });
    const headers = new Headers();
    if (raw.headers['link'] !== undefined) headers.set('link', raw.headers['link']);
    if (options.rateLimit !== undefined) {
      headers.set('x-ratelimit-limit', String(options.rateLimit.limit));
      headers.set('x-ratelimit-remaining', String(options.rateLimit.remaining));
      headers.set('x-ratelimit-reset', String(options.rateLimit.resetEpochSeconds));
    }
    return new Response(raw.body, { status: raw.status, headers });
  }) as typeof fetch;
}

export function liveTransport(github: SyntheticGitHub, token?: string, extra: Parameters<typeof fetchBackedBy>[1] = {}): Transport {
  return new FetchTransport({ fetchImpl: fetchBackedBy(github, extra), token, now: () => new Date(github.now) });
}
