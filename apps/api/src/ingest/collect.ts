// Collection orchestration. Reads from GitHub through the client and assembles an in-memory result.
// Nothing here writes to the database, so a failed collection cannot leave partial content behind.

import { computeContentDigest } from '@revenant/domain';
import type { CoverageEntry, FileKind, OmissionReason } from '@revenant/contracts';
import { COMMIT_MESSAGE_CAP, COLLECTOR_VERSION } from '../config.ts';
import type { Limits } from '../config.ts';
import { GitHubError } from '../github/client.ts';
import type { GitHubClient } from '../github/client.ts';
import type { LiveRateLimit } from '../github/transport.ts';
import { decodeBase64Blob, decodeText, gitBlobSha } from './blob.ts';
import { contentFingerprint, observationFingerprint, outcomeFingerprint, sha256Hex } from './fingerprint.ts';
import { collectHistory } from './history.ts';
import type { CiRunData, IssueData, PullRequestData } from './history.ts';
import { displayPath } from './paths.ts';
import { PYTHON_MANIFESTS, readManifest, selectPythonSources, selectStage1, selectStage2 } from './select-files.ts';
import type { Candidate, Omission, TreeEntry } from './select-files.ts';

export interface CommitData {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly authorName: string | null;
  readonly authorDate: string | null;
  readonly committerDate: string | null;
  readonly message: string;
  readonly messageTruncated: boolean;
  readonly messageDigest: string;
}

export interface TagObservation {
  readonly name: string;
  readonly commitSha: string;
  readonly observedAt: string;
}

export interface ReleaseObservation {
  readonly providerId: string;
  readonly tagName: string;
  readonly name: string | null;
  readonly prerelease: boolean;
  readonly publishedAt: string | null;
  /** Set only when a tag with the same name exists in the same collection. */
  readonly tagCommitSha: string | null;
  readonly observedAt: string;
}

export interface FileData {
  readonly path: string;
  readonly kind: FileKind;
  readonly rule: string;
  readonly position: number;
  readonly gitBlobSha: string;
  readonly content: string;
  readonly contentDigest: string;
  readonly sizeBytes: number;
}

export interface CollectedRepository {
  readonly providerId: string;
  readonly fullName: string;
  readonly defaultBranch: string;
  readonly archived: boolean;
  readonly licenseSpdx: string | null;
}

export interface CollectionResult {
  readonly status: 'completed' | 'failed';
  readonly errorCode: string | null;
  readonly errorDetail: string | null;
  readonly capturedAt: string | null;
  readonly repository: CollectedRepository | null;
  readonly pinnedSha: string | null;
  readonly treeSha: string | null;
  readonly commits: readonly CommitData[];
  readonly tags: readonly TagObservation[];
  readonly releases: readonly ReleaseObservation[];
  readonly files: readonly FileData[];
  readonly omissions: readonly Omission[];
  /** Milestone 2 observations. */
  readonly ciRuns: readonly CiRunData[];
  readonly pullRequests: readonly PullRequestData[];
  readonly issues: readonly IssueData[];
  readonly coverage: readonly CoverageEntry[];
  readonly completeness: 'partial' | 'complete' | null;
  readonly fingerprints: { readonly content: string; readonly observation: string; readonly outcome: string } | null;
  readonly requestsUsed: number;
  readonly rateLimitObserved: LiveRateLimit | null;
}

export interface CollectOptions {
  readonly client: GitHubClient;
  readonly owner: string;
  readonly name: string;
  readonly limits: Limits;
  /** Returns stored text for a git blob SHA in this repository, or null. The result is re-verified before use. */
  readonly findStoredBlob: (providerId: string, blobSha: string) => string | null;
}


function describe(error: unknown): { code: string; detail: string } {
  if (error instanceof GitHubError) return { code: error.code, detail: error.message };
  return { code: 'internal_error', detail: 'Unexpected error during collection.' };
}

