// Transport layer for the read-only GitHub client.
// The interface has no method parameter, so a write request cannot be expressed through it.

import type { DataOrigin } from '@revenant/contracts';

export const GITHUB_API_ORIGIN = 'https://api.github.com';

/** Rate-limit state observed from a live response. Only live transports may produce it. */
export interface LiveRateLimit {
  readonly limit: number | null;
  readonly remaining: number;
  /** ISO time when the window resets. */
  readonly resetAt: string | null;
}

export interface RawResponse {
  readonly status: number;
  /** Lower-cased names. Only `link`, `retry-after` and `etag` are ever present. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /** ISO time the response was received (live) or originally captured (recorded). */
  readonly receivedAt: string;
  /** Current rate-limit state. Always null for recorded and synthetic transports. */
  readonly rateLimit: LiveRateLimit | null;
}

export interface TransportRequest {
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly maxBytes: number;
}

export interface Transport {
  readonly origin: DataOrigin;
  get(url: URL, request: TransportRequest): Promise<RawResponse>;
}

/** `not_recorded`: a replayed capture has no response for this request (it was made before the endpoint was collected). */
export type TransportErrorCode = 'network' | 'timeout' | 'response_too_large' | 'blocked' | 'not_recorded';

export class TransportError extends Error {
  readonly code: TransportErrorCode;
  constructor(code: TransportErrorCode, message: string) {
    super(message);
    this.name = 'TransportError';
    this.code = code;
  }
}

/** Rejects any request that is not a plain HTTPS URL on the GitHub API origin. */
export function assertAllowedUrl(url: URL): void {
  if (url.origin !== GITHUB_API_ORIGIN || url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new TransportError('blocked', 'Only https://api.github.com is allowed.');
  }
}

export class ReadOnlyGuard implements Transport {
  readonly origin: DataOrigin;
  readonly #inner: Transport;
  constructor(inner: Transport) {
    this.#inner = inner;
    this.origin = inner.origin;
  }
  async get(url: URL, request: TransportRequest): Promise<RawResponse> {
    assertAllowedUrl(url);
    return this.#inner.get(url, request);
  }
}

export interface FetchTransportOptions {
  readonly token?: string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
}

const USER_AGENT = 'revenant-ingest/0.1 (read-only)';

/** Live transport. Always GET, never follows redirects, never sends a body. */
export class FetchTransport implements Transport {
  readonly origin = 'live_github' as const;
  readonly #token: string | undefined;
  readonly #fetch: typeof fetch;
  readonly #now: () => Date;

  constructor(options: FetchTransportOptions = {}) {
    this.#token = options.token;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#now = options.now ?? (() => new Date());
  }

  async get(url: URL, request: TransportRequest): Promise<RawResponse> {
    assertAllowedUrl(url);
    const headers: Record<string, string> = {
      ...request.headers,
      'user-agent': USER_AGENT,
    };
    if (this.#token !== undefined) headers['authorization'] = `Bearer ${this.#token}`;

    let response: Response;
    try {
      response = await this.#fetch(url, { method: 'GET', headers, redirect: 'error', signal: request.signal });
    } catch (error) {
      // Report only the error class. Messages from fetch can include request details.
      const name = error instanceof Error ? error.name : 'Error';
      if (name === 'AbortError' || name === 'TimeoutError') throw new TransportError('timeout', 'The request timed out.');
      throw new TransportError('network', `The request failed (${name}).`);
    }

    const body = await readCapped(response, request.maxBytes);
    const kept: Record<string, string> = {};
    for (const name of ['link', 'retry-after', 'etag']) {
      const value = response.headers.get(name);
      if (value !== null) kept[name] = value;
    }
    return {
      status: response.status,
      headers: kept,
      body,
      receivedAt: this.#now().toISOString(),
      rateLimit: parseRateLimit(response.headers),
    };
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new TransportError('response_too_large', 'The response is larger than the allowed size.');
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let step: Awaited<ReturnType<typeof reader.read>>;
    try {
      step = await reader.read();
    } catch (error) {
      const name = error instanceof Error ? error.name : 'Error';
      if (name === 'AbortError' || name === 'TimeoutError') throw new TransportError('timeout', 'The request timed out.');
      throw new TransportError('network', `The response could not be read (${name}).`);
    }
    if (step.done) break;
    total += step.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new TransportError('response_too_large', 'The response is larger than the allowed size.');
    }
    chunks.push(step.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function parseRateLimit(headers: Headers): LiveRateLimit | null {
  const remainingRaw = headers.get('x-ratelimit-remaining');
  if (remainingRaw === null) return null;
  const remaining = Number(remainingRaw);
  if (!Number.isInteger(remaining) || remaining < 0) return null;
  const limitRaw = headers.get('x-ratelimit-limit');
  const resetRaw = headers.get('x-ratelimit-reset');
  const limit = limitRaw !== null && Number.isInteger(Number(limitRaw)) ? Number(limitRaw) : null;
  const resetSeconds = resetRaw !== null ? Number(resetRaw) : Number.NaN;
  const resetAt = Number.isFinite(resetSeconds) ? new Date(resetSeconds * 1000).toISOString() : null;
  return { limit, remaining, resetAt };
}
