// ImportService: single-flight imports that run in the background and always end in a stored collection status.

import type { DataOrigin } from '@revenant/contracts';
import { DEFAULT_REQUEST_BUDGET, resolveLimits } from '../config.ts';
import type { Limits } from '../config.ts';
import type { Db } from '../db/open.ts';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import {
  ContentConflictError,
  failCollection,
  findStoredBlob,
  getCollectionOwner,
  heartbeat,
  markInterruptedCollections,
  processAlive,
  publishCollection,
  startCollection,
} from '../db/store.ts';
import type { Owner, RecoveryResult } from '../db/store.ts';
import { GitHubClient, RequestBudget } from '../github/client.ts';
import type { Transport } from '../github/transport.ts';
import { collect } from './collect.ts';

export interface TransportSource {
  readonly transport: Transport;
  /** Fixture name and manifest digest for replays, otherwise null. */
  readonly replaySource: string | null;
}

export interface ImportServiceOptions {
  readonly db: Db;
  /** Called once per import so each collection gets its own transport and rate-limit state. */
  readonly transportSource: () => TransportSource;
  readonly limits?: Partial<Limits>;
  readonly requestBudget?: number;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Structured events without repository content. */
  readonly log?: (event: Record<string, string | number | boolean | null>) => void;
  /** Heartbeat interval for owned running collections. Default 5 s. */
  readonly heartbeatMs?: number;
  /** A running collection without a heartbeat for this long is abandoned. Default 60 s. */
  readonly staleAfterMs?: number;
  /** Overrides for tests. */
  readonly owner?: Partial<Owner>;
  readonly isProcessAlive?: (pid: number) => boolean | null;
}

export const DEFAULT_HEARTBEAT_MS = 5_000;
export const DEFAULT_STALE_AFTER_MS = 60_000;

export interface StartedImport {
  readonly collectionId: string;
  readonly dataOrigin: DataOrigin;
  /** True when an import for this repository was already running and was shared. */
  readonly shared: boolean;
  /** True when the shared import belongs to another process (or another service instance). */
  readonly ownedElsewhere: boolean;
  readonly ownerPid: number | null;
}

export class ImportService {
  readonly #options: ImportServiceOptions;
  readonly #limits: Limits;
  readonly #inFlight = new Map<string, Promise<void>>();
  readonly #owner: Owner;

  constructor(options: ImportServiceOptions) {
    this.#options = options;
    this.#limits = resolveLimits(options.limits);
    this.#owner = {
      id: options.owner?.id ?? `own_${randomBytes(12).toString('hex')}`,
      pid: options.owner?.pid ?? process.pid,
      host: options.owner?.host ?? hostname(),
    };
  }

  get owner(): Owner {
    return this.#owner;
  }

  get limits(): Limits {
    return this.#limits;
  }

  /**
   * Marks only abandoned running collections as interrupted: those whose owner process is gone on this host,
   * or whose owner stopped sending heartbeats. Collections owned by live importers are left untouched.
   */
  recoverInterrupted(): RecoveryResult {
    return markInterruptedCollections(this.#options.db, {
      now: this.#now(),
      host: this.#owner.host,
      ownIds: new Set([this.#owner.id]),
      staleAfterMs: this.#options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
      isProcessAlive: this.#options.isProcessAlive ?? processAlive,
    });
  }

  /**
   * Waits for a collection that another importer owns, without modifying it. Resolves with its final status,
   * or with 'running' if it is still running after `timeoutMs`.
   */
  async waitFor(collectionId: string, timeoutMs: number, pollMs = 500): Promise<string> {
    const sleep = this.#options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const row = getCollectionOwner(this.#options.db, collectionId);
      if (row === null || row.status !== 'running') return row?.status ?? 'missing';
      if (Date.now() >= deadline) return 'running';
      await sleep(pollMs);
    }
  }

  /** Resolves when no import is running. */
  async idle(): Promise<void> {
    while (this.#inFlight.size > 0) await Promise.allSettled([...this.#inFlight.values()]);
  }

  /** Starts, or joins, the import of `owner/name`. The caller has already validated both parts. */
  start(owner: string, name: string): StartedImport {
    const repoKey = `${owner}/${name}`.toLowerCase();
    const source = this.#options.transportSource();
    const started = startCollection(this.#options.db, {
      repoKey,
      origin: source.transport.origin,
      limits: this.#limits,
      replaySource: source.replaySource,
      now: this.#now(),
      owner: this.#owner,
    });
    if (started.existing) {
      const row = this.#options.db.prepare('SELECT data_origin FROM collections WHERE id = ?').get(started.id) as { data_origin: DataOrigin };
      return { collectionId: started.id, dataOrigin: row.data_origin, shared: true, ownedElsewhere: started.owner.id !== this.#owner.id, ownerPid: started.owner.pid };
    }
    const run = this.#run(started.id, owner, name, source.transport).finally(() => {
      this.#inFlight.delete(repoKey);
    });
    this.#inFlight.set(repoKey, run);
    return { collectionId: started.id, dataOrigin: source.transport.origin, shared: false, ownedElsewhere: false, ownerPid: this.#owner.pid };
  }

  #now(): Date {
    return this.#options.now?.() ?? new Date();
  }

  async #run(collectionId: string, owner: string, name: string, transport: Transport): Promise<void> {
    const { db } = this.#options;
    const budget = new RequestBudget(this.#options.requestBudget ?? DEFAULT_REQUEST_BUDGET);
    const client = new GitHubClient({
      transport,
      budget,
      ...(this.#options.now === undefined ? {} : { now: this.#options.now }),
      ...(this.#options.sleep === undefined ? {} : { sleep: this.#options.sleep }),
    });
    const log = this.#options.log ?? (() => {});
    const beat = setInterval(() => {
      try {
        heartbeat(db, collectionId, this.#owner.id, this.#now());
      } catch {
        // A busy database delays one heartbeat; the stale threshold allows many missed beats.
      }
    }, this.#options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS);
    beat.unref?.();
    try {
      const result = await collect({
        client,
        owner,
        name,
        limits: this.#limits,
        findStoredBlob: (providerId, blobSha) => findStoredBlob(db, providerId, blobSha),
      });
      if (result.status === 'failed') {
        failCollection(db, collectionId, {
          errorCode: result.errorCode ?? 'unknown',
          errorDetail: result.errorDetail ?? '',
          requestsUsed: result.requestsUsed,
          capturedAt: result.capturedAt,
          rateLimit: result.rateLimitObserved,
          now: this.#now(),
        });
        log({ event: 'import_failed', collectionId, code: result.errorCode ?? 'unknown', requests: result.requestsUsed });
        return;
      }
      publishCollection(db, collectionId, result, this.#now());
      log({
        event: 'import_completed',
        collectionId,
        commits: result.commits.length,
        files: result.files.length,
        omissions: result.omissions.length,
        requests: result.requestsUsed,
      });
    } catch (error) {
      const conflict = error instanceof ContentConflictError;
      failCollection(db, collectionId, {
        errorCode: conflict ? 'content_conflict' : 'internal_error',
        errorDetail: conflict ? error.message : 'Unexpected error while storing the collection.',
        requestsUsed: client.requestsUsed,
        capturedAt: null,
        rateLimit: client.rateLimit,
        now: this.#now(),
      });
      log({ event: 'import_failed', collectionId, code: conflict ? 'content_conflict' : 'internal_error', requests: client.requestsUsed });
    } finally {
      clearInterval(beat);
    }
  }
}