function failure(client: GitHubClient, code: string, detail: string, capturedAt: string | null = null): CollectionResult {
  return {
    status: 'failed',
    errorCode: code,
    errorDetail: detail,
    capturedAt,
    repository: null,
    pinnedSha: null,
    treeSha: null,
    commits: [],
    tags: [],
    releases: [],
    files: [],
    omissions: [],
    ciRuns: [],
    pullRequests: [],
    issues: [],
    coverage: [],
    completeness: null,
    fingerprints: null,
    requestsUsed: client.requestsUsed,
    rateLimitObserved: client.rateLimit,
  };
}

function failedEntry(source: CoverageEntry['source'], requested: number | null, error: { code: string; detail: string }): CoverageEntry {
  return { source, state: 'failed', requested, returned: 0, note: error.detail, errorCode: error.code };
}

export async function collect(options: CollectOptions): Promise<CollectionResult> {
  const { client, limits } = options;

  // 1. Repository observation. Everything after this uses the full name GitHub returns.
  let repoPage;
  try {
    repoPage = await client.getRepository(options.owner, options.name);
  } catch (error) {
    const e = describe(error);
    return failure(client, e.code === 'not_found' ? 'repository_not_found_or_private' : e.code, e.detail);
  }
  const repo = repoPage.data;
  if (repo.private) return failure(client, 'repository_not_public', 'The repository is not public.', repoPage.receivedAt);
  const repository: CollectedRepository = {
    providerId: `github:${repo.id}`,
    fullName: repo.full_name,
    defaultBranch: repo.default_branch,
    archived: repo.archived,
    licenseSpdx: repo.license?.spdx_id ?? null,
  };
  const capturedAt = repoPage.receivedAt;

  // 2. Pin the default branch head once.
  let pinnedSha: string;
  let treeSha: string;
  try {
    const branch = await client.getBranch(repository.fullName, repository.defaultBranch);
    pinnedSha = branch.data.commit.sha;
    treeSha = branch.data.commit.commit.tree.sha;
  } catch (error) {
    const e = describe(error);
    return failure(client, e.code === 'not_found' ? 'default_branch_not_found' : e.code, e.detail, capturedAt);
  }

  const coverage: CoverageEntry[] = [
    { source: 'repository', state: 'complete', requested: null, returned: 1, note: 'Repository metadata and default branch head resolved.', errorCode: null },
  ];

  // 3. Commits.
  let commits: CommitData[] = [];
  try {
    const page = await client.listCommits(repository.fullName, pinnedSha, limits.commits);
    if (page.data[0]?.sha !== pinnedSha) throw new GitHubError('invalid_response', 'The commit list did not start at the pinned commit.');
    commits = page.data.map((c) => {
      const truncated = c.commit.message.length > COMMIT_MESSAGE_CAP;
      return {
        sha: c.sha,
        parents: c.parents.map((p) => p.sha),
        authorName: c.commit.author?.name ?? null,
        authorDate: c.commit.author?.date ?? null,
        committerDate: c.commit.committer?.date ?? null,
        message: truncated ? c.commit.message.slice(0, COMMIT_MESSAGE_CAP) : c.commit.message,
        messageTruncated: truncated,
        messageDigest: sha256Hex(c.commit.message),
      };
    });
    coverage.push({
      source: 'commits',
      state: page.hasNext ? 'truncated' : 'complete',
      requested: limits.commits,
      returned: commits.length,
      note: page.hasNext ? 'More commits exist beyond the collected window.' : 'All commits reachable from the pinned head were returned.',
      errorCode: null,
    });
  } catch (error) {
    commits = [];
    coverage.push(failedEntry('commits', limits.commits, describe(error)));
  }

  // 4. Tags and releases are observations with their own observation times.
  let tags: TagObservation[] = [];
  try {
    const page = await client.listTags(repository.fullName, limits.tags);
    tags = page.data.map((t) => ({ name: t.name, commitSha: t.commit.sha, observedAt: page.receivedAt }));
    coverage.push({
      source: 'tags',
      state: page.hasNext ? 'truncated' : 'complete',
      requested: limits.tags,
      returned: tags.length,
      note: page.hasNext ? 'More tags exist beyond the collected window.' : 'All tags were returned.',
      errorCode: null,
    });
  } catch (error) {
    coverage.push(failedEntry('tags', limits.tags, describe(error)));
  }

  let releases: ReleaseObservation[] = [];
  try {
    const page = await client.listReleases(repository.fullName, limits.releases);
    const tagByName = new Map(tags.map((t) => [t.name, t.commitSha]));
    releases = page.data
      .filter((r) => !r.draft)
      .map((r) => ({
        providerId: `github:release:${r.id}`,
        tagName: r.tag_name,
        name: r.name ?? null,
        prerelease: r.prerelease,
        publishedAt: r.published_at ?? null,
        tagCommitSha: tagByName.get(r.tag_name) ?? null,
        observedAt: page.receivedAt,
      }));
    coverage.push({
      source: 'releases',
      state: page.hasNext ? 'truncated' : 'complete',
      requested: limits.releases,
      returned: releases.length,
      note: page.hasNext
        ? 'More releases exist beyond the collected window. A release links to a commit only by matching tag name.'
        : 'All published releases were returned. A release links to a commit only by matching tag name.',
      errorCode: null,
    });
  } catch (error) {
    coverage.push(failedEntry('releases', limits.releases, describe(error)));
  }

  // 5. Files.
  const filesPhase = await collectFiles(options, repository, treeSha);
  coverage.push(filesPhase.coverage);

  // 6. Milestone 2 sources, after every existing source (owner decision 4).
  // A budget or rate-limit stop in any earlier source stops every later source (HB-1.2, owner decision 4).
  const earlier = coverage.find((c) => c.errorCode === 'rate_limited' || c.errorCode === 'request_budget_exhausted');
  const history = await collectHistory({
    stoppedBefore: filesPhase.stop ?? (earlier === undefined ? null : { code: earlier.errorCode!, detail: earlier.note }),
    client,
    fullName: repository.fullName,
    defaultBranch: repository.defaultBranch,
    pinnedSha,
    commits: commits.map((c) => ({ sha: c.sha, parents: c.parents })),
    limits,
  });
  coverage.push(...history.coverage);

  const completeness = coverage.every((c) => c.state === 'complete') ? 'complete' : 'partial';
  const content = contentFingerprint({
    repositoryId: repository.providerId,
    sha: pinnedSha,
    treeSha,
    commits: commits.map((c) => ({
      sha: c.sha,
      parents: c.parents,
      authorName: c.authorName,
      authorDate: c.authorDate,
      committerDate: c.committerDate,
      messageDigest: c.messageDigest,
    })),
    files: filesPhase.files.map((f) => ({ path: f.path, gitBlobSha: f.gitBlobSha, contentDigest: f.contentDigest })),
  });
  const observation = observationFingerprint({
    tags: tags.map((t) => ({ name: t.name, commitSha: t.commitSha })),
    releases: releases.map((r) => ({
      providerId: r.providerId,
      tagName: r.tagName,
      name: r.name,
      prerelease: r.prerelease,
      publishedAt: r.publishedAt,
      tagCommitSha: r.tagCommitSha,
    })),
    ciRuns: history.runs.map((r) => ({ runId: r.run.runId, recordDigest: r.recordDigest, runStartedAt: r.runStartedAt, updatedAt: r.updatedAt, jobTimes: r.jobTimes })),
    pullRequests: history.pullRequests.map((p) => ({ ...p, title: undefined })),
    issues: history.issues.map((i) => ({ ...i, title: undefined })),
  });
  const outcome = outcomeFingerprint({
    content,
    observation,
    collectorVersion: COLLECTOR_VERSION,
    limits: { ...limits },
    coverage: coverage.map((c) => ({ source: c.source, state: c.state, requested: c.requested, returned: c.returned, errorCode: c.errorCode })),
    omissions: filesPhase.omissions,
  });

  return {
    status: 'completed',
    errorCode: null,
    errorDetail: null,
    capturedAt,
    repository,
    pinnedSha,
    treeSha,
    commits,
    tags,
    releases,
    files: filesPhase.files,
    omissions: filesPhase.omissions,
    ciRuns: history.runs,
    pullRequests: history.pullRequests,
    issues: history.issues,
    coverage,
    completeness,
    fingerprints: { content, observation, outcome },
    requestsUsed: client.requestsUsed,
    rateLimitObserved: client.rateLimit,
  };
}

