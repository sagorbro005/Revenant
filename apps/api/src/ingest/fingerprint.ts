import { createHash } from 'node:crypto';

/** JSON with sorted object keys and no whitespace. Arrays keep their order, so callers sort them. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).filter((k) => record[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function fingerprint(value: unknown): string {
  return sha256Hex(canonicalJson({ v: 1, value }));
}

const byKey = <T>(key: (item: T) => string) => (a: T, b: T): number => {
  const ka = key(a);
  const kb = key(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};

export interface ContentFingerprintInput {
  readonly repositoryId: string;
  readonly sha: string;
  readonly treeSha: string;
  readonly commits: ReadonlyArray<{
    sha: string;
    parents: readonly string[];
    authorName: string | null;
    authorDate: string | null;
    committerDate: string | null;
    messageDigest: string;
  }>;
  readonly files: ReadonlyArray<{ path: string; gitBlobSha: string; contentDigest: string }>;
}

/** Immutable content seen by one collection. Excludes tags, releases, timestamps, origin and limits. */
export function contentFingerprint(input: ContentFingerprintInput): string {
  return fingerprint({
    repositoryId: input.repositoryId,
    sha: input.sha,
    treeSha: input.treeSha,
    commits: [...input.commits].sort(byKey((c) => c.sha)),
    files: [...input.files].sort(byKey((f) => f.path)),
  });
}

export interface ObservationFingerprintInput {
  readonly tags: ReadonlyArray<{ name: string; commitSha: string }>;
  readonly releases: ReadonlyArray<{
    providerId: string;
    tagName: string;
    name: string | null;
    prerelease: boolean;
    publishedAt: string | null;
    tagCommitSha: string | null;
  }>;
  /** Milestone 2 (ingest/2). recordDigest covers every field of the canonical ci_run record, including its jobs. */
  readonly ciRuns: ReadonlyArray<{ runId: number; recordDigest: string; [extra: string]: unknown }>;
  /** Titles are represented by their digests (titleDigest); the capped title itself is left out. */
  readonly pullRequests: ReadonlyArray<{ number: number; [field: string]: unknown }>;
  readonly issues: ReadonlyArray<{ number: number; [field: string]: unknown }>;
}

/** Mutable observations of one collection: tags, releases, CI runs, pull requests and issues. Excludes observation times of tags and releases. */
export function observationFingerprint(input: ObservationFingerprintInput): string {
  const num = <T extends Record<string, unknown>>(key: string) => (a: T, b: T) => (a[key] as number) - (b[key] as number);
  return fingerprint({
    tags: [...input.tags].sort(byKey((t) => t.name)),
    releases: [...input.releases].sort(byKey((r) => r.providerId)),
    ciRuns: [...input.ciRuns].sort(num('runId')),
    pullRequests: [...input.pullRequests].sort(num('number')),
    issues: [...input.issues].sort(num('number')),
  });
}

export interface OutcomeFingerprintInput {
  readonly content: string;
  readonly observation: string;
  readonly collectorVersion: string;
  readonly limits: Record<string, number>;
  readonly coverage: ReadonlyArray<{
    source: string;
    state: string;
    requested: number | null;
    returned: number | null;
    errorCode: string | null;
  }>;
  readonly omissions: ReadonlyArray<{ path: string; reason: string; size: number | null; gitBlobSha: string | null }>;
}

/** Everything about what one collection captured and missed. Excludes timestamps, origin, notes and request counts. */
export function outcomeFingerprint(input: OutcomeFingerprintInput): string {
  return fingerprint({
    content: input.content,
    observation: input.observation,
    collectorVersion: input.collectorVersion,
    limits: input.limits,
    coverage: [...input.coverage].sort(byKey((c) => c.source)),
    omissions: [...input.omissions].sort(byKey((o) => `${o.path}\u0000${o.reason}`)),
  });
}
