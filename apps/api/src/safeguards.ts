// Deployment safeguards: per-client rate limits and storage bounds. Pure policy plus small, injectable I/O.
import { existsSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------------------------------------------
// Rate limits

export interface RateRule {
  /** Requests allowed per window. */
  readonly limit: number;
  readonly windowMs: number;
}

export type RateDecision = { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number; readonly scope: 'client' | 'global' };

/**
 * Fixed-window counters per client key, plus one global window. In memory: a restart resets them, which is
 * acceptable for one API instance. The key table is bounded; when it is full of live windows, new clients are
 * refused (fail closed) rather than growing memory.
 */
export class RateLimiter {
  readonly #client: RateRule;
  readonly #global: RateRule;
  readonly #now: () => number;
  readonly #maxKeys: number;
  readonly #windows = new Map<string, { start: number; count: number }>();
  #globalWindow = { start: 0, count: 0 };

  constructor(client: RateRule, global: RateRule, now: () => number = Date.now, maxKeys = 10_000) {
    this.#client = client;
    this.#global = global;
    this.#now = now;
    this.#maxKeys = maxKeys;
  }

  hit(key: string): RateDecision {
    const now = this.#now();
    if (now - this.#globalWindow.start >= this.#global.windowMs) this.#globalWindow = { start: now, count: 0 };
    if (this.#globalWindow.count >= this.#global.limit) return { ok: false, scope: 'global', retryAfterSeconds: Math.ceil((this.#globalWindow.start + this.#global.windowMs - now) / 1000) };
    let w = this.#windows.get(key);
    if (w !== undefined && now - w.start >= this.#client.windowMs) w = undefined;
    if (w === undefined) {
      if (this.#windows.size >= this.#maxKeys) {
        for (const [k, v] of this.#windows) if (now - v.start >= this.#client.windowMs) this.#windows.delete(k);
        if (this.#windows.size >= this.#maxKeys) return { ok: false, scope: 'global', retryAfterSeconds: Math.ceil(this.#client.windowMs / 1000) };
      }
      w = { start: now, count: 0 };
      this.#windows.set(key, w);
    }
    if (w.count >= this.#client.limit) return { ok: false, scope: 'client', retryAfterSeconds: Math.ceil((w.start + this.#client.windowMs - now) / 1000) };
    w.count += 1;
    this.#globalWindow.count += 1;
    return { ok: true };
  }
}

/** Defaults for one small public host. Imports spend the server's GitHub quota; verifications run containers. */
export const RATE_RULES = Object.freeze({
  imports: { client: { limit: 6, windowMs: 10 * 60_000 }, global: { limit: 60, windowMs: 60 * 60_000 } },
  verifications: { client: { limit: 3, windowMs: 10 * 60_000 }, global: { limit: 30, windowMs: 60 * 60_000 } },
});

// ---------------------------------------------------------------------------------------------------------------
// Storage bounds

export interface StorageBounds {
  /** Stored collections (imports). New imports are refused beyond this; nothing is deleted. */
  readonly maxCollections: number;
  /** SQLite file plus WAL. New imports are refused beyond this. */
  readonly maxDatabaseBytes: number;
  /** Free space required on the data volume before an import starts. */
  readonly minFreeBytesForImport: number;
  /** Free space required before a verification starts, and before run outputs are copied out of a container. */
  readonly minFreeBytesForVerification: number;
  /** Version 2+ verification records (with their retained logs) kept; the oldest are pruned after each run. */
  readonly maxVerifications: number;
  /** The provisioned npm cache. An acquisition producing more is a setup failure and is removed. */
  readonly maxCacheBytes: number;
  /** Bytes copied out of one execution container (/home/node/out). More is a setup failure. */
  readonly maxExecuteOutputBytes: number;
  /** Bytes copied out of one acquisition container (includes the npm cache). */
  readonly maxAcquireOutputBytes: number;
}

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/**
 * Worst cases these imply (see docs/deployment-plan.md):
 * - imports: one collection stores at most 30 files of 100 KiB, 100 commits with messages capped at 8 KiB,
 *   and metadata, so roughly 4 MiB; 300 collections, and the database is also capped at 1 GiB;
 * - verifications: 7 steps with logs capped at 256 KiB, plus the record, so about 2 MiB; 100 kept: about 200 MiB;
 * - npm cache: 512 MiB at most, one at a time (other lockfile caches are removed);
 * - failed-run leftovers: work directories are removed after every run and swept at startup;
 *   stopped rev-run-* containers and their volumes are swept at startup.
 */
export const DEFAULT_BOUNDS: StorageBounds = Object.freeze({
  maxCollections: 300,
  maxDatabaseBytes: 1 * GiB,
  minFreeBytesForImport: 1 * GiB,
  minFreeBytesForVerification: 4 * GiB,
  maxVerifications: 100,
  maxCacheBytes: 512 * MiB,
  maxExecuteOutputBytes: 64 * MiB,
  maxAcquireOutputBytes: 768 * MiB,
});

/** Free bytes available to this process on the filesystem holding `dir`. */
export function freeBytes(dir: string): number {
  const s = statfsSync(dir);
  return Number(s.bavail) * Number(s.bsize);
}

/** Total size of regular files under `dir` (no symlink following). Missing directory: 0. */
export function treeBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) total += statSync(p).size;
    }
  };
  walk(dir);
  return total;
}

export type Admission = { readonly ok: true } | { readonly ok: false; readonly status: 503 | 507; readonly code: string; readonly message: string };

const fmt = (n: number): string => (n >= GiB ? `${(n / GiB).toFixed(1)} GiB` : `${Math.round(n / MiB)} MiB`);

/** Decides whether a new import may start, from measured values. */
export function admitImport(m: { collections: number; databaseBytes: number; freeBytes: number }, b: StorageBounds = DEFAULT_BOUNDS): Admission {
  if (m.collections >= b.maxCollections) return { ok: false, status: 507, code: 'storage_limit_reached', message: `This server stores at most ${b.maxCollections} collections. New imports are refused; nothing was deleted.` };
  if (m.databaseBytes >= b.maxDatabaseBytes) return { ok: false, status: 507, code: 'storage_limit_reached', message: `The database reached its ${fmt(b.maxDatabaseBytes)} limit. New imports are refused; nothing was deleted.` };
  if (m.freeBytes < b.minFreeBytesForImport) return { ok: false, status: 507, code: 'insufficient_storage', message: `Less than ${fmt(b.minFreeBytesForImport)} of disk is free. New imports are refused.` };
  return { ok: true };
}

/** Decides whether a new verification may start. */
export function admitVerification(m: { freeBytes: number }, b: StorageBounds = DEFAULT_BOUNDS): Admission {
  if (m.freeBytes < b.minFreeBytesForVerification) return { ok: false, status: 507, code: 'insufficient_storage', message: `Less than ${fmt(b.minFreeBytesForVerification)} of disk is free. Verification is refused.` };
  return { ok: true };
}
