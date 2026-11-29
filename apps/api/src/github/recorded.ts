// Replay and capture of GitHub responses.
// Replay never reports rate-limit state: captured x-ratelimit values are provenance, not current limits.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { projectForRecording } from './schemas.ts';
import { TransportError } from './transport.ts';
import type { LiveRateLimit, RawResponse, Transport, TransportRequest } from './transport.ts';

const LiveRateLimitSchema = z.object({
  limit: z.number().int().nullable(),
  remaining: z.number().int().nonnegative(),
  resetAt: z.string().nullable(),
});

export const FixtureManifestSchema = z.object({
  format: z.literal(1),
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  sourceUrl: z.string().url(),
  capturedAt: z.string(),
  capturedWith: z.string(),
  apiVersion: z.string(),
  projection: z.string(),
  license: z.object({ spdx: z.string().nullable(), note: z.string() }),
  requests: z.array(z.object({ key: z.string(), file: z.string().regex(/^responses\/[0-9]{3}\.json$/) })),
});
export type FixtureManifest = z.infer<typeof FixtureManifestSchema>;

const FixtureResponseSchema = z.object({
  key: z.string(),
  status: z.number().int(),
  receivedAt: z.string(),
  link: z.string().nullable(),
  /** Provenance only. Never used as a current limit. */
  capturedRateLimit: LiveRateLimitSchema.nullable(),
  body: z.unknown(),
});
type FixtureResponse = z.infer<typeof FixtureResponseSchema>;

export function requestKey(url: URL): string {
  const params = [...url.searchParams.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = params.map(([k, v]) => `${k}=${v}`).join('&');
  return query === '' ? `GET ${url.pathname}` : `GET ${url.pathname}?${query}`;
}

export class RecordedTransport implements Transport {
  readonly origin = 'recorded_github' as const;
  readonly manifest: FixtureManifest;
  /** `name@<first 16 hex of the manifest SHA-256>`. Stored on every replayed collection. */
  readonly replaySource: string;
  readonly #byKey = new Map<string, FixtureResponse>();

  private constructor(manifest: FixtureManifest, replaySource: string, responses: FixtureResponse[]) {
    this.manifest = manifest;
    this.replaySource = replaySource;
    for (const r of responses) this.#byKey.set(r.key, r);
  }

  static fromDirectory(dir: string): RecordedTransport {
    const manifestText = readFileSync(join(dir, 'manifest.json'), 'utf8');
    const manifest = FixtureManifestSchema.parse(JSON.parse(manifestText));
    const digest = createHash('sha256').update(manifestText, 'utf8').digest('hex').slice(0, 16);
    const responses = manifest.requests.map((entry) => {
      const parsed = FixtureResponseSchema.parse(JSON.parse(readFileSync(join(dir, entry.file), 'utf8')));
      if (parsed.key !== entry.key) throw new Error(`Fixture ${manifest.name}: ${entry.file} does not match its manifest key.`);
      return parsed;
    });
    return new RecordedTransport(manifest, `${manifest.name}@${digest}`, responses);
  }

  /** Builds a transport from in-memory responses. Used by tests to craft fixtures. */
  static fromEntries(manifest: FixtureManifest, responses: FixtureResponse[]): RecordedTransport {
    return new RecordedTransport(manifest, `${manifest.name}@memory`, responses);
  }

  get(url: URL, _request: TransportRequest): Promise<RawResponse> {
    const key = requestKey(url);
    const hit = this.#byKey.get(key);
    if (hit === undefined) {
      // Fail loudly. A replay must never silently succeed on a request that was not captured.
      return Promise.reject(new TransportError('not_recorded', `No recorded response for ${key}.`));
    }
    return Promise.resolve({
      status: hit.status,
      headers: hit.link === null ? {} : { link: hit.link },
      body: hit.body === null || hit.body === undefined ? '{}' : JSON.stringify(hit.body),
      receivedAt: hit.receivedAt,
      rateLimit: null, // never replay captured limits as current state
    });
  }
}

export type { FixtureResponse };

/** Wraps a live transport and keeps schema-projected copies of what it returns. */
export class RecordingTransport implements Transport {
  readonly origin: Transport['origin'];
  readonly #inner: Transport;
  readonly #entries = new Map<string, FixtureResponse>();

  constructor(inner: Transport) {
    this.#inner = inner;
    this.origin = inner.origin;
  }

  async get(url: URL, request: TransportRequest): Promise<RawResponse> {
    const response = await this.#inner.get(url, request);
    const key = requestKey(url);
    let body: unknown = null;
    if (response.status === 200) {
      try {
        body = projectForRecording(url.pathname, JSON.parse(response.body));
      } catch {
        body = null;
      }
    }
    const capturedRateLimit: LiveRateLimit | null = response.rateLimit;
    this.#entries.set(key, {
      key,
      status: response.status,
      receivedAt: response.receivedAt,
      link: response.headers['link'] ?? null,
      capturedRateLimit,
      body,
    });
    return response;
  }

  get entryCount(): number {
    return this.#entries.size;
  }

  /** Writes manifest.json and responses/NNN.json under `dir`. Returns the manifest. */
  write(dir: string, meta: Omit<FixtureManifest, 'format' | 'requests'>): FixtureManifest {
    mkdirSync(join(dir, 'responses'), { recursive: true });
    const requests: FixtureManifest['requests'] = [];
    let n = 0;
    for (const entry of this.#entries.values()) {
      n += 1;
      const file = `responses/${String(n).padStart(3, '0')}.json`;
      writeFileSync(join(dir, file), `${JSON.stringify(entry, null, 2)}\n`, 'utf8');
      requests.push({ key: entry.key, file });
    }
    const manifest: FixtureManifest = { format: 1, ...meta, requests };
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    return manifest;
  }
}
