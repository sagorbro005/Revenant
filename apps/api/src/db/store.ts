// Persistence for collections and immutable content.
// Content tables are insert-if-absent with conflict detection. Collections are written once and then frozen.

import { computeContentDigest } from '@revenant/domain';
import type { SourceKind, SourceRecord } from '@revenant/domain';
import { NOT_REPAIR_INPUT_REASON } from '@revenant/contracts';
import type { CollectionStatus, CoverageEntry, DataOrigin } from '@revenant/contracts';
import { randomBytes } from 'node:crypto';
import { COLLECTOR_VERSION } from '../config.ts';
import type { Limits } from '../config.ts';
import type { CollectionResult } from '../ingest/collect.ts';
import { gitBlobSha } from '../ingest/blob.ts';
import { sha256Hex } from '../ingest/fingerprint.ts';
import type { LiveRateLimit } from '../github/transport.ts';
import type { Db } from './open.ts';

export class ContentConflictError extends Error {
  readonly code = 'content_conflict';
  constructor(message: string) {
    super(message);
    this.name = 'ContentConflictError';
  }
}

const hex24 = (text: string): string => sha256Hex(text).slice(0, 24);

export function snapshotId(providerId: string, sha: string): string {
  return `snap_${hex24(`${providerId}\n${sha}`)}`;
}
export function recordId(providerId: string, sha: string, path: string, contentDigest: string): string {
  return `rec_${hex24(`${providerId}\n${sha}\n${path}\n${contentDigest}`)}`;
}
/** A ci_run record is an observation made at a collection's pin. Its ID is content-addressed, like file records. */
export function ciRunRecordId(providerId: string, pinnedSha: string, path: string, recordDigest: string): string {
  return `rec_${hex24(`ci_run\n${providerId}\n${pinnedSha}\n${path}\n${recordDigest}`)}`;
}
export function ciRunPath(runId: number, attempt: number): string {
  return `actions/runs/${runId}/attempts/${attempt}`;
}
export function newCollectionId(): string {
  return `col_${randomBytes(12).toString('hex')}`;
}

/** The importer that owns a running collection. `id` is unique per ImportService instance. */
export interface Owner {
  readonly id: string;
  readonly pid: number;
  readonly host: string;
}

export interface StartParams {
  readonly repoKey: string;
  readonly origin: DataOrigin;
  readonly limits: Limits;
  readonly replaySource: string | null;
  readonly now: Date;
  readonly owner: Owner;
}

export interface StartedCollection {
  readonly id: string;
  readonly existing: boolean;
  /** Owner of the collection that is running now (this caller's owner when existing is false). */
  readonly owner: { readonly id: string | null; readonly pid: number | null; readonly host: string | null };
}

/**
 * Creates a running collection, or returns the one already running for this repository.
 * Uses an immediate (write-locked) transaction so two processes cannot both create one.
 */
