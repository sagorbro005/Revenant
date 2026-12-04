import { z } from 'zod';

/** Bumped when selection rules, classification or fingerprint inputs change. Stored on every collection. */
export const COLLECTOR_VERSION = 'ingest/4';

export interface Limits {
  readonly commits: number;
  readonly tags: number;
  readonly releases: number;
  readonly files: number;
  readonly fileBytes: number;
  /** Workflow runs on the default branch (one page). Milestone 2. */
  readonly ciRuns: number;
  /** Runs whose job details are fetched, one request each. */
  readonly ciJobRuns: number;
  readonly pullRequests: number;
  readonly issues: number;
}

export const DEFAULT_LIMITS: Limits = Object.freeze({
  commits: 100,
  tags: 30,
  releases: 20,
  files: 30,
  fileBytes: 100 * 1024,
  ciRuns: 50,
  ciJobRuns: 8,
  pullRequests: 50,
  issues: 50,
});

export const MAX_LIMITS: Limits = Object.freeze({
  commits: 100,
  tags: 100,
  releases: 100,
  files: 100,
  fileBytes: 512 * 1024,
  ciRuns: 100,
  ciJobRuns: 20,
  pullRequests: 100,
  issues: 100,
});
/** Stored caps for repository text fields (HB-1.3). Longer values are truncated and a digest of the full value is kept. */
export const TITLE_CAP = 512;
export const NAME_CAP = 256;

export const DEFAULT_REQUEST_BUDGET = 45;
export const MAX_RESPONSE_BYTES = 1024 * 1024;
export const REQUEST_TIMEOUT_MS = 15_000;
export const MAX_SLEEP_MS = 10_000;
/** Commit messages are stored up to this many characters. A digest of the full message is always kept. */
export const COMMIT_MESSAGE_CAP = 8192;

/** Returns validated limits. Unspecified fields take their defaults. Throws RangeError outside 1..max. */
export function resolveLimits(partial: Partial<Limits> = {}): Limits {
  const merged: Limits = { ...DEFAULT_LIMITS, ...partial };
  for (const key of Object.keys(DEFAULT_LIMITS) as Array<keyof Limits>) {
    const value = merged[key];
    if (!Number.isInteger(value) || value < 1 || value > MAX_LIMITS[key]) {
      throw new RangeError(`Limit ${key} must be an integer from 1 to ${MAX_LIMITS[key]}.`);
    }
  }
  return Object.freeze(merged);
}

const HOST_NAME_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

const EnvSchema = z.object({
  GITHUB_TOKEN: z.string().trim().min(1).max(512).optional(),
  REVENANT_DB: z.string().trim().min(1).max(1024).optional(),
  REVENANT_HOST: z.enum(['127.0.0.1', '0.0.0.0']).optional(),
  REVENANT_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  /** One public host name the API also answers to (behind a reverse proxy). A bare DNS name: no scheme, port or path. */
  REVENANT_PUBLIC_HOST: z
    .string()
    .trim()
    .toLowerCase()
    .regex(HOST_NAME_RE)
    .optional(),
  RENDER_EXTERNAL_HOSTNAME: z
    .string()
    .trim()
    .toLowerCase()
    .regex(HOST_NAME_RE)
    .optional(),
  /** "loopback": take the client address from X-Forwarded-For only when the direct peer is a loopback proxy. */
  REVENANT_TRUST_PROXY: z.enum(['loopback']).optional(),
});

export interface Env {
  readonly githubToken: string | undefined;
  readonly dbPath: string;
  readonly host: '127.0.0.1' | '0.0.0.0';
  readonly port: number;
  readonly publicHost: string | null;
  readonly trustLoopbackProxy: boolean;
}

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse({
    GITHUB_TOKEN: source['GITHUB_TOKEN'] || undefined,
    REVENANT_DB: source['REVENANT_DB'] || undefined,
    REVENANT_HOST: source['REVENANT_HOST'] || undefined,
    REVENANT_PORT: source['REVENANT_PORT'] || undefined,
    PORT: source['PORT'] || undefined,
    REVENANT_PUBLIC_HOST: source['REVENANT_PUBLIC_HOST'] || undefined,
    RENDER_EXTERNAL_HOSTNAME: source['RENDER_EXTERNAL_HOSTNAME'] || undefined,
    REVENANT_TRUST_PROXY: source['REVENANT_TRUST_PROXY'] || undefined,
  });
  if (!parsed.success) {
    // Report which variables are invalid, never their values.
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))].join(', ');
    throw new Error(`Invalid environment configuration for: ${names}.`);
  }
  return {
    githubToken: parsed.data.GITHUB_TOKEN,
    dbPath: parsed.data.REVENANT_DB ?? './data/revenant.db',
    host: parsed.data.REVENANT_HOST ?? '127.0.0.1',
    port: parsed.data.REVENANT_PORT ?? parsed.data.PORT ?? 4180,
    publicHost: parsed.data.REVENANT_PUBLIC_HOST ?? parsed.data.RENDER_EXTERNAL_HOSTNAME ?? null,
    trustLoopbackProxy: parsed.data.REVENANT_TRUST_PROXY === 'loopback',
  };
}