/** The analysis boundary of this version, stated wherever a collection could look like more was analysed. */
export const SCOPE_BOUNDARY =
  'REVENANT analyzes root Node.js/TypeScript files, root Python files (requirements.txt, pyproject.toml and top-level modules) and .github/workflows/ only. It did not analyze nested subfolder packages or other ecosystems.';
/** Prefix of the files coverage note that lists manifests outside that boundary. findings.ts reads it back. */
export const NOT_ANALYZED_PREFIX = 'Not analyzed (outside the root Node.js and Python scope):';
/** Phrase in the files coverage note that counts tree blobs no selection rule matched. findings.ts reads it back. */
export const UNREAD_PHRASE = 'other tree blobs did not match selection rules and were not read';
/** Reads the unread-blob count back from a files coverage note. 0 when the note has none. */
export function unreadBlobCount(note: string): number {
  const m = new RegExp(`\\((\\d+) ${UNREAD_PHRASE}\\)`).exec(note);
  return m === null ? 0 : Number(m[1]);
}
const OTHER_MANIFEST = /(?:^|\/)(?:package\.json|requirements\.txt|pyproject\.toml|setup\.py|Pipfile|go\.mod|Cargo\.toml|Gemfile|composer\.json|pom\.xml|build\.gradle)$/;
const MAX_LISTED = 10;

