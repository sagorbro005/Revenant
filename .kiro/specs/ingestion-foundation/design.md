# Ingestion foundation: design (milestone 1)

Status: approved with corrections on November 22, 2026. Requirements: `requirements.md` (IN-1 to IN-10).

## Layout

```
package.json, tsconfig.json     workspaces, scripts; one strict tsc --noEmit project over all workspaces
.github/workflows/ci.yml        Node 22 and 24 matrix (not yet run on GitHub)
.env.example                    names only: GITHUB_TOKEN, REVENANT_DB
packages/domain/                unchanged
packages/contracts/src/         repository-url.ts, coverage.ts (types and Zod enums shared with clients)
apps/api/src/
  config.ts                     limits and env parsing
  github/transport.ts           Transport, RawResponse, FetchTransport, ReadOnlyGuard
  github/recorded.ts            RecordedTransport (replay), RecordingTransport (capture, schema-projected)
  github/schemas.ts             Zod schemas per endpoint, projectForRecording()
  github/client.ts              typed GET builders, retry, rate-limit state, budget, size caps
  ingest/paths.ts               isSafePath
  ingest/blob.ts                gitBlobSha, decodeUtf8, binary detection
  ingest/select-files.ts        stage1() and stage2() selection with omissions
  ingest/fingerprint.ts         canonical JSON and the three fingerprints
  ingest/collect.ts             orchestration, assembles an in-memory CollectionResult
  ingest/service.ts             ImportService: single-flight, background run, interrupted cleanup
  db/open.ts, migrations/001_init.sql
  db/store.ts                   startCollection, publishCollection, reads, verifyRecord, toGateRecords
  http/server.ts                Fastify app factory and routes
  cli.ts
apps/api/test/                  node:test suites, support/synthetic-github.ts builder (labeled synthetic)
fixtures/github-recorded/<name>/  manifest.json, responses/*.json, ATTRIBUTION.md
```

One root `tsconfig.json` replaces the planned base plus per-package files. It is simpler, and every workspace must type-check together anyway.

## Identity model

```
IMMUTABLE CONTENT (insert-only, shared)                 PER COLLECTION (written once, then frozen)
repositories(provider_id)                               collections  one row per import run: origin, versions, limits,
  snapshots(repo, sha, tree_sha)                                     times, repo observations, fingerprints, status
  commits(repo, sha, ...)                                 collection_commits(position)      window membership
    commit_parents(repo, sha, ordinal, parent_sha)        collection_tags / collection_releases   observations + observed_at
  source_records(repo, sha, path, blob sha, digest)       collection_files(kind, rule, position)  membership + classification
                                                          omitted_inputs, coverage_entries
```

`parent_in_window` is a view that joins a collection's membership to the immutable edges:

```sql
CREATE VIEW collection_commit_parents AS
SELECT cc.collection_id, cp.sha, cp.ordinal, cp.parent_sha,
       EXISTS (SELECT 1 FROM collection_commits x WHERE x.collection_id = cc.collection_id AND x.sha = cp.parent_sha) AS parent_in_window
FROM collection_commits cc JOIN commit_parents cp ON cp.repository_id = cc.repository_id AND cp.sha = cc.sha;
```

### Why this shape
- The same SHA can be collected under different limits, with partial outcomes, by different collector versions and from live or recorded data. Each result is its own collection, so none overwrites or masquerades as another. A report in a later milestone cites one collection ID.
- A file record is identified by (repository, SHA, path, blob SHA, digest). The classification (`kind`) is a collection decision, so a changed classifier cannot rewrite a record.
- Repository metadata (name, archived flag, license, default branch) is mutable, so it lives on the collection as an observation.

### Re-import, enrichment, idempotency (tested)

| Scenario | Content tables | Collection |
|---|---|---|
| Replay of identical captured inputs, same limits and collector | no new rows | new row, origin `recorded_github`, same content, observation and outcome fingerprints as the first replay |
| Live re-import, same SHA, same data | no new rows | new row, same content fingerprint |
| Live re-import, same SHA, tags or releases changed | no new rows | new row, same content fingerprint, different observation fingerprint. The first collection still shows its original tags |
| Same SHA, larger limits after a partial collection | new commits and files only | new row with a superset membership. The first collection's membership, omissions, coverage, limits and fingerprints are byte-identical to before |
| Same SHA, smaller limits | no new rows | new row with a subset. Nothing is removed from the first |
| Head moved | new snapshot, new commits, new files | new row. Old snapshot and collections untouched |
| Existing content row differs from newly fetched value | unchanged | collection `failed`, `content_conflict` |
| Live and recorded collections of the same SHA | shared | separate rows, separate origins, never merged |

## Import flow

