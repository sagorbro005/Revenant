# Ingestion foundation: design (milestone 1)

Status: **draft, awaiting owner review.** Requirements: `requirements.md` (IN-1 to IN-9).

## Layout

```
package.json                    workspaces, scripts: test, typecheck
tsconfig.base.json              strict, noEmit, erasableSyntaxOnly, allowImportingTsExtensions
.github/workflows/ci.yml        Node 22 and 24 matrix (not yet run on GitHub)
.env.example                    GITHUB_TOKEN=, REVENANT_DB=
packages/domain/                unchanged
packages/contracts/src/
  repository-url.ts             parseRepositoryUrl(): { owner, name } | error code
  api.ts                        Zod schemas for API params, bodies and responses
  coverage.ts                   SourceName, CoverageState, DataOrigin, CoverageEntry
apps/api/src/
  config.ts                     env parsing (Zod): token, db path, limits, port
  github/transport.ts           Transport interface, FetchTransport, ReadOnlyGuard
  github/recorded.ts            RecordedTransport (replay) and RecordingTransport (capture)
  github/client.ts              typed GET builders, retry, rate-limit, size caps
  github/schemas.ts             Zod schemas for the five endpoints used
  ingest/import-repository.ts   orchestration: resolve, pin, collect, assemble
  ingest/select-files.ts        deterministic file selection and omission reasons
  ingest/blob.ts                git blob SHA, UTF-8 decode, binary detection
  ingest/paths.ts               path validation
  db/open.ts                    open, pragmas, migrations
  db/migrations/001_init.sql
  db/store.ts                   publishSnapshot(), reads, verifyRecord()
  http/server.ts, routes.ts     Fastify app factory and routes
  cli.ts                        import, show
apps/api/test/                  node:test suites
fixtures/github-recorded/<name>/  manifest.json, responses/*.json, ATTRIBUTION.md
fixtures/synthetic/             builder for edge-case GitHub responses (labeled synthetic)
```

`packages/contracts` has one runtime dependency, `zod`. `apps/api` depends on `@revenant/domain`, `@revenant/contracts`, `fastify`, `zod` and `better-sqlite3`. Dev dependencies: `typescript`, `@types/node`, and `@types/better-sqlite3` or a local declaration. Versions at the time of the registry check (November 22, 2026): fastify 5.12.8, zod 4.6.7, better-sqlite3 13.2.0, typescript 7.0.2. Re-check before installing.

## Import flow

```
parseRepositoryUrl
  -> single-flight lock on lowercase "owner/name"; insert import_attempts(status=running)
  -> GET /repos/{o}/{n}                      (id, full_name, private, archived, default_branch, license)
       reject private. From here use full_name returned by GitHub.
  -> GET /repos/{full_name}/branches/{default_branch}   (pinned sha, tree sha)
  -> GET /repos/{full_name}/commits?sha={pinned}&per_page=100
  -> GET /repos/{full_name}/tags?per_page=30
  -> GET /repos/{full_name}/releases?per_page=20
  -> GET /repos/{full_name}/git/trees/{tree sha}?recursive=1
  -> selectFiles(tree, limits)                   no network, deterministic
  -> for each selected file (in order): reuse stored blob or GET /repos/{full_name}/git/blobs/{sha}
  -> assemble in memory -> publishSnapshot() in one transaction
  -> update import_attempts(status=completed, fingerprint, completeness=partial)
```

Source steps after the repository and branch steps are independent. A failure in one becomes a `failed` coverage entry and the import continues. A failure in the repository or branch step fails the import with only the attempt row written.

Request count for a fresh import is at most 6 + 30 = 36, under the default budget of 45. A re-import of an unchanged head costs 6 requests, because stored blobs are reused.

Branch names are encoded per path segment. The behavior for branch names with slashes against live GitHub is not verified. The recorded-transport test covers the encoding only.

## Transport and read-only guard

```ts
interface Transport { get(url: URL, headers: Record<string,string>, signal: AbortSignal): Promise<RawResponse> }
```
`ReadOnlyGuard` wraps any transport and rejects a URL whose origin is not `https://api.github.com`. The interface has no method parameter, so a write cannot be expressed. The `FetchTransport` hardcodes `method: 'GET'`, `redirect: 'error'` and sets `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28` (accepted by GitHub on November 22, 2026 for a repository read) and a fixed `User-Agent`. A test replaces `fetch` and asserts the method, host and absence of a body.