/** Manifests in the tree that this version does not analyze: nested manifests, root setup.py and Pipfile, and other ecosystems' manifests. */
export function manifestsOutsideScope(entries: readonly TreeEntry[]): string[] {
  return entries
    .filter((e) => e.type === 'blob' && e.path !== 'package.json' && !PYTHON_MANIFESTS.has(e.path) && OTHER_MANIFEST.test(e.path) && !/(?:^|\/)node_modules\//.test(e.path))
    .map((e) => e.path)
    .sort();
}

interface FilesPhase {
  readonly files: FileData[];
  readonly omissions: Omission[];
  readonly coverage: CoverageEntry;
  /** The first budget or rate-limit stop during file fetches, even if another error came first. */
  readonly stop: { readonly code: string; readonly detail: string } | null;
}

type FetchOutcome =
  | { readonly ok: true; readonly content: string; readonly gitBlobSha: string; readonly sizeBytes: number }
  | { readonly ok: false; readonly reason: OmissionReason; readonly errorCode: string | null };

async function collectFiles(options: CollectOptions, repository: CollectedRepository, treeSha: string): Promise<FilesPhase> {
  const { client, limits } = options;
  let entries: TreeEntry[];
  let treeTruncated = false;
  try {
    const page = await client.getTree(repository.fullName, treeSha);
    entries = page.data.tree;
    treeTruncated = page.data.truncated;
  } catch (error) {
    const e = describe(error);
    return { files: [], omissions: [], coverage: failedEntry('files', limits.files, e), stop: e.code === 'rate_limited' || e.code === 'request_budget_exhausted' ? e : null };
  }

  const omissions: Omission[] = [];
  if (treeTruncated) omissions.push({ path: '<tree>', reason: 'tree_truncated', size: null, gitBlobSha: null });

  const files: FileData[] = [];
  let firstErrorCode: string | null = null;
  let stop: FilesPhase['stop'] = null;

  const take = async (candidate: Candidate): Promise<FetchOutcome> => {
    const outcome = await fetchFile(options, repository.providerId, repository.fullName, candidate);
    if (outcome.ok) {
      files.push({
        path: candidate.path,
        kind: candidate.kind,
        rule: candidate.rule,
        position: files.length,
        gitBlobSha: outcome.gitBlobSha,
        content: outcome.content,
        contentDigest: computeContentDigest(outcome.content),
        sizeBytes: outcome.sizeBytes,
      });
    } else {
      omissions.push({ path: displayPath(candidate.path), reason: outcome.reason, size: candidate.size, gitBlobSha: candidate.sha });
      if (outcome.errorCode !== null && firstErrorCode === null) firstErrorCode = outcome.errorCode;
      if (stop === null && (outcome.errorCode === 'rate_limited' || outcome.errorCode === 'request_budget_exhausted')) {
        stop = { code: outcome.errorCode, detail: `Stopped while fetching files (${outcome.errorCode}).` };
      }
    }
    return outcome;
  };

  // Stage 1. package.json is first by rank, and is fetched before anything that depends on it.
  const stage1 = selectStage1(entries, limits);
  omissions.push(...stage1.omissions);
  const manifestCandidate = stage1.selected.find((c) => c.path === 'package.json');
  let manifestText: string | null = null;
  if (manifestCandidate !== undefined) {
    const outcome = await take(manifestCandidate);
    if (outcome.ok) manifestText = outcome.content;
  }

  // Stage 2 selection happens only after the manifest was fetched and validated.
  let entryPointsSkipped = false;
  let stage2Candidates: Candidate[] = [];
  const manifest = manifestText === null ? null : readManifest(manifestText);
  if (manifest !== null && manifest.ok) {
    const taken = new Set(stage1.selected.map((c) => c.path));
    const stage2 = selectStage2(entries, manifest.entryPoints, taken, limits, limits.files - stage1.selected.length);
    omissions.push(...stage2.omissions);
    stage2Candidates = stage2.selected;
  }
  // Decided from the tree, not from the selection: a root package.json that is too large is never selected, but it exists.
  const rootManifest = entries.find((e) => e.path === 'package.json' && e.type === 'blob');
  const noRootManifest = rootManifest === undefined;
  if (manifest === null || !manifest.ok) {
    if (!noRootManifest) {
      // A root package.json exists but was not selected, fetched, decoded or parsed, so its entry points are unknown.
      entryPointsSkipped = true;
      omissions.push({ path: 'package.json', reason: 'entrypoints_unavailable', size: manifestCandidate?.size ?? rootManifest.size ?? null, gitBlobSha: manifestCandidate?.sha ?? rootManifest.sha });
    }
    // With no root package.json in the tree there is nothing to omit: the entry-point stage does not apply.
  }
  const outside = manifestsOutsideScope(entries);
  // Python stage: contents-independent, after the Node stages, only when a root Python manifest is in the tree.
  const takenSoFar = new Set([...stage1.selected, ...stage2Candidates].map((c) => c.path));
  const python = selectPythonSources(entries, takenSoFar, limits, limits.files - stage1.selected.length - stage2Candidates.length);
  omissions.push(...python.omissions);
  const pythonManifest = entries.some((e) => e.type === 'blob' && PYTHON_MANIFESTS.has(e.path));

  for (const candidate of stage1.selected) {
    if (candidate === manifestCandidate) continue;
    await take(candidate);
  }
  for (const candidate of stage2Candidates) await take(candidate);
  for (const candidate of python.selected) await take(candidate);

  const reasons = new Map<string, number>();
  for (const o of omissions) reasons.set(o.reason, (reasons.get(o.reason) ?? 0) + 1);
  const reasonText = [...reasons.entries()].sort().map(([r, n]) => `${r} ${n}`).join(', ');
  const state: CoverageEntry['state'] = omissions.length === 0 ? 'complete' : 'partial';
  // Fetchable blobs in the listed tree that were neither stored nor recorded as omissions: no selection rule matched them.
  const accounted = new Set([...files.map((x) => displayPath(x.path)), ...omissions.map((o) => o.path)]);
  const totalBlobs = entries.filter((e) => e.type === 'blob' && (e.mode === '100644' || e.mode === '100755')).length;
  const unread = entries.filter((e) => e.type === 'blob' && (e.mode === '100644' || e.mode === '100755') && !accounted.has(displayPath(e.path))).length;
  const stored = `${files.length} selected files stored${unread > 0 ? ` (${unread} ${UNREAD_PHRASE})` : ''}.`;
  return {
    files,
    omissions,
    stop,
    coverage: {
      source: 'files',
      state,
      requested: limits.files,
      returned: files.length,
      note:
        (omissions.length === 0
          ? stored
          : `${stored} ${omissions.length} omitted (${reasonText}).${entryPointsSkipped ? ' Entry-point stage skipped.' : ''}`) +
        (unread > 0 ? ` The listed tree has ${totalBlobs} file blobs; this coverage state counts rule-matched files only, not every file in the tree.` : '') +
        (noRootManifest
          ? pythonManifest
            ? ' No root package.json in the tree, so the entry-point stage did not apply; Python dependency questions come from the root Python manifest.'
            : ' No root package.json in the tree, so the entry-point stage did not apply and no dependency questions can be asked.'
          : '') +
        (outside.length > 0
          ? ` ${NOT_ANALYZED_PREFIX} ${outside.slice(0, MAX_LISTED).join(', ')}${outside.length > MAX_LISTED ? ` and ${outside.length - MAX_LISTED} more` : ''}. ${SCOPE_BOUNDARY}`
          : noRootManifest && !pythonManifest
            ? ` ${SCOPE_BOUNDARY}`
            : ''),
      errorCode: firstErrorCode,
    },
  };
}

async function fetchFile(options: CollectOptions, providerId: string, fullName: string, candidate: Candidate): Promise<FetchOutcome> {
  const { client, limits } = options;

  // Reuse a stored blob only after re-hashing it. Content addressed by blob SHA is immutable.
  const cached = options.findStoredBlob(providerId, candidate.sha);
  if (cached !== null) {
    const bytes = Buffer.from(cached, 'utf8');
    if (gitBlobSha(bytes) === candidate.sha) return { ok: true, content: cached, gitBlobSha: candidate.sha, sizeBytes: bytes.byteLength };
  }

  let page;
  try {
    page = await client.getBlob(fullName, candidate.sha);
  } catch (error) {
    const e = describe(error);
    return { ok: false, reason: e.code === 'request_budget_exhausted' ? 'request_budget_exhausted' : 'fetch_failed', errorCode: e.code };
  }
  if (page.data.encoding !== 'base64') return { ok: false, reason: 'fetch_failed', errorCode: 'invalid_response' };
  const bytes = decodeBase64Blob(page.data.content, page.data.size);
  if (bytes === null) return { ok: false, reason: 'blob_sha_mismatch', errorCode: null };
  if (gitBlobSha(bytes) !== candidate.sha || page.data.sha !== candidate.sha) return { ok: false, reason: 'blob_sha_mismatch', errorCode: null };
  if (bytes.byteLength > limits.fileBytes) return { ok: false, reason: 'too_large', errorCode: null };
  const decoded = decodeText(bytes);
  if (decoded.kind === 'binary') return { ok: false, reason: 'binary', errorCode: null };
  if (decoded.kind === 'not_utf8') return { ok: false, reason: 'not_utf8', errorCode: null };
  return { ok: true, content: decoded.content, gitBlobSha: candidate.sha, sizeBytes: bytes.byteLength };
}
