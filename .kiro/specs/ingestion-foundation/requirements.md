# Ingestion foundation: requirements (milestone 1)

Status: **approved by the owner on November 22, 2026 with the corrections below. Implemented and verified locally on November 22, 2026. See `tasks.md` for results. Awaiting the owner's review of the finished milestone.**
Source: `REVENANT-Kiroween-2026-Plan.md` R1 and sections 4, 6 and 8, as changed by `docs/roadmap.md` (D1 to D6). Rules: `.kiro/steering/revenant-rules.md`. The completed evidence gate in `packages/domain` is preserved.

## Goal

Given a public GitHub repository URL, collect a bounded, pinned, content-hashed copy of its metadata, commit graph, tags, releases and a selected set of files. Persist it in SQLite. Keep immutable repository content separate from the collections that observed it. Report honestly what each collection did and did not capture. Expose it through a local API and CLI. Prove the stored files are accepted by the existing evidence gate types and re-verify their digests on read.

## Non-goals

No report, claim creation, baseline selection or drift rules (milestone 2). No CI runs, issues or PRs (milestone 2). No browser UI, MCP, model calls, runner, deployment, user sessions or authentication. Nothing is written to GitHub. No imported code is executed. Bounded collections are **not** inputs for repair verification (IN-10).

## Terms

- **Content identity**: facts fixed by a commit SHA. The repository, the snapshot (SHA and tree SHA), commits and their parent edges, and file bytes at (SHA, path). Immutable. Shared by every collection.
- **Collection**: one import run. It records what was observed, with which limits, collector version and data origin, and what was omitted. Immutable once finished. Collections never overwrite each other.
- **Observation**: a fact about mutable state at a time, such as tags, releases, and repository metadata (name, archived flag, license, default branch). Observations belong to one collection and carry the time they were observed.
- **Data origin**: `live_github`, `recorded_github` (replay of a captured fixture) or `synthetic_fixture`. Set by the transport, never by the caller.

## Requirements

### IN-1 Workspace foundation
- Root `package.json` declares npm workspaces `packages/*` and `apps/*`. A committed `package-lock.json` exists. `engines.node` is `>=22.18`.
- New workspaces: `packages/contracts` and `apps/api`. `packages/domain` keeps its public API, source and its 38 existing tests unchanged.
- `npm test --prefix packages/domain` still passes with 38 tests. `npm test` at the root runs every workspace's tests.
- `npm run typecheck` runs strict `tsc --noEmit` over all workspaces with 0 diagnostics.
- No dependency install script runs. Every dependency is added after a registry check of version and `engines`, and installed versions are recorded in `docs/roadmap.md`. Compatibility with Node 22 and 24 is verified by running the suite on both.
- A CI workflow file for Node 22 and 24 is added locally and labeled as not yet run on GitHub. It is not pushed.

### IN-2 Repository URL intake
- Accept only `https://github.com/<owner>/<repo>`, with an optional trailing `/` or `.git`. Owner and repo match GitHub's allowed characters and lengths.
- Reject, with a stable error code and no network call: other schemes, hosts (including `github.com.evil.test`, `www.github.com`, userinfo tricks), credentials, ports, queries, fragments, extra path segments, percent-encoded or Unicode lookalikes, and over-long input.
- The parsed owner and name are only a lookup key. Every later request URL uses the full name GitHub returns for the repository.

### IN-3 Read-only GitHub client
- Only `GET` requests, only to `https://api.github.com`, only through typed path builders. A guard throws on any other host. The transport interface has no method parameter. A test proves the real transport sends only `GET`, with no body and with redirects disabled.
- Every response is parsed with Zod. A mismatch is a recorded source error (`invalid_response`), not a crash and not a partial parse.
- `GITHUB_TOKEN` is optional, read from the environment, sent only by the live transport and only to `api.github.com`, and never logged, stored, echoed in errors or returned by the API. A canary-token test scans logs, the database and API responses.
- Per request: 15 s timeout, 1 MiB response cap (`response_too_large`), at most one retry on a 5xx or network error with bounded backoff. The client never sleeps longer than 10 s.
- **Rate-limit state comes only from live responses.** A recorded or synthetic transport reports no rate-limit state, even if the captured data contained `x-ratelimit-*` headers. Captured headers are kept as provenance in the fixture and are never used as current limits. A live `remaining: 0` response blocks later requests until its reset time with `rate_limited`. A test replays a fixture captured with `remaining: 0` and shows that replay completes, uses no limit state and records none in the collection.
- Each collection has a request budget (default 45). Every GET counts, including retries and the package.json request. Exceeding it stops further requests and is reported as coverage.
- The transport is injectable. Tests replay recorded or synthetic responses with zero network calls.

