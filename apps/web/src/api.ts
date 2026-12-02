// Typed API client. Every response is parsed with the shared contracts; a mismatch is an error, never a partial render.
import {
  ApiErrorSchema,
  CollectionListSchema,
  CollectionViewSchema,
  DemoFileSchema,
  DemoInfoSchema,
  VerificationSchema,
  VerificationStartedSchema,
  FindingsResponseSchema,
  HistoryResponseSchema,
  ImportStartedSchema,
  RecordListSchema,
  RecordViewSchema,
} from '@revenant/contracts';
import type { z } from 'zod';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export function asApiError(e: unknown): ApiError {
  return e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected error', 0);
}

async function call<S extends z.ZodType>(path: string, schema: S, init?: { method: 'POST'; body: unknown }): Promise<z.output<S>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? 'GET',
      headers: init === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
      ...(init === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch {
    throw new ApiError('network_error', 'The REVENANT server could not be reached. Is it running?', 0);
  }
  let json: unknown;
  try {
    json = JSON.parse(await res.text());
  } catch {
    throw new ApiError('invalid_response', 'The server did not return JSON.', res.status);
  }
  if (!res.ok) {
    const e = ApiErrorSchema.safeParse(json);
    throw e.success ? new ApiError(e.data.error.code, e.data.error.message, res.status) : new ApiError(`http_${res.status}`, `HTTP ${res.status}`, res.status);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new ApiError('invalid_response', 'The server response did not match the expected shape.', res.status);
  return parsed.data;
}

const enc = encodeURIComponent;
export const api = {
  listCollections: () => call('/api/collections', CollectionListSchema),
  getCollection: (id: string) => call(`/api/collections/${enc(id)}`, CollectionViewSchema),
  getRecords: (id: string) => call(`/api/collections/${enc(id)}/records`, RecordListSchema),
  getFindings: (id: string) => call(`/api/collections/${enc(id)}/findings`, FindingsResponseSchema),
  getHistory: (id: string) => call(`/api/collections/${enc(id)}/history`, HistoryResponseSchema),
  getDemo: () => call('/api/demo', DemoInfoSchema),
  getDemoFile: (path: string) => call(`/api/demo/files?path=${enc(path)}`, DemoFileSchema),
  startVerification: () => call('/api/demo/verifications', VerificationStartedSchema, { method: 'POST', body: {} }),
  getVerification: (id: string) => call(`/api/demo/verifications/${enc(id)}`, VerificationSchema),
  getRecord: (recordId: string, collectionId: string | null) =>
    call(`/api/records/${enc(recordId)}${collectionId === null ? '' : `?collection=${enc(collectionId)}`}`, RecordViewSchema),
  startImport: (url: string) => call('/api/imports', ImportStartedSchema, { method: 'POST', body: { url } }),
};

/** Plain-language explanations for error codes the UI can receive. */
export function explainError(code: string): string {
  const map: Record<string, string> = {
    invalid_repository_url: 'Use the form https://github.com/<owner>/<repo>.',
    repository_not_found_or_private: 'GitHub returned 404. The repository does not exist or is not public.',
    repository_not_public: 'Only public repositories can be imported.',
    rate_limited: 'GitHub’s rate limit is used up. Without a token it allows 60 requests per hour. Try again after the reset time.',
    request_budget_exhausted: 'This import reached its request budget. The stored collection says what was not collected.',
    upstream_error: 'GitHub could not be reached or returned a server error.',
    network_error: 'The REVENANT server could not be reached. Start it with npm run start.',
    content_conflict: 'GitHub returned content that conflicts with what is already stored for this commit. Nothing was changed.',
    interrupted: 'The server stopped before this import finished.',
    collection_not_completed: 'Findings and history exist only for completed collections.',
    not_recorded: 'This recorded capture was made before this source was collected.',
    runner_unavailable: 'The isolated runner is not available. Start Docker Desktop and make sure the pinned image is present.',
    demo_unavailable: 'The controlled repair demo is not configured on this server.',
    too_many_requests: 'This server limits how often imports and verifications can be started. Wait and try again.',
    storage_limit_reached: 'This server has reached its storage limit for imports. Existing collections are still available.',
    insufficient_storage: 'This server is low on disk space, so it refused to start new work.',
  };
  return map[code] ?? 'See the error code for details.';
}
