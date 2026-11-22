// SYNTHETIC. A deterministic in-memory stand-in for the GitHub REST API, used only by tests.
// Everything it serves is invented. Its origin is `synthetic_fixture` and must never be shown as a real repository.

import { createHash } from 'node:crypto';
import { gitBlobSha } from '../../src/ingest/blob.ts';
import type { LiveRateLimit, RawResponse, Transport, TransportRequest } from '../../src/github/transport.ts';

export interface SyntheticCommit {
  sha: string;
  parents: string[];
  message: string;
  authorName: string;
  date: string;
}

export interface SyntheticFile {
  path: string;
  content: string | Uint8Array;
  mode?: string;
  type?: string;
}

export interface SyntheticRepo {
  id: number;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  archived: boolean;
  license: string | null;
  /** Newest first. The first commit is the branch head. */
  commits: SyntheticCommit[];
  tags: Array<{ name: string; commitSha: string }>;
  releases: Array<{ id: number; tagName: string; name: string | null; prerelease: boolean; draft: boolean; publishedAt: string | null }>;
  files: SyntheticFile[];
  treeTruncated: boolean;
}

export type Override = (url: URL, count: number) => RawResponse | undefined;

export const T0 = '2026-11-22T10:00:00.000Z';

export function fakeSha(seed: string): string {
  return createHash('sha256').update(seed).digest('hex').slice(0, 40);
}

/** Linear history, newest first. Each commit's parent is the next older one. */
export function linearCommits(count: number, seed = 'c'): SyntheticCommit[] {
  const shas = Array.from({ length: count }, (_, i) => fakeSha(`${seed}-${i}`));
  return shas.map((sha, i) => ({
    sha,
    parents: i + 1 < count ? [shas[i + 1]!] : [],
    message: `Commit ${count - i}`,
    authorName: 'Synthetic Author',
    date: new Date(Date.parse('2020-01-01T00:00:00Z') + (count - i) * 86_400_000).toISOString(),
  }));
}

export const BIG_LOCKFILE = `{"lockfileVersion":3,"padding":"${'x'.repeat(150 * 1024)}"}\n`;

export function defaultFiles(): SyntheticFile[] {
  return [
    { path: 'package.json', content: JSON.stringify({ name: 'synthetic-app', version: '1.0.0', main: './lib/main.js', bin: { synth: 'bin/cli.js' } }, null, 2) + '\n' },
    { path: 'package-lock.json', content: BIG_LOCKFILE },
    { path: 'README.md', content: '# Synthetic app\r\n\r\nRequires Node.js 20.\r\n' },
    { path: 'LICENSE', content: 'Synthetic license text. Not a real license.\n' },
    { path: '.github/workflows/ci.yml', content: 'name: ci\njobs:\n  build:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 20\n' },
    { path: 'docs/adr/0001-compiler.md', content: '# ADR 1\n\nSubject: node-sass\nStatus: Accepted\n\n## Rationale\n\nSynthetic rationale.\n' },
    { path: 'lib/main.js', content: "import sass from 'node-sass';\nexport default sass;\n" },
    { path: 'bin/cli.js', content: '#!/usr/bin/env node\nconsole.log("synthetic");\n' },
    { path: 'src/index.js', content: 'export const x = 1;\n' },
    { path: 'src/unrelated.js', content: 'export const y = 2;\n' },
  ];
}

export function defaultRepo(overrides: Partial<SyntheticRepo> = {}): SyntheticRepo {
  return {
    id: 4242,
    owner: 'synthetic-org',
    name: 'synthetic-app',
    defaultBranch: 'main',
    isPrivate: false,
    archived: false,
    license: 'MIT',
    commits: linearCommits(8),
    tags: [{ name: 'v1.0.0', commitSha: fakeSha('c-4') }],
    releases: [{ id: 11, tagName: 'v1.0.0', name: 'One', prerelease: false, draft: false, publishedAt: '2021-01-01T00:00:00Z' }],
    files: defaultFiles(),
    treeTruncated: false,
    ...overrides,
  };
}

function bytesOf(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
}

export class SyntheticGitHub implements Transport {
  readonly origin = 'synthetic_fixture' as const;
  repo: SyntheticRepo;
  /** Every request path (with query) in order. */
  readonly requests: string[] = [];
  readonly overrides: Override[] = [];
  /** Serve different bytes for a blob SHA than its name implies. */
  readonly corruptBlobs = new Map<string, Uint8Array>();
  now = T0;
  /** If set, every response carries this as its rate-limit state (used to craft fixtures that captured a limit). */
  reportRateLimit: LiveRateLimit | null = null;
  readonly #counts = new Map<string, number>();

  constructor(repo: SyntheticRepo = defaultRepo()) {
    this.repo = repo;
  }

  get fullName(): string {
    return `${this.repo.owner}/${this.repo.name}`;
  }

  treeEntries() {
    return this.repo.files.map((f) => {
      const bytes = bytesOf(f.content);
      return { path: f.path, mode: f.mode ?? '100644', type: f.type ?? 'blob', sha: f.type === 'commit' ? fakeSha(`sub-${f.path}`) : gitBlobSha(bytes), size: bytes.byteLength };
    });
  }