`RecordedTransport` serves responses from a fixture directory keyed by `GET <path>?<sorted query>`, and fails loudly on an unknown request so a test cannot silently pass. `RecordingTransport` wraps the live transport and writes the fixture. The capture script strips all headers except `link`, `x-ratelimit-*` and `etag`, and writes `capturedAt`.

## File selection (deterministic)

Candidates come from the tree, blobs only (`type: blob`, mode `100644` or `100755`). Mode `120000` is `symlink` and type `commit` is `submodule`, both omitted. Categories in priority order, each sorted by path, stopping at 30 files:

| # | Rule | Domain kind (`SourceKind`) or M1 kind |
|---|---|---|
| 1 | root `package.json` | `manifest` |
| 2 | root `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml` | `lockfile` |
| 3 | root `.nvmrc`, `.node-version`, `.tool-versions` | `runtime_pin` |
| 4 | root `.travis.yml`, `appveyor.yml`; `.github/workflows/*.yml`, `*.yaml` | `ci_config` |
| 5 | root `README*`, `CHANGELOG*` | `documentation` |
| 6 | root `LICENSE*`, `COPYING*` | `license` |
| 7 | root `tsconfig.json` | `config` |
| 8 | `*.md` under `docs/adr/`, `doc/adr/`, `docs/decisions/`, `adr/` | `decision_record` |
| 9 | targets of `main` and `bin` in `package.json`, then root `index.*` and `src/index.*` with a JS or TS extension | `source_file` |

`manifest`, `lockfile`, `runtime_pin`, `license` and `config` are new storage kinds. The domain's `SourceKind` has four values, and the adapter `toGateRecords()` exposes only records whose kind is one of them. Classification is by path, which is a heuristic. The gate still re-derives meaning from the bytes, so a misclassified file cannot support a claim it does not match.

Entry points use step 1's parsed `package.json` (JSON.parse, then Zod picks string `main` and string or object `bin`). A value is used only if it passes `isSafePath` and exists in the tree. It is never opened from disk.

## Blob handling

`gitBlobSha(bytes)` is SHA-1 of `blob <length>\0` followed by the bytes. The tree entry's `sha` must equal it. Decode with `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })` so the BOM stays in the string. A NUL byte marks the file `binary`. Content is stored as TEXT. The digest is `computeContentDigest(content)` from the domain, which hashes the UTF-8 encoding of the string, and equals the byte hash because the decode was lossless.

## Data model (migration 001, abridged)

```sql
repositories(id INTEGER PK, provider_id TEXT UNIQUE NOT NULL,            -- 'github:18288647'
             full_name TEXT NOT NULL, default_branch TEXT, archived INTEGER, license_spdx TEXT, first_seen TEXT)
snapshots(id TEXT PK,                                                    -- 'snap_' + hash(repo, sha)
          repository_id INTEGER REFERENCES repositories, sha TEXT NOT NULL,
          tree_sha TEXT NOT NULL, data_origin TEXT NOT NULL, captured_at TEXT, fingerprint TEXT NOT NULL,
          UNIQUE(repository_id, sha))
commits(repository_id, sha, author_name, author_date, committer_date, message, message_truncated,
        PRIMARY KEY(repository_id, sha))
commit_parents(repository_id, sha, ordinal, parent_sha, parent_in_window INTEGER,
               PRIMARY KEY(repository_id, sha, ordinal))
tags(repository_id, name, commit_sha, PRIMARY KEY(repository_id, name))
releases(repository_id, provider_id, tag_name, name, prerelease, published_at, tag_commit_sha NULL,
         PRIMARY KEY(repository_id, provider_id))
source_records(id TEXT PK, snapshot_id REFERENCES snapshots, repository_id, snapshot_sha, kind, path,
               author TEXT NULL, content TEXT, content_digest TEXT, git_blob_sha TEXT,
               UNIQUE(snapshot_id, path))
omitted_inputs(snapshot_id, path, reason, size, git_blob_sha NULL)
import_attempts(id TEXT PK, repo_key TEXT, status, data_origin, started_at, finished_at, snapshot_id NULL,
                fingerprint NULL, completeness, error_code NULL, requests_used INTEGER, limits_json)
  + partial UNIQUE index on repo_key WHERE status='running'
coverage_entries(attempt_id, source, state, requested, returned, note, error_code,
                 PRIMARY KEY(attempt_id, source))
```
Triggers: `BEFORE UPDATE OF content, content_digest, path, snapshot_sha ON source_records` and `BEFORE DELETE ON source_records` both `RAISE(ABORT, ...)`. Commits are shared across snapshots by (repository, SHA). A re-import inserts with `INSERT OR IGNORE`, so same inputs add no rows. A commit whose stored fields differ from a new fetch would be a data conflict and fails the import (`commit_conflict`), because a commit SHA fixes its content.