```
parseRepositoryUrl
  -> startCollection(): single-flight on lowercase "owner/name"; INSERT collections(status=running)
  -> GET /repos/{o}/{n}                                  repository observation (reject private)
  -> GET /repos/{full_name}/branches/{default_branch}    pinned sha, tree sha
  -> GET commits?sha={pinned}&per_page={limit}            window and parents
  -> GET tags?per_page={limit}, GET releases?per_page={limit}   observations, observed_at = response time
  -> GET git/trees/{tree sha}?recursive=1
  -> stage 1: selectStage1(tree)             categories 1-8, no network
  -> fetch package.json first (reuse stored blob if present), validate with Zod
  -> stage 2: selectStage2(tree, manifest)   category 9: main, bin, root index.*, src/index.*
  -> fetch remaining selected blobs in selection order (reuse stored blobs, else GET git/blobs/{sha})
  -> assemble in memory, compute fingerprints
  -> publishCollection(): one transaction: insert-if-absent content with conflict checks, collection memberships, coverage; UPDATE collection to completed
```

A failure in the repository or branch step marks the collection `failed` with no snapshot. A failure in any later source becomes a `failed` coverage entry and collection continues.

Requests for a fresh import: 6 metadata requests, then one request per fetched file, including package.json. Retries and the package.json fetch count against the budget (default 45). A re-import of an unchanged head with all blobs stored costs 6 requests.

The default-branch name is encoded per path segment. Behavior against live GitHub for slash-containing branch names is not verified.

## Selection rules (deterministic)

Candidates are tree entries of type `blob` with mode `100644` or `100755`. Mode `120000` is omitted as `symlink`, type `commit` as `submodule`. Categories in order, each sorted by path, capped by the file limit:

| # | Stage | Rule | Kind |
|---|---|---|---|
| 1 | 1 | root `package.json` | `manifest` |
| 2 | 1 | root `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml` | `lockfile` |
| 3 | 1 | root `.nvmrc`, `.node-version`, `.tool-versions` | `runtime_pin` |
| 4 | 1 | root `.travis.yml`, `appveyor.yml`; `.github/workflows/*.yml\|yaml` | `ci_config` |
| 5 | 1 | root `README*`, `CHANGELOG*` | `documentation` |
| 6 | 1 | root `LICENSE*`, `COPYING*` | `license` |
| 7 | 1 | root `tsconfig.json` | `config` |
| 8 | 1 | `*.md` under `docs/adr/`, `doc/adr/`, `docs/decisions/`, `adr/` | `decision_record` |
| 9 | 2 | `main` and `bin` targets from the validated `package.json`, then root `index.*` and `src/index.*` with a JS or TS extension | `source_file` |

Stage 2 runs only if `package.json` was stored and validated. The `main` and `bin` strings are normalized (leading `./` removed), must pass `isSafePath`, and are looked up in the tree map. They are never opened from disk. `index.*` fallbacks are also added in stage 2 so they are accounted for together. A file that matches two rules keeps its first (earliest) category.

Kinds `manifest`, `lockfile`, `runtime_pin`, `license` and `config` are not domain `SourceKind`s. `toGateRecords(collectionId)` returns only files whose kind is one of the four domain kinds. Classification by path is a heuristic. The gate re-derives meaning from bytes.

The file limit applies to the combined ordered list, so stage 2 uses the slots that remain after stage 1.

## Transport, client and rate-limit state

```ts
interface RawResponse { status: number; headers: Record<string,string>; body: string; receivedAt: string; rateLimit: LiveRateLimit | null }
interface Transport { readonly origin: DataOrigin; get(url: URL, init: { headers: Record<string,string>; signal: AbortSignal; maxBytes: number }): Promise<RawResponse> }
```
- `FetchTransport` (origin `live_github`): hardcodes `method: 'GET'`, `redirect: 'error'`, no body, a fixed `User-Agent`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28` (GitHub accepted it on November 22, 2026), and adds `Authorization` only when a token exists. It parses `x-ratelimit-*` into `rateLimit`, and reads the body with a byte cap.
- `RecordedTransport` (origin `recorded_github`): serves `GET <path>?<sorted query>` from the fixture and fails on an unknown key. It **always returns `rateLimit: null`** and omits `retry-after`. Captured rate-limit headers are stored under `capturedRateLimit` in the fixture as provenance only. `receivedAt` is the fixture's captured time.
- `SyntheticTransport` in the test builder: origin `synthetic_fixture`.
- `RecordingTransport` wraps a live transport. Bodies are projected through the same Zod schemas before storage, so author emails, logins and avatar URLs are not written. Only `link` is kept from headers. Manifest records capture time, tool version and the projection note.
- `ReadOnlyGuard` wraps any transport and rejects any URL whose origin is not `https://api.github.com`.
- The client keeps `rateLimit` state only from `response.rateLimit`. Before a request: if state says `remaining === 0` and reset is in the future, throw `rate_limited` without a request. On 429, or 403 with `rateLimit.remaining === 0` or a `retry-after`: if the wait is at most 10 s and not retried, sleep (injectable) and retry once, else throw `rate_limited` with the reset time. A 403 without live limit evidence is `forbidden`. This is why replay cannot be mistaken for a live limit.
- Observation times: tags, releases and repository metadata record `receivedAt` from their response. The collection records `capturedAt` (original capture time for replays) and `collectedAt` (this run).