  treeSha(): string {
    return fakeSha(`tree-${JSON.stringify(this.treeEntries())}`);
  }

  headSha(): string {
    return this.repo.commits[0]!.sha;
  }

  /** When set, every response waits for this promise. Lets a test hold an import open. */
  hold: Promise<void> | null = null;

  async get(url: URL, _request: TransportRequest): Promise<RawResponse> {
    if (this.hold !== null) await this.hold;
    const key = url.search === '' ? url.pathname : `${url.pathname}${url.search}`;
    this.requests.push(key);
    const count = (this.#counts.get(url.pathname) ?? 0) + 1;
    this.#counts.set(url.pathname, count);
    for (const override of this.overrides) {
      const handled = override(url, count);
      if (handled !== undefined) return handled;
    }
    return this.#route(url);
  }

  #ok(body: unknown, link?: string): RawResponse {
    return { status: 200, headers: link === undefined ? {} : { link }, body: JSON.stringify(body), receivedAt: this.now, rateLimit: this.reportRateLimit };
  }

  #status(status: number): RawResponse {
    return { status, headers: {}, body: '{}', receivedAt: this.now, rateLimit: this.reportRateLimit };
  }

  #route(url: URL): RawResponse {
    const base = `/repos/${this.repo.owner}/${this.repo.name}`;
    const path = url.pathname;
    const r = this.repo;
    const perPage = Number(url.searchParams.get('per_page') ?? '30');
    const page = <T>(items: T[]): { slice: T[]; link: string | undefined } => ({
      slice: items.slice(0, perPage),
      link: items.length > perPage ? '<https://api.github.com/next?page=2>; rel="next"' : undefined,
    });

    if (path === base) {
      if (r.isPrivate) return this.#status(404);
      return this.#ok({
        id: r.id,
        full_name: this.fullName,
        private: r.isPrivate,
        archived: r.archived,
        default_branch: r.defaultBranch,
        license: r.license === null ? null : { spdx_id: r.license, key: r.license.toLowerCase() },
        owner: { login: r.owner, avatar_url: 'https://example.invalid/a.png' },
      });
    }
    if (path === `${base}/branches/${encodeURIComponent(r.defaultBranch)}`) {
      return this.#ok({ name: r.defaultBranch, commit: { sha: this.headSha(), commit: { tree: { sha: this.treeSha() } } } });
    }
    if (path === `${base}/commits`) {
      const start = r.commits.findIndex((c) => c.sha === url.searchParams.get('sha'));
      if (start === -1) return this.#status(404);
      const { slice, link } = page(r.commits.slice(start));
      return this.#ok(
        slice.map((c) => ({
          sha: c.sha,
          parents: c.parents.map((sha) => ({ sha })),
          commit: {
            author: { name: c.authorName, email: 'person@example.invalid', date: c.date },
            committer: { name: c.authorName, email: 'person@example.invalid', date: c.date },
            message: c.message,
          },
          author: { login: 'someone', avatar_url: 'https://example.invalid/a.png' },
        })),
        link,
      );
    }
    if (path === `${base}/tags`) {
      const { slice, link } = page(r.tags);
      return this.#ok(slice.map((t) => ({ name: t.name, commit: { sha: t.commitSha, url: 'https://example.invalid' }, zipball_url: 'x' })), link);
    }
    if (path === `${base}/releases`) {
      const { slice, link } = page(r.releases);
      return this.#ok(
        slice.map((x) => ({ id: x.id, tag_name: x.tagName, name: x.name, prerelease: x.prerelease, draft: x.draft, published_at: x.publishedAt, author: { login: 'someone' } })),
        link,
      );
    }
    const treeMatch = /\/git\/trees\/([0-9a-f]{40})$/.exec(path);
    if (path.startsWith(base) && treeMatch !== null) {
      if (treeMatch[1] !== this.treeSha()) return this.#status(404);
      return this.#ok({ sha: treeMatch[1], truncated: r.treeTruncated, url: 'x', tree: this.treeEntries() });
    }
    const blobMatch = /\/git\/blobs\/([0-9a-f]{40})$/.exec(path);
    if (path.startsWith(base) && blobMatch !== null) {
      const sha = blobMatch[1]!;
      const corrupt = this.corruptBlobs.get(sha);
      const file = r.files.find((f) => (f.type === 'commit' ? false : gitBlobSha(bytesOf(f.content)) === sha));
      if (corrupt === undefined && file === undefined) return this.#status(404);
      const bytes = corrupt ?? bytesOf(file!.content);
      const b64 = Buffer.from(bytes).toString('base64').replace(/(.{60})/g, '$1\n');
      return this.#ok({ sha, size: bytes.byteLength, encoding: 'base64', content: b64, node_id: 'x', url: 'x' });
    }
    return this.#status(404);
  }

  /** Requests for blobs only. */
  get blobRequests(): string[] {
    return this.requests.filter((p) => p.includes('/git/blobs/'));
  }
}
