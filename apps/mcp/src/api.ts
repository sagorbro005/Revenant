// Read-only HTTP client for the local REVENANT API. Every JSON response is validated against @revenant/contracts.
// There is no method for POST or any other write: the MCP server cannot start imports or verification runs.
import { ApiErrorSchema } from '@revenant/contracts';
import type { z } from 'zod';

export const DEFAULT_API_URL = 'http://127.0.0.1:4180';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export type FetchLike = (url: string, init: { method: 'GET'; headers: Record<string, string>; signal: AbortSignal; redirect: 'error' }) => Promise<Response>;

export class ApiFailure extends Error {
  readonly code: string;
  readonly status: number | null;
  constructor(code: string, message: string, status: number | null = null) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** Accepts only http://<loopback>:<port> with no path, query, fragment or credentials. Hosting is out of scope. */
export function parseApiBase(raw: string | undefined): URL {
  const text = raw === undefined || raw.trim() === '' ? DEFAULT_API_URL : raw.trim();
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error('REVENANT_API_URL is not a valid URL.');
  }
  if (url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) throw new Error('REVENANT_API_URL must be http:// on a loopback address (127.0.0.1, localhost or [::1]).');
  if (url.username !== '' || url.password !== '' || (url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    throw new Error('REVENANT_API_URL must not contain credentials, a path, a query or a fragment.');
  }
  return url;
}

export class RevenantApi {
  readonly base: URL;
  readonly #fetch: FetchLike;
  readonly #timeoutMs: number;

  constructor(base: URL, fetchImpl: FetchLike = (u, i) => fetch(u, i), timeoutMs = 20_000) {
    this.base = base;
    this.#fetch = fetchImpl;
    this.#timeoutMs = timeoutMs;
  }

  get origin(): string {
    return this.base.origin;
  }

  /** Raw bytes and headers of a GET. Non-2xx answers become ApiFailure with the API's own error code. */
  async get(path: string): Promise<{ bytes: Buffer; headers: Headers }> {
    if (!path.startsWith('/api/')) throw new ApiFailure('invalid_path', 'Only /api/ paths are requested.');
    const url = new URL(path, this.base).toString();
    let res: Response;
    try {
      res = await this.#fetch(url, { method: 'GET', headers: { accept: 'application/json, text/plain' }, signal: AbortSignal.timeout(this.#timeoutMs), redirect: 'error' });
    } catch {
      throw new ApiFailure('api_unreachable', `The REVENANT API is not reachable at ${this.origin}. Start it in the REVENANT workspace with: npm start`);
    }
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > MAX_RESPONSE_BYTES) throw new ApiFailure('response_too_large', `The API response is larger than ${MAX_RESPONSE_BYTES} bytes.`, res.status);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_RESPONSE_BYTES) throw new ApiFailure('response_too_large', `The API response is larger than ${MAX_RESPONSE_BYTES} bytes.`, res.status);
    if (!res.ok) {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(bytes.toString('utf8'));
      } catch {
        // not JSON
      }
      const err = ApiErrorSchema.safeParse(parsed);
      if (err.success) throw new ApiFailure(err.data.error.code, err.data.error.message, res.status);
      throw new ApiFailure('api_error', `The API answered HTTP ${res.status}.`, res.status);
    }
    return { bytes, headers: res.headers };
  }

  /** GET, parse JSON and validate with a contract schema. Returns both the raw value and the validated one. */
  async json<S extends z.ZodType>(path: string, schema: S): Promise<{ raw: unknown; data: z.infer<S> }> {
    const { bytes } = await this.get(path);
    let raw: unknown;
    try {
      raw = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new ApiFailure('contract_mismatch', `The API response for ${path.split('?')[0]} is not JSON.`);
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const where = parsed.error.issues.slice(0, 3).map((i) => i.path.join('.') || '(root)').join(', ');
      throw new ApiFailure('contract_mismatch', `The API response for ${path.split('?')[0]} does not match the REVENANT contract (at ${where}). It is not reported.`);
    }
    return { raw, data: parsed.data };
  }
}
