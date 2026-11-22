import { z } from 'zod';

/** Bumped when selection rules, classification or fingerprint inputs change. Stored on every collection. */
export const COLLECTOR_VERSION = 'ingest/1';

export interface Limits {
  readonly commits: number;
  readonly tags: number;
  readonly releases: number;
  readonly files: number;
  readonly fileBytes: number;
}

export const DEFAULT_LIMITS: Limits = Object.freeze({
  commits: 100,
  tags: 30,
  releases: 20,
  files: 30,
  fileBytes: 100 * 1024,
});

export const MAX_LIMITS: Limits = Object.freeze({
  commits: 100,
  tags: 100,
  releases: 100,
  files: 100,
  fileBytes: 512 * 1024,
});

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

const EnvSchema = z.object({
  GITHUB_TOKEN: z.string().trim().min(1).max(512).optional(),
  REVENANT_DB: z.string().trim().min(1).max(1024).optional(),
  REVENANT_PORT: z.coerce.number().int().min(1).max(65535).optional(),
});

export interface Env {
  readonly githubToken: string | undefined;
  readonly dbPath: string;
  readonly port: number;
}

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse({
    GITHUB_TOKEN: source['GITHUB_TOKEN'] || undefined,
    REVENANT_DB: source['REVENANT_DB'] || undefined,
    REVENANT_PORT: source['REVENANT_PORT'] || undefined,
  });
  if (!parsed.success) {
    // Report which variables are invalid, never their values.
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))].join(', ');
    throw new Error(`Invalid environment configuration for: ${names}.`);
  }
  return {
    githubToken: parsed.data.GITHUB_TOKEN,
    dbPath: parsed.data.REVENANT_DB ?? './data/revenant.db',
    port: parsed.data.REVENANT_PORT ?? 4180,
  };
}