## Blob handling

`gitBlobSha(bytes)` is SHA-1 of `blob <length>\0` plus the bytes. It must equal the tree entry's `sha`. Decode with `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })` so a BOM stays in the string. A NUL byte marks the file `binary`. Content is stored as TEXT. The digest is the domain's `computeContentDigest(content)`.

## Fingerprints

Canonical JSON: sorted keys, no whitespace, arrays sorted by the listed keys, `v: 1`.
- content: `{ repositoryId, sha, treeSha, commits: [{ sha, parents, authorName, authorDate, committerDate, messageDigest }] by sha, files: [{ path, gitBlobSha, contentDigest }] by path }`
- observation: `{ tags: [{ name, commitSha }] by name, releases: [{ providerId, tagName, name, prerelease, publishedAt, tagCommitSha }] by providerId }`
- outcome: `{ content, observation, collectorVersion, limits, coverage: [{ source, state, requested, returned, errorCode }], omissions: [{ path, reason, size, gitBlobSha }] }` using the two fingerprints above.

Timestamps (`observed_at`, `collectedAt`, `capturedAt`), origin, requests used, and note text are excluded.

## Schema (migration 001, abridged)

```sql
repositories(id INTEGER PRIMARY KEY, provider_id TEXT NOT NULL UNIQUE, first_seen_at TEXT NOT NULL)
snapshots(id TEXT PRIMARY KEY, repository_id INTEGER NOT NULL REFERENCES repositories(id), sha TEXT NOT NULL, tree_sha TEXT NOT NULL, first_seen_at TEXT NOT NULL, UNIQUE(repository_id, sha))
commits(repository_id, sha, author_name, author_date, committer_date, message, message_truncated, message_digest, PRIMARY KEY(repository_id, sha))
commit_parents(repository_id, sha, ordinal, parent_sha, PRIMARY KEY(repository_id, sha, ordinal), FOREIGN KEY(repository_id, sha) REFERENCES commits)
source_records(id TEXT PRIMARY KEY, repository_id, snapshot_id REFERENCES snapshots(id), snapshot_sha, path, content, content_digest, git_blob_sha, size_bytes, UNIQUE(snapshot_id, path))
collections(id TEXT PRIMARY KEY, repo_key, repository_id NULL, snapshot_id NULL, status CHECK IN (running, completed, failed, interrupted),
            data_origin CHECK IN (live_github, recorded_github, synthetic_fixture), collector_version, limits_json,
            started_at, finished_at, captured_at, replay_source NULL, repo_full_name, repo_default_branch, repo_archived, repo_license_spdx,
            pinned_sha, completeness, suitable_for_repair INTEGER NOT NULL DEFAULT 0 CHECK (suitable_for_repair = 0),
            content_fingerprint, observation_fingerprint, outcome_fingerprint, requests_used, rate_limit_observed_json, error_code, error_detail)
  UNIQUE INDEX collections_one_running ON collections(repo_key) WHERE status = 'running'
collection_commits(collection_id, position, repository_id, sha, PRIMARY KEY(collection_id, sha), UNIQUE(collection_id, position))
collection_tags(collection_id, name, commit_sha, observed_at, PRIMARY KEY(collection_id, name))
collection_releases(collection_id, provider_id, tag_name, name, prerelease, published_at, tag_commit_sha NULL, observed_at, PRIMARY KEY(collection_id, provider_id))
collection_files(collection_id, record_id REFERENCES source_records(id), kind, selection_rule, position, PRIMARY KEY(collection_id, record_id))
omitted_inputs(collection_id, path, reason, size_bytes NULL, git_blob_sha NULL, PRIMARY KEY(collection_id, path, reason))
coverage_entries(collection_id, source, state, requested, returned, note, error_code, PRIMARY KEY(collection_id, source))
```

Triggers abort `UPDATE` and `DELETE` on every table above except `collections`, and abort `UPDATE` and `DELETE` on `collections` unless the old status is `running` (update only). Insertions into child tables happen inside the publication transaction. `schema_migrations` is the only mutable table.

## API shapes

`POST /api/imports { url }` returns `202 { collectionId, status, dataOrigin }`. `GET /api/collections/:id` returns provenance (origin, capturedAt, collectedAt, collectorVersion, limits, requestsUsed, replaySource), repository observation, pinned SHA, snapshot, fingerprints, completeness, `suitableForRepair: false` with `suitableForRepairReason`, coverage entries, omission counts by reason, tag and release observations with `observedAt`, and an error code when failed. Record list entries omit content. `GET /api/records/:id` returns metadata, content, digest and `integrity`.