`import_attempts` and `coverage_entries` are per attempt, so a re-import adds diagnostic rows. The "zero new rows" rule applies to data tables, which are everything except those two.

Fingerprint: SHA-256 of canonical JSON containing repository ID, pinned SHA, limits, collector version, sorted commit SHAs, tag pairs, release IDs and sorted (path, digest) pairs of records and omissions. It excludes timestamps.

## API shapes

`POST /api/imports { "url": string }` returns `202 { importId, status: "running" | "completed" | "failed" | "interrupted", dataOrigin }`. `GET /api/imports/:importId` returns the attempt, the pinned SHA and snapshot ID when known, `completeness`, coverage entries, omission counts by reason, requests used, and an error code when failed. Record list entries omit content. `GET /api/records/:recordId` returns metadata, content, `contentDigest` and `integrity`. IDs are validated by regex (`imp_`, `snap_`, `rec_` plus hex).

The recorded import is available from the CLI only, not from the HTTP API, so a remote caller cannot choose a local fixture path.

## Failure modes

| Case | Result |
|---|---|
| Invalid URL | 400 `invalid_repository_url`, no request |
| Repository not found or private | import `failed`, `repository_not_found_or_private` (GitHub returns 404 for both) |
| Rate limit | affected source `failed` (`rate_limited`, reset time), later sources `failed` the same way, import completes as partial if repository and branch were read, otherwise fails |
| Network error or 5xx after one retry | source `failed` (`upstream_error`) |
| Schema mismatch | source `failed` (`invalid_response`) |
| Tree `truncated` | files `partial` with `tree_truncated` note, selection runs on what was returned |
| Blob SHA mismatch | file omitted `blob_sha_mismatch` |
| Process dies mid-import | next start marks the attempt `interrupted`, snapshots untouched |

## Test plan (by requirement)

| Req | Tests |
|---|---|
| IN-1 | domain suite still 38/38. Typecheck 0 diagnostics. Root `npm test` runs all suites. |
| IN-2 | table-driven accept and reject list (about 25 inputs) incl. `https://user:pw@github.com/a/b`, `https://github.com.evil.test/a/b`, `https://github.com:444/a/b`, `https://github.com/a/b/issues`, `%2e%2e`, Cyrillic lookalikes. |
| IN-3 | transport guard rejects non-GET and other hosts. Fetch stub sees only GET. Rate-limit, 5xx retry, timeout, oversize. Canary token absent from logs, DB and responses. Budget stops requests. |
| IN-4 | recorded import yields pinned SHA, parents in order, release-tag links only on name match, file kinds. Synthetic: symlink, submodule, binary, invalid UTF-8, oversize, hostile paths, blob SHA mismatch, file limit. CRLF and BOM preserved and digest equals independent SHA-256. |
| IN-5 | idempotent re-import (row counts equal), moved head (old rows unchanged), UPDATE and DELETE triggers fire, failed import leaves prior snapshot identical, concurrent imports share an attempt, stale `running` becomes `interrupted`, stored blob reused without a request. |
| IN-6 | coverage entries for all eight sources. Overall completeness is never `complete`. Truncation from `Link` header and tree flag. Data origin on attempt and API. |
| IN-7 | Fastify `inject` tests for each endpoint, bad Host, bad Origin, oversize body, bad IDs, integrity `failed` after a direct DB tamper in a test copy. CLI smoke on the recorded fixture. |
| IN-8 | instruction-like README and commit message stored verbatim with no side effect. Logs contain no content. |
| Gate adapter | `toGateRecords()` output passes the domain's `assertTrustedInputs` path. `computeContentDigest` on each stored record equals the stored digest. No claim is created in this milestone. |

## Open technical risks

- `@types/better-sqlite3` is 9.6.0 and the driver is 13.2.0. If types mismatch, add `apps/api/src/types/better-sqlite3.d.ts` for the used surface only.
- Fastify's logger and `inject` under type stripping are untested here. Both are plain JS dependencies, so I expect no problem. The first task proves it.
- A live import against the real API exercises behavior fixtures cannot (pagination `Link` headers, the 404 for private repositories, branch names with slashes). That is why one opt-in live run is an exit criterion, and why it depends on the owner's token decision.