### IN-4 Pinned, bounded collection
- Resolve repository ID, canonical full name, default branch, archived flag, license identifier as GitHub reports it, and visibility. Reject a repository that is not public. These are observations of the collection.
- Resolve the default branch head once. That SHA is the pinned snapshot. Every later read is by that SHA or a SHA derived from it.
- Configurable limits with defaults: 100 commits, 30 tags, 20 releases, 30 files, 100 KiB per file. Maximums are enforced (100 per list, 100 files, 512 KiB per file). Limits are stored with the collection and in its coverage.
- **Commit parent edges are immutable content.** They are stored once per (repository, commit). Whether a parent lies inside a collection's commit window is derived from that collection's membership, never stored on the edge.
- **Tags and releases are timestamped observations of a collection.** They can change while the pinned SHA stays the same. A later collection never edits an earlier collection's tags or releases. A release links to a commit only when its tag name matches a tag in the same collection.
- **File selection is two-stage.** Stage 1 selects candidates that do not depend on file contents and fetches and validates `package.json` first. Stage 2 uses the validated manifest's `main` and `bin` values to add entry points. The `package.json` request and every later request count against the budget. If `package.json` is missing, too large, invalid or not fetched, the entry-point stage is skipped and recorded as an omission `entrypoints_unavailable`.
- Every selected candidate that was not stored is recorded in `omitted_inputs` with a reason: `too_large`, `binary`, `not_utf8`, `symlink`, `submodule`, `unsafe_path`, `file_limit`, `request_budget_exhausted`, `blob_sha_mismatch`, `tree_truncated`, `fetch_failed` or `entrypoints_unavailable`.
- Each stored file's bytes are decoded as UTF-8 without normalization (line endings and BOM preserved). The git blob SHA is recomputed from the bytes and compared with the tree entry. A mismatch is an omission.
- A stored file is a `SourceRecord` with `repositoryId` `github:<numeric id>`, the pinned `snapshotSha`, path, content and a SHA-256 `contentDigest` from the domain's `computeContentDigest`. **The record `author` is `null`.** Authorship or approval of a decision record is never inferred from the author of the last commit that touched the file.
- The `kind` of a file (for example `documentation`, `decision_record`) is the collection's classification by path. It belongs to the collection's file membership, not to the immutable record. Record IDs are opaque and deterministic: `rec_` and 24 hex characters derived from repository, SHA, path and digest.

### IN-5 Persistence, re-import and enrichment
- SQLite through better-sqlite3 with WAL, `foreign_keys=ON` and versioned migrations in `schema_migrations`. The path comes from `REVENANT_DB` (default `./data/revenant.db`, git-ignored). All SQL is parameterized.
- Content tables (repositories, snapshots, commits, commit_parents, source_records) are insert-only. Triggers reject `UPDATE` and `DELETE`. Collection tables are written in one transaction when a collection is published. A finished collection and its child rows can never be updated or deleted.
- **Re-import.** Every import creates a new collection with its own provenance. Content tables use insert-if-absent. If a row already exists, the new value must equal it, otherwise the import fails (`content_conflict`) and the stored row stays as it was.
- **Enrichment.** A later collection at the same SHA with larger limits or more evidence adds content rows (more commits, more files) and its own memberships. The earlier collection's membership, omissions, coverage, limits and fingerprints remain exactly as they were. Partial-to-full is therefore two collections, not an edit.
- **Fingerprints** (SHA-256 of canonical JSON, no timestamps, no origin):
  - `content_fingerprint`: repository ID, SHA, tree SHA, the collection's commits with parents, and its files as (path, blob SHA, digest).
  - `observation_fingerprint`: the collection's tags and releases.
  - `outcome_fingerprint`: the two above plus collector version, limits, coverage states and omissions.
- **Idempotency.** Replaying identical captured inputs with the same limits and collector version yields identical content, observation and outcome fingerprints, adds zero rows to content tables, and still creates a new collection row with `data_origin = recorded_github`. A live re-import at an unchanged SHA keeps the content fingerprint if the same data is returned, and may legitimately produce a different observation fingerprint (changed tags or releases) or a different content fingerprint (more or fewer files, because of changed limits or newly available data).
- A moved head creates a new snapshot. Older snapshots and collections are untouched.
- Two concurrent import requests for the same repository share one running collection. A collection left `running` by a crashed process becomes `interrupted` at the next start.
- A file whose git blob SHA is already stored for the repository is not fetched again. Its content is re-hashed and its blob SHA recomputed before reuse.