## Failure modes

| Case | Result |
|---|---|
| Invalid URL | 400 `invalid_repository_url`, no request |
| Repository not found or private | collection `failed`, `repository_not_found_or_private` |
| Live rate limit | affected and later sources `failed` (`rate_limited`, reset time), collection published as partial if repository and branch were read |
| Network error or 5xx after one retry | source `failed` (`upstream_error`) |
| Schema mismatch | source `failed` (`invalid_response`) |
| Tree `truncated` | files `partial`, omission `tree_truncated` |
| Blob SHA mismatch | file omitted `blob_sha_mismatch` |
| Existing content differs | collection `failed` (`content_conflict`), nothing written |
| Process dies mid-import | next start marks it `interrupted` |

## Test plan (by requirement)

| Req | Tests |
|---|---|
| IN-1 | domain suite 38/38. Typecheck 0 diagnostics. Root `npm test` runs all suites on Node 22 and 24. |
| IN-2 | table-driven accept and reject list. |
| IN-3 | guard rejects other hosts. Stub `fetch` sees only `GET`, no body, `redirect: 'error'`. Retry, timeout, oversize, budget, live rate-limit blocking. **Replay of a fixture captured with `remaining: 0` completes and records no limit.** Canary token absent from logs, DB and responses. |
| IN-4 | recorded import: pinned SHA, parents, release-tag links. Synthetic: symlink, submodule, binary, invalid UTF-8, oversize, hostile paths, blob mismatch, file limit, tree truncation. **Two-stage selection: entry point selected only after package.json validated; package.json fetch counted; invalid, missing, oversize or unfetched package.json produces `entrypoints_unavailable` and no entry points; budget exhausted between stages.** CRLF and BOM kept and digest equals independent SHA-256. `author` is null. |
| IN-5 | unchanged replay: same three fingerprints, zero new content rows, new collection row. Changed tags at same SHA: new observation fingerprint, original collection unchanged. Partial-to-full: earlier collection byte-identical, content rows added only. Different limits. Live and recorded collections separate. `parent_in_window` differs between a 5-commit and a 10-commit window while edges are identical. Triggers. Conflict detection. Atomic failure. Single-flight. Interrupted. Blob reuse. |
| IN-6 | coverage for all eight sources, completeness never `complete`, truncation from `Link` and tree flag, provenance fields. |
| IN-7 | `inject` tests for each endpoint, bad Host, bad Origin, oversize body, bad IDs, integrity `failed` after test-only tampering. CLI smoke on the recorded fixture. |
| IN-8 | instruction-like text stored verbatim without effect. Logs contain no content. Recorded fixture contains no emails. |
| IN-10 | `suitable_for_repair` is 0 and the DB rejects 1. API and CLI show it. |
| Gate adapter | `toGateRecords()` yields records accepted by the domain's trusted-input checks with matching digests, and `author` null. No claim is created in this milestone. |

## Open technical risks

- `@types/better-sqlite3` is 9.6.0 and the driver is 13.2.0. If they disagree, add a local declaration for the used surface.
- Live behavior that fixtures cannot prove: pagination `Link` headers, 404 for private repositories, slash-containing branch names. The live capture exercises the first of these.

## Implementation notes (November 22, 2026)

Where the finished code differs from the design above:

- The synthetic GitHub builder lives in `apps/api/test/support/synthetic-github.ts`. There is no `fixtures/synthetic/` directory.
- `fixtures/github-recorded/node-sass-middleware/` holds the only recorded capture. It is real third-party data, labeled in its `ATTRIBUTION.md`.
- `tsconfig.base.json` was not created. One root `tsconfig.json` covers all workspaces.
- Draft releases are excluded from `collection_releases`. GitHub shows drafts only to users with push access, so they are not public observations.
- `too_large` files do not consume a file-limit slot. A 150 KiB lockfile is recorded as an omission and the next candidate takes its place.
- The client has `getRateLimit()` for the CLI. It counts against the local request budget even though GitHub does not count `/rate_limit` against the core quota.
- Fastify's default `text/plain` body parser is removed, so a browser cannot send a cross-origin "simple" POST that Fastify would accept. Only `application/json` is parsed.
- `apps/api/test/support/block-network.ts` is preloaded with `--import` for every API test run, so a routine test cannot reach the real network. Tests of the real `FetchTransport` use their own `fetch` stub.
- `ImportService.recoverInterrupted()` is called by the CLI and server at start-up, and not by the constructor.
- The CLI `capture` command writes a fixture only after the import succeeds and refuses to overwrite an existing fixture.