export function startCollection(db: Db, params: StartParams): StartedCollection {
  return db
    .transaction((): StartedCollection => {
      const running = db
        .prepare("SELECT id, owner_id, owner_pid, owner_host FROM collections WHERE repo_key = ? AND status = 'running'")
        .get(params.repoKey) as { id: string; owner_id: string | null; owner_pid: number | null; owner_host: string | null } | undefined;
      if (running !== undefined) {
        return { id: running.id, existing: true, owner: { id: running.owner_id, pid: running.owner_pid, host: running.owner_host } };
      }
      const id = newCollectionId();
      const now = params.now.toISOString();
      db.prepare(
        `INSERT INTO collections (id, repo_key, status, data_origin, collector_version, limits_json, started_at, replay_source,
           owner_id, owner_pid, owner_host, heartbeat_at)
         VALUES (?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, params.repoKey, params.origin, COLLECTOR_VERSION, JSON.stringify(params.limits), now, params.replaySource,
        params.owner.id, params.owner.pid, params.owner.host, now);
      return { id, existing: false, owner: { id: params.owner.id, pid: params.owner.pid, host: params.owner.host } };
    })
    .immediate();
}

/** Records that the owner is still working on a running collection. Returns false if it is no longer running or no longer owned. */
export function heartbeat(db: Db, id: string, ownerId: string, now: Date): boolean {
  return db.prepare("UPDATE collections SET heartbeat_at = ? WHERE id = ? AND status = 'running' AND owner_id = ?").run(now.toISOString(), id, ownerId).changes === 1;
}

export interface RecoveryOptions {
  readonly now: Date;
  /** This process's host name. Process-liveness checks are only trusted for owners on the same host. */
  readonly host: string;
  /** Owner IDs that belong to the caller's own live process and must never be interrupted. */
  readonly ownIds: ReadonlySet<string>;
  /** A running collection with no heartbeat for this long is considered abandoned. */
  readonly staleAfterMs: number;
  /** true: process exists; false: it does not; null: cannot tell. */
  readonly isProcessAlive: (pid: number) => boolean | null;
}

export interface RecoveryResult {
  readonly interrupted: ReadonlyArray<{ readonly id: string; readonly reason: string }>;
  /** Running collections left untouched because their owner appears to be alive. */
  readonly active: ReadonlyArray<{ readonly id: string; readonly ownerPid: number | null; readonly ownerHost: string | null; readonly heartbeatAt: string | null }>;
}

export interface FailParams {
  readonly errorCode: string;
  readonly errorDetail: string;
  readonly requestsUsed: number;
  readonly capturedAt: string | null;
  readonly rateLimit: LiveRateLimit | null;
  readonly now: Date;
  readonly status?: 'failed' | 'interrupted';
}

export function failCollection(db: Db, id: string, params: FailParams): void {
  db.prepare(
    `UPDATE collections SET status = ?, finished_at = ?, captured_at = ?, requests_used = ?, rate_limit_observed_json = ?,
       error_code = ?, error_detail = ? WHERE id = ? AND status = 'running'`,
  ).run(
    params.status ?? 'failed',
    params.now.toISOString(),
    params.capturedAt,
    params.requestsUsed,
    params.rateLimit === null ? null : JSON.stringify(params.rateLimit),
    params.errorCode,
    params.errorDetail.slice(0, 500),
    id,
  );
}

/**
 * Marks only abandoned running collections as interrupted. A collection is abandoned when its owner process
 * no longer exists on this host, or when it has sent no heartbeat for `staleAfterMs` (any host, and rows from
 * before ownership was recorded). The update is conditional on the heartbeat it was judged by, so an owner
 * that heartbeats in the meantime keeps its collection.
 */
export function markInterruptedCollections(db: Db, options: RecoveryOptions): RecoveryResult {
  const rows = db
    .prepare("SELECT id, owner_id, owner_pid, owner_host, heartbeat_at, started_at FROM collections WHERE status = 'running' ORDER BY started_at")
    .all() as Array<{ id: string; owner_id: string | null; owner_pid: number | null; owner_host: string | null; heartbeat_at: string | null; started_at: string }>;
  const interrupted: Array<{ id: string; reason: string }> = [];
  const active: Array<{ id: string; ownerPid: number | null; ownerHost: string | null; heartbeatAt: string | null }> = [];
  const update = db.prepare(
    `UPDATE collections SET status = 'interrupted', finished_at = ?, error_code = 'interrupted', error_detail = ?
     WHERE id = ? AND status = 'running' AND COALESCE(heartbeat_at, '') = ?`,
  );
  for (const row of rows) {
    if (row.owner_id !== null && options.ownIds.has(row.owner_id)) {
      active.push({ id: row.id, ownerPid: row.owner_pid, ownerHost: row.owner_host, heartbeatAt: row.heartbeat_at });
      continue;
    }
    let reason: string | null = null;
    if (row.owner_pid !== null && row.owner_host === options.host && options.isProcessAlive(row.owner_pid) === false) {
      reason = `The owning process (pid ${row.owner_pid}) no longer exists.`;
    } else {
      const last = Date.parse(row.heartbeat_at ?? row.started_at);
      const age = options.now.getTime() - last;
      if (!Number.isFinite(last) || age > options.staleAfterMs) {
        reason = row.owner_id === null
          ? 'No owner was recorded and the collection stopped long ago.'
          : `No heartbeat from the owner for ${Math.round(age / 1000)} s.`;
      }
    }
    if (reason === null) {
      active.push({ id: row.id, ownerPid: row.owner_pid, ownerHost: row.owner_host, heartbeatAt: row.heartbeat_at });
      continue;
    }
    if (update.run(options.now.toISOString(), reason, row.id, row.heartbeat_at ?? '').changes === 1) interrupted.push({ id: row.id, reason });
    else active.push({ id: row.id, ownerPid: row.owner_pid, ownerHost: row.owner_host, heartbeatAt: row.heartbeat_at });
  }
  return { interrupted, active };
}

/** Process liveness on this host. EPERM means the process exists but belongs to someone else. */
export function processAlive(pid: number): boolean | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') return false;
    if (code === 'EPERM') return true;
    return null;
  }
}

export function getCollectionOwner(db: Db, id: string): { status: string; ownerId: string | null; ownerPid: number | null; ownerHost: string | null; heartbeatAt: string | null } | null {
  const row = db.prepare('SELECT status, owner_id, owner_pid, owner_host, heartbeat_at FROM collections WHERE id = ?').get(id) as
    | { status: string; owner_id: string | null; owner_pid: number | null; owner_host: string | null; heartbeat_at: string | null }
    | undefined;
  return row === undefined ? null : { status: row.status, ownerId: row.owner_id, ownerPid: row.owner_pid, ownerHost: row.owner_host, heartbeatAt: row.heartbeat_at };
}

/** Publishes a finished collection in one transaction. Throws ContentConflictError and writes nothing on conflict. */
export function publishCollection(db: Db, id: string, result: CollectionResult, now: Date): void {
  if (result.status !== 'completed' || result.repository === null || result.pinnedSha === null || result.treeSha === null || result.fingerprints === null) {
    throw new TypeError('Only a completed result can be published.');
  }
  const repo = result.repository;
  const sha = result.pinnedSha;
  const treeSha = result.treeSha;
  const fingerprints = result.fingerprints;
  const nowIso = now.toISOString();

  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO repositories (provider_id, first_seen_at) VALUES (?, ?)').run(repo.providerId, nowIso);
    const repositoryId = (db.prepare('SELECT id FROM repositories WHERE provider_id = ?').get(repo.providerId) as { id: number }).id;

    const snapId = snapshotId(repo.providerId, sha);
    const existingSnap = db.prepare('SELECT tree_sha FROM snapshots WHERE repository_id = ? AND sha = ?').get(repositoryId, sha) as
      | { tree_sha: string }
      | undefined;
    if (existingSnap === undefined) {
      db.prepare('INSERT INTO snapshots (id, repository_id, sha, tree_sha, first_seen_at) VALUES (?, ?, ?, ?, ?)').run(snapId, repositoryId, sha, treeSha, nowIso);
    } else if (existingSnap.tree_sha !== treeSha) {
      throw new ContentConflictError(`Snapshot ${sha} already exists with a different tree.`);
    }

    // Commits and their parent edges: insert if absent, otherwise the stored values must match.
    const selectCommit = db.prepare(
      'SELECT author_name, author_date, committer_date, message_digest FROM commits WHERE repository_id = ? AND sha = ?',
    );
    const selectParents = db.prepare('SELECT parent_sha FROM commit_parents WHERE repository_id = ? AND sha = ? ORDER BY ordinal');
    const insertCommit = db.prepare(
      `INSERT INTO commits (repository_id, sha, author_name, author_date, committer_date, message, message_truncated, message_digest)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertParent = db.prepare('INSERT INTO commit_parents (repository_id, sha, ordinal, parent_sha) VALUES (?, ?, ?, ?)');
    const insertWindow = db.prepare('INSERT INTO collection_commits (collection_id, position, repository_id, sha) VALUES (?, ?, ?, ?)');
    result.commits.forEach((c, position) => {
      const existing = selectCommit.get(repositoryId, c.sha) as
        | { author_name: string | null; author_date: string | null; committer_date: string | null; message_digest: string }
        | undefined;
      if (existing === undefined) {
        insertCommit.run(repositoryId, c.sha, c.authorName, c.authorDate, c.committerDate, c.message, c.messageTruncated ? 1 : 0, c.messageDigest);
        c.parents.forEach((parent, ordinal) => insertParent.run(repositoryId, c.sha, ordinal, parent));
      } else {
        const parents = (selectParents.all(repositoryId, c.sha) as Array<{ parent_sha: string }>).map((p) => p.parent_sha);
        const same =
          existing.author_name === c.authorName &&
          existing.author_date === c.authorDate &&
          existing.committer_date === c.committerDate &&
          existing.message_digest === c.messageDigest &&
          parents.length === c.parents.length &&
          parents.every((p, i) => p === c.parents[i]);
        if (!same) throw new ContentConflictError(`Commit ${c.sha} already exists with different content.`);
      }
      insertWindow.run(id, position, repositoryId, c.sha);
    });

    // File records.
    const selectRecord = db.prepare('SELECT id, git_blob_sha, content_digest FROM source_records WHERE snapshot_id = ? AND path = ?');
    const insertRecord = db.prepare(
      `INSERT INTO source_records (id, repository_id, snapshot_id, snapshot_sha, path, content, content_digest, git_blob_sha, size_bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertMember = db.prepare(
      'INSERT INTO collection_files (collection_id, record_id, kind, selection_rule, position) VALUES (?, ?, ?, ?, ?)',
    );
    for (const f of result.files) {
      const rid = recordId(repo.providerId, sha, f.path, f.contentDigest);
      const existing = selectRecord.get(snapId, f.path) as { id: string; git_blob_sha: string; content_digest: string } | undefined;
      if (existing === undefined) {
        insertRecord.run(rid, repositoryId, snapId, sha, f.path, f.content, f.contentDigest, f.gitBlobSha, f.sizeBytes);
      } else if (existing.git_blob_sha !== f.gitBlobSha || existing.content_digest !== f.contentDigest) {
        throw new ContentConflictError(`File ${f.path} at ${sha} already exists with different bytes.`);
      }
      insertMember.run(id, rid, f.kind, f.rule, f.position);
    }

    // Per-collection observations, omissions and coverage.
    const insertTag = db.prepare('INSERT INTO collection_tags (collection_id, name, commit_sha, observed_at) VALUES (?, ?, ?, ?)');
    for (const t of result.tags) insertTag.run(id, t.name, t.commitSha, t.observedAt);
    const insertRelease = db.prepare(
      `INSERT INTO collection_releases (collection_id, provider_id, tag_name, name, prerelease, published_at, tag_commit_sha, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of result.releases) {
      insertRelease.run(id, r.providerId, r.tagName, r.name, r.prerelease ? 1 : 0, r.publishedAt, r.tagCommitSha, r.observedAt);
    }
    const insertOmission = db.prepare('INSERT OR IGNORE INTO omitted_inputs (collection_id, path, reason, size_bytes, git_blob_sha) VALUES (?, ?, ?, ?, ?)');
    for (const o of result.omissions) insertOmission.run(id, o.path, o.reason, o.size, o.gitBlobSha);
    const insertCoverage = db.prepare(
      'INSERT INTO coverage_entries (collection_id, source, state, requested, returned, note, error_code) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const c of result.coverage) insertCoverage.run(id, c.source, c.state, c.requested, c.returned, c.note, c.errorCode);

    // Milestone 2 observations. ci_run records live in collection_ci_runs, never in source_records.
    const insertRun = db.prepare(
      `INSERT INTO collection_ci_runs (collection_id, provider_id, run_attempt, workflow_path, workflow_name, head_sha, head_branch, event, status,
         conclusion, html_url, created_at, run_started_at, updated_at, jobs_state, jobs_total, record_id, record_content, record_digest)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertJob = db.prepare(
      `INSERT INTO collection_ci_jobs (collection_id, run_provider_id, position, provider_id, name, status, conclusion, started_at, completed_at, html_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const d of result.ciRuns) {
      const r = d.run;
      const rid = ciRunRecordId(repo.providerId, sha, ciRunPath(r.runId, r.runAttempt), d.recordDigest);
      insertRun.run(id, r.runId, r.runAttempt, r.workflowPath, r.workflowName, r.headSha, r.headBranch, r.event, r.status, r.conclusion, r.htmlUrl,
        r.createdAt, d.runStartedAt, d.updatedAt, r.jobsState, r.jobsTotal, rid, d.recordContent, d.recordDigest);
      r.jobs.forEach((j, position) => insertJob.run(id, r.runId, position, j.id, j.name, j.status, j.conclusion, d.jobTimes[position]?.startedAt ?? null, d.jobTimes[position]?.completedAt ?? null, j.url));
    }
    const insertPr = db.prepare(
      `INSERT INTO collection_pull_requests (collection_id, number, state, draft, title, title_truncated, title_digest, html_url, created_at, updated_at,
         closed_at, merged_at, merge_commit_sha, head_sha, base_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const pr of result.pullRequests) {
      insertPr.run(id, pr.number, pr.state, pr.draft ? 1 : 0, pr.title, pr.titleTruncated ? 1 : 0, pr.titleDigest, pr.htmlUrl, pr.createdAt, pr.updatedAt,
        pr.closedAt, pr.mergedAt, pr.mergeCommitSha, pr.headSha, pr.baseRef);
    }
    const insertIssue = db.prepare(
      `INSERT INTO collection_issues (collection_id, number, state, title, title_truncated, title_digest, html_url, created_at, updated_at, closed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const i of result.issues) insertIssue.run(id, i.number, i.state, i.title, i.titleTruncated ? 1 : 0, i.titleDigest, i.htmlUrl, i.createdAt, i.updatedAt, i.closedAt);

    const changed = db
      .prepare(
        `UPDATE collections SET status = 'completed', repository_id = ?, snapshot_id = ?, finished_at = ?, captured_at = ?,
           repo_full_name = ?, repo_default_branch = ?, repo_archived = ?, repo_license_spdx = ?, pinned_sha = ?, completeness = ?,
           content_fingerprint = ?, observation_fingerprint = ?, outcome_fingerprint = ?, requests_used = ?, rate_limit_observed_json = ?
         WHERE id = ? AND status = 'running'`,
      )
      .run(
        repositoryId,
        snapId,
        nowIso,
        result.capturedAt,
        repo.fullName,
        repo.defaultBranch,
        repo.archived ? 1 : 0,
        repo.licenseSpdx,
        sha,
        result.completeness,
        fingerprints.content,
        fingerprints.observation,
        fingerprints.outcome,
        result.requestsUsed,
        result.rateLimitObserved === null ? null : JSON.stringify(result.rateLimitObserved),
        id,
      ).changes;
    if (changed !== 1) throw new Error('The collection is not running.');
  })();
}

/** Finds stored text for a blob SHA anywhere in this repository. The caller re-verifies it before use. */
export function findStoredBlob(db: Db, providerId: string, blobSha: string): string | null {
  const row = db
    .prepare(
      `SELECT sr.content FROM source_records sr JOIN repositories r ON r.id = sr.repository_id
       WHERE r.provider_id = ? AND sr.git_blob_sha = ? LIMIT 1`,
    )
    .get(providerId, blobSha) as { content: string } | undefined;
  return row?.content ?? null;
}

// ---------------------------------------------------------------------------
// Reads

export interface CollectionSummary {
  readonly id: string;
  readonly status: CollectionStatus;
  readonly dataOrigin: DataOrigin;
  readonly repository: string | null;
  readonly pinnedSha: string | null;
  readonly collectedAt: string;
  readonly completeness: string | null;
}

export interface CollectionView {
  readonly id: string;
  readonly status: CollectionStatus;
  readonly dataOrigin: DataOrigin;
  readonly collectorVersion: string;
  readonly limits: Limits;
  readonly startedAt: string;
  readonly collectedAt: string | null;
  /** For recorded replays, the original capture time. For live runs, when GitHub answered. */
  readonly capturedAt: string | null;
  readonly replaySource: string | null;
  readonly repository: {
    readonly providerId: string;
    readonly fullName: string | null;
    readonly defaultBranch: string | null;
    readonly archived: boolean | null;
    readonly licenseSpdx: string | null;
  } | null;
  readonly pinnedSha: string | null;
  readonly snapshotId: string | null;
  readonly completeness: string | null;
  readonly suitableForRepair: false;
  readonly suitableForRepairReason: string;
  readonly fingerprints: { readonly content: string; readonly observation: string; readonly outcome: string } | null;
  readonly requestsUsed: number;
  readonly rateLimitObserved: LiveRateLimit | null;
  readonly error: { readonly code: string; readonly detail: string } | null;
  readonly coverage: readonly CoverageEntry[];
  readonly commitsInWindow: number;
  readonly omissions: ReadonlyArray<{ path: string; reason: string; size: number | null; gitBlobSha: string | null }>;
  readonly omissionCounts: Readonly<Record<string, number>>;
  readonly tags: ReadonlyArray<{ name: string; commitSha: string; observedAt: string }>;
  readonly releases: ReadonlyArray<{
    providerId: string;
    tagName: string;
    name: string | null;
    prerelease: boolean;
    publishedAt: string | null;
    tagCommitSha: string | null;
    observedAt: string;
  }>;
}

interface CollectionRow {
  id: string;
  status: CollectionStatus;
  data_origin: DataOrigin;
  collector_version: string;
  limits_json: string;
  started_at: string;
  finished_at: string | null;
  captured_at: string | null;
  replay_source: string | null;
  repository_id: number | null;
  snapshot_id: string | null;
  repo_full_name: string | null;
  repo_default_branch: string | null;
  repo_archived: number | null;
  repo_license_spdx: string | null;
  pinned_sha: string | null;
  completeness: string | null;
  content_fingerprint: string | null;
  observation_fingerprint: string | null;
  outcome_fingerprint: string | null;
  requests_used: number;
  rate_limit_observed_json: string | null;
  error_code: string | null;
  error_detail: string | null;
}

export function listCollections(db: Db, limit = 50): CollectionSummary[] {
  const rows = db
    .prepare('SELECT id, status, data_origin, repo_full_name, pinned_sha, started_at, completeness FROM collections ORDER BY started_at DESC, id LIMIT ?')
    .all(Math.min(Math.max(limit, 1), 200)) as Array<{
    id: string;
    status: CollectionStatus;
    data_origin: DataOrigin;
    repo_full_name: string | null;
    pinned_sha: string | null;
    started_at: string;
    completeness: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    dataOrigin: r.data_origin,
    repository: r.repo_full_name,
    pinnedSha: r.pinned_sha,
    collectedAt: r.started_at,
    completeness: r.completeness,
  }));
}

export function getCollection(db: Db, id: string): CollectionView | null {
  const row = db.prepare('SELECT * FROM collections WHERE id = ?').get(id) as CollectionRow | undefined;
  if (row === undefined) return null;
  const providerId =
    row.repository_id === null
      ? null
      : (db.prepare('SELECT provider_id FROM repositories WHERE id = ?').get(row.repository_id) as { provider_id: string }).provider_id;

  const coverage = (
    db.prepare('SELECT source, state, requested, returned, note, error_code FROM coverage_entries WHERE collection_id = ?').all(id) as Array<{
      source: CoverageEntry['source'];
      state: CoverageEntry['state'];
      requested: number | null;
      returned: number | null;
      note: string;
      error_code: string | null;
    }>
  ).map((c) => ({ source: c.source, state: c.state, requested: c.requested, returned: c.returned, note: c.note, errorCode: c.error_code }));
  const order = ['repository', 'commits', 'tags', 'releases', 'files', 'ci_runs', 'ci_jobs', 'pull_requests', 'issues'];
  coverage.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));

  const omissions = (
    db.prepare('SELECT path, reason, size_bytes, git_blob_sha FROM omitted_inputs WHERE collection_id = ? ORDER BY reason, path').all(id) as Array<{
      path: string;
      reason: string;
      size_bytes: number | null;
      git_blob_sha: string | null;
    }>
  ).map((o) => ({ path: o.path, reason: o.reason, size: o.size_bytes, gitBlobSha: o.git_blob_sha }));
  const omissionCounts: Record<string, number> = {};
  for (const o of omissions) omissionCounts[o.reason] = (omissionCounts[o.reason] ?? 0) + 1;

  const tags = (
    db.prepare('SELECT name, commit_sha, observed_at FROM collection_tags WHERE collection_id = ? ORDER BY name').all(id) as Array<{
      name: string;
      commit_sha: string;
      observed_at: string;
    }>
  ).map((t) => ({ name: t.name, commitSha: t.commit_sha, observedAt: t.observed_at }));
  const releases = (
    db
      .prepare(
        'SELECT provider_id, tag_name, name, prerelease, published_at, tag_commit_sha, observed_at FROM collection_releases WHERE collection_id = ? ORDER BY provider_id',
      )
      .all(id) as Array<{
      provider_id: string;
      tag_name: string;
      name: string | null;
      prerelease: number;
      published_at: string | null;
      tag_commit_sha: string | null;
      observed_at: string;
    }>
  ).map((r) => ({
    providerId: r.provider_id,
    tagName: r.tag_name,
    name: r.name,
    prerelease: r.prerelease === 1,
    publishedAt: r.published_at,
    tagCommitSha: r.tag_commit_sha,
    observedAt: r.observed_at,
  }));
  const commitsInWindow = (db.prepare('SELECT COUNT(*) AS n FROM collection_commits WHERE collection_id = ?').get(id) as { n: number }).n;

  return {
    id: row.id,
    status: row.status,
    dataOrigin: row.data_origin,
    collectorVersion: row.collector_version,
    limits: JSON.parse(row.limits_json) as Limits,
    startedAt: row.started_at,
    collectedAt: row.finished_at,
    capturedAt: row.captured_at,
    replaySource: row.replay_source,
    repository:
      providerId === null
        ? null
        : {
            providerId,
            fullName: row.repo_full_name,
            defaultBranch: row.repo_default_branch,
            archived: row.repo_archived === null ? null : row.repo_archived === 1,
            licenseSpdx: row.repo_license_spdx,
          },
    pinnedSha: row.pinned_sha,
    snapshotId: row.snapshot_id,
    completeness: row.completeness,
    suitableForRepair: false,
    suitableForRepairReason: NOT_REPAIR_INPUT_REASON,
    fingerprints:
      row.content_fingerprint === null || row.observation_fingerprint === null || row.outcome_fingerprint === null
        ? null
        : { content: row.content_fingerprint, observation: row.observation_fingerprint, outcome: row.outcome_fingerprint },
    requestsUsed: row.requests_used,
    rateLimitObserved: row.rate_limit_observed_json === null ? null : (JSON.parse(row.rate_limit_observed_json) as LiveRateLimit),
    error: row.error_code === null ? null : { code: row.error_code, detail: row.error_detail ?? '' },
    coverage,
    commitsInWindow,
    omissions,
    omissionCounts,
    tags,
    releases,
  };
}

export interface CommitParentView {
  readonly sha: string;
  readonly ordinal: number;
  readonly parentSha: string;
  /** Derived from this collection's membership. The edge itself is immutable. */
  readonly parentInWindow: boolean;
}

export function getCommitParents(db: Db, collectionId: string): CommitParentView[] {
  return (
    db
      .prepare('SELECT sha, ordinal, parent_sha, parent_in_window FROM collection_commit_parents WHERE collection_id = ? ORDER BY sha, ordinal')
      .all(collectionId) as Array<{ sha: string; ordinal: number; parent_sha: string; parent_in_window: number }>
  ).map((r) => ({ sha: r.sha, ordinal: r.ordinal, parentSha: r.parent_sha, parentInWindow: r.parent_in_window === 1 }));
}

export interface RecordMeta {
  readonly recordId: string;
  readonly path: string;
  readonly kind: string;
  readonly selectionRule: string;
  readonly position: number;
  readonly sizeBytes: number;
  readonly contentDigest: string;
  readonly gitBlobSha: string;
}

export function listCollectionRecords(db: Db, collectionId: string): RecordMeta[] {
  return (
    db
      .prepare(
        `SELECT sr.id, sr.path, cf.kind, cf.selection_rule, cf.position, sr.size_bytes, sr.content_digest, sr.git_blob_sha
         FROM collection_files cf JOIN source_records sr ON sr.id = cf.record_id
         WHERE cf.collection_id = ? ORDER BY cf.position`,
      )
      .all(collectionId) as Array<{
      id: string;
      path: string;
      kind: string;
      selection_rule: string;
      position: number;
      size_bytes: number;
      content_digest: string;
      git_blob_sha: string;
    }>
  ).map((r) => ({
    recordId: r.id,
    path: r.path,
    kind: r.kind,
    selectionRule: r.selection_rule,
    position: r.position,
    sizeBytes: r.size_bytes,
    contentDigest: r.content_digest,
    gitBlobSha: r.git_blob_sha,
  }));
}

export interface RecordView {
  readonly recordId: string;
  readonly repositoryId: string;
  readonly snapshotSha: string;
  readonly path: string;
  readonly content: string;
  readonly contentDigest: string;
  readonly gitBlobSha: string;
  readonly sizeBytes: number;
  readonly author: null;
  readonly integrity: 'verified' | 'failed';
}

/** Recomputes the SHA-256 digest and the git blob SHA from the stored text. */
export function verifyContent(content: string, contentDigest: string, gitBlob: string): boolean {
  return computeContentDigest(content) === contentDigest && gitBlobSha(Buffer.from(content, 'utf8')) === gitBlob;
}

export function getRecord(db: Db, id: string): RecordView | null {
  const row = db
    .prepare(
      `SELECT sr.id, r.provider_id, sr.snapshot_sha, sr.path, sr.content, sr.content_digest, sr.git_blob_sha, sr.size_bytes
       FROM source_records sr JOIN repositories r ON r.id = sr.repository_id WHERE sr.id = ?`,
    )
    .get(id) as
    | { id: string; provider_id: string; snapshot_sha: string; path: string; content: string; content_digest: string; git_blob_sha: string; size_bytes: number }
    | undefined;
  if (row === undefined) return null;
  return {
    recordId: row.id,
    repositoryId: row.provider_id,
    snapshotSha: row.snapshot_sha,
    path: row.path,
    content: row.content,
    contentDigest: row.content_digest,
    gitBlobSha: row.git_blob_sha,
    sizeBytes: row.size_bytes,
    author: null,
    integrity: verifyContent(row.content, row.content_digest, row.git_blob_sha) ? 'verified' : 'failed',
  };
}

const DOMAIN_KINDS: ReadonlySet<string> = new Set<SourceKind>(['source_file', 'decision_record', 'documentation', 'ci_config', 'manifest', 'runtime_pin']);

/**
 * Adapts a collection's stored files to the evidence gate's `SourceRecord` type.
 * Only the kinds the gate knows are returned (lockfiles, licenses and other config stay out). Authors stay null: file bytes do not establish authorship.
 */
export function toGateRecords(db: Db, collectionId: string): SourceRecord[] {
  const rows = db
    .prepare(
      `SELECT sr.id, r.provider_id, sr.snapshot_sha, sr.path, sr.content, sr.content_digest, cf.kind
       FROM collection_files cf
       JOIN source_records sr ON sr.id = cf.record_id
       JOIN repositories r ON r.id = sr.repository_id
       WHERE cf.collection_id = ? ORDER BY cf.position`,
    )
    .all(collectionId) as Array<{
    id: string;
    provider_id: string;
    snapshot_sha: string;
    path: string;
    content: string;
    content_digest: string;
    kind: string;
  }>;
  return rows
    .filter((r) => DOMAIN_KINDS.has(r.kind))
    .map((r) => ({
      id: r.id,
      repositoryId: r.provider_id,
      snapshotSha: r.snapshot_sha,
      kind: r.kind as SourceKind,
      path: r.path,
      author: null,
      content: r.content,
      contentDigest: r.content_digest,
    }));
}

/** True when the collection's file membership includes the record. */
export function collectionContainsRecord(db: Db, collectionId: string, recordId: string): boolean {
  return db.prepare('SELECT 1 FROM collection_files WHERE collection_id = ? AND record_id = ?').get(collectionId, recordId) !== undefined;
}

// ---------------------------------------------------------------------------
// Milestone 2 reads

/** The collection's ci_run records as gate SourceRecords (kind ci_run, snapshotSha = the pinned SHA, author null). */
export function toCiRunRecords(db: Db, collectionId: string): SourceRecord[] {
  const rows = db
    .prepare(
      `SELECT cr.record_id, cr.provider_id, cr.run_attempt, cr.record_content, cr.record_digest, c.pinned_sha, r.provider_id AS repo
       FROM collection_ci_runs cr JOIN collections c ON c.id = cr.collection_id JOIN repositories r ON r.id = c.repository_id
       WHERE cr.collection_id = ? ORDER BY cr.provider_id`,
    )
    .all(collectionId) as Array<{ record_id: string; provider_id: number; run_attempt: number; record_content: string; record_digest: string; pinned_sha: string; repo: string }>;
  return rows.map((r) => ({
    id: r.record_id,
    repositoryId: r.repo,
    snapshotSha: r.pinned_sha,
    kind: 'ci_run' as const,
    path: ciRunPath(r.provider_id, r.run_attempt),
    author: null,
    content: r.record_content,
    contentDigest: r.record_digest,
  }));
}

export interface WindowCommit {
  readonly sha: string;
  readonly position: number;
  readonly parents: readonly string[];
  readonly authorDate: string | null;
  readonly message: string;
}

/** Commits of the collection window in collection order, with parent SHAs in GitHub's order. */
export function getWindowCommits(db: Db, collectionId: string): WindowCommit[] {
  const commits = db
    .prepare(
      `SELECT cc.sha, cc.position, c.author_date, c.message FROM collection_commits cc
       JOIN commits c ON c.repository_id = cc.repository_id AND c.sha = cc.sha
       WHERE cc.collection_id = ? ORDER BY cc.position`,
    )
    .all(collectionId) as Array<{ sha: string; position: number; author_date: string | null; message: string }>;
  const parents = new Map<string, string[]>();
  for (const e of getCommitParents(db, collectionId)) {
    const list = parents.get(e.sha) ?? [];
    list[e.ordinal] = e.parentSha;
    parents.set(e.sha, list);
  }
  return commits.map((c) => ({ sha: c.sha, position: c.position, parents: parents.get(c.sha) ?? [], authorDate: c.author_date, message: c.message }));
}

export interface StoredRun {
  readonly runId: number;
  readonly attempt: number;
  readonly workflowPath: string;
  readonly workflowName: string;
  readonly headSha: string;
  readonly event: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly jobsState: 'fetched' | 'not_fetched' | 'truncated' | 'failed';
  readonly url: string;
}

export function listRuns(db: Db, collectionId: string): StoredRun[] {
  return (
    db
      .prepare(
        `SELECT provider_id, run_attempt, workflow_path, workflow_name, head_sha, event, status, conclusion, jobs_state, html_url
         FROM collection_ci_runs WHERE collection_id = ? ORDER BY provider_id DESC`,
      )
      .all(collectionId) as Array<{ provider_id: number; run_attempt: number; workflow_path: string; workflow_name: string; head_sha: string; event: string; status: string; conclusion: string | null; jobs_state: StoredRun['jobsState']; html_url: string }>
  ).map((r) => ({ runId: r.provider_id, attempt: r.run_attempt, workflowPath: r.workflow_path, workflowName: r.workflow_name, headSha: r.head_sha, event: r.event, status: r.status, conclusion: r.conclusion, jobsState: r.jobs_state, url: r.html_url }));
}

/** Merged pull requests linked to window commits through collection_pr_links (HB-2.1). */
export function listPullRequestLinks(db: Db, collectionId: string): Array<{ sha: string; number: number; title: string; url: string }> {
  return db
    .prepare(
      `SELECT l.sha, pr.number, pr.title, pr.html_url AS url FROM collection_pr_links l
       JOIN collection_pull_requests pr ON pr.collection_id = l.collection_id AND pr.number = l.number
       WHERE l.collection_id = ? ORDER BY pr.number`,
    )
    .all(collectionId) as Array<{ sha: string; number: number; title: string; url: string }>;
}

/**
 * Pull requests whose head commit is in the window (HB-2.1, "PR head"). GitHub metadata, merged or not. An unmerged
 * PR's merge_commit_sha (a test merge) is never used for a link.
 */
export function listPullRequestHeadLinks(db: Db, collectionId: string): Array<{ sha: string; number: number; title: string; url: string }> {
  return db
    .prepare(
      `SELECT pr.head_sha AS sha, pr.number, pr.title, pr.html_url AS url FROM collection_pull_requests pr
       WHERE pr.collection_id = ? AND EXISTS (SELECT 1 FROM collection_commits c WHERE c.collection_id = pr.collection_id AND c.sha = pr.head_sha)
       ORDER BY pr.number`,
    )
    .all(collectionId) as Array<{ sha: string; number: number; title: string; url: string }>;
}

export function historyCounts(db: Db, collectionId: string): { pullRequests: number; mergedPullRequestsInWindow: number; pullRequestHeadsInWindow: number; issues: number } {
  const n = (sql: string) => (db.prepare(sql).get(collectionId) as { n: number }).n;
  return {
    pullRequests: n('SELECT COUNT(*) AS n FROM collection_pull_requests WHERE collection_id = ?'),
    mergedPullRequestsInWindow: n('SELECT COUNT(*) AS n FROM collection_pr_links WHERE collection_id = ?'),
    pullRequestHeadsInWindow: n('SELECT COUNT(*) AS n FROM collection_pull_requests pr WHERE pr.collection_id = ? AND EXISTS (SELECT 1 FROM collection_commits c WHERE c.collection_id = pr.collection_id AND c.sha = pr.head_sha)'),
    issues: n('SELECT COUNT(*) AS n FROM collection_issues WHERE collection_id = ?'),
  };
}