### IN-6 Honest coverage and provenance
- Each collection has one coverage entry per source: `repository`, `commits`, `tags`, `releases`, `files`, `issues`, `pull_requests`, `ci_runs`. State is one of `complete`, `truncated`, `partial`, `failed`, `not_collected`, with requested limit, returned count, a note and an error code for failures.
- `issues`, `pull_requests` and `ci_runs` are `not_collected` ("not collected in this version"). Overall completeness is therefore `partial`, and a test asserts it never reads `complete` in this milestone.
- Truncation is detected from the API's `Link: rel="next"` header and the tree `truncated` flag.
- Every collection and API response carries `dataOrigin`, `capturedAt` (for recorded data, the original capture time), `collectedAt` (when this run happened), the collector version, limits, requests used and, for replays, the fixture name and manifest digest. Recorded and live collections of the same SHA stay separate rows and are never merged or substituted for each other.
- Synthetic data is never described as an import of a real repository.

### IN-7 Local API and CLI
- Fastify 5 with Zod-validated params and bodies, bound to `127.0.0.1`. Endpoints: `GET /api/health`, `POST /api/imports`, `GET /api/collections`, `GET /api/collections/:collectionId`, `GET /api/collections/:collectionId/records`, `GET /api/records/:recordId`.
- Reject requests whose `Host` is not a loopback name, and any request whose `Origin` does not match its host. Bodies are limited to 4 KiB. Errors use `{ "error": { "code", "message" } }`.
- `GET /api/records/:recordId` recomputes the digest on read and returns `integrity: "verified" | "failed"` with the content as JSON text and `X-Content-Type-Options: nosniff`.
- Replay of recorded data is available only from the CLI, so an HTTP caller cannot choose a local fixture path.
- CLI: `import <url>`, `import --recorded <name>`, `capture <url> --name <name>`, `show <collectionId>`, `list`, `rate-limit`. Output includes status, pinned SHA, data origin, fingerprints and the coverage table with the not-collected rows.

### IN-8 Untrusted content
- Repository text (paths, commit messages, README, workflow files, package.json) is never executed, evaluated, written to a path, interpolated into a URL without validation, or treated as an instruction. `package.json` is parsed with `JSON.parse` and Zod and yields only lookup keys into the already fetched tree.
- Commit messages are stored as text capped at 8192 characters with a truncation flag and a digest of the full message.
- Logs include request method, path, status and counts. They never include file content, commit messages or headers.
- Tests include hostile paths, instruction-like README and commit message text, a symlink, a submodule and a binary file.
- Recorded fixtures keep only fields the collector uses. Commit author emails, account logins and avatar URLs are not captured.

### IN-9 Verification and records
- Tests run on Node 22.23.x and 24.22.x with the built-in runner and no network. A separate opt-in script runs one live import and is never part of `npm test`.
- A recorded capture of `sass/node-sass-middleware` is stored in `fixtures/github-recorded/` with capture timestamps, source URL, the repository's license text and attribution. Synthetic edge cases are built by test code and labeled synthetic.
- At the end: `docs/STATUS.md`, `README.md`, `docs/build-log.md`, `tasks.md` and the roadmap are updated, and the work is committed locally. Nothing is pushed.

### IN-10 Bounded collections are not repair inputs
- Every collection records `suitable_for_repair = 0`, enforced by a database `CHECK`, and the API and CLI show it with the reason: "bounded file selection for static analysis; repair verification needs the exact full snapshot in the isolated runner". Nothing in this milestone sets it to true. Later milestones must not treat the 30-file, 100 KiB defaults as sufficient for a verified repair.

## Owner decisions (November 22, 2026)

- D1 to D6 accepted, subject to actual installation and compatibility checks.
- No GitHub token initially. Recorded fixtures for routine tests. A bounded live capture when the rate limit permits (7 of 60 requests used and 53 remaining at 20:00 local time). If a token becomes necessary, the status document explains how to configure it locally without pasting it into chat.
- Read-only capture of `sass/node-sass-middleware` approved, with attribution, license text and capture timestamps.
- Defaults of 30 files and 100 KiB per file, configurable, with explicit omissions.
- Authors stay `null` when unknown.
