# Ingestion foundation: requirements (milestone 1)

Status: **draft, awaiting owner review.** Nothing in this spec is implemented.
Source: `REVENANT-Kiroween-2026-Plan.md` R1 and sections 4, 6 and 8, as changed by `docs/roadmap.md` (D1 to D6). Rules: `.kiro/steering/revenant-rules.md`.

## Goal

Given a public GitHub repository URL, collect a bounded, pinned, content-hashed copy of its metadata, commit graph, tags, releases and a selected set of files. Persist it in SQLite. Report honestly what was and was not collected. Expose it through a local API and CLI. Prove the stored files are accepted by the existing evidence gate types and re-verify their digests on read.

## Non-goals

No report, claim creation, baseline selection or drift rules (milestone 2). No CI runs, issues or PRs (milestone 2). No browser UI, no MCP, no model calls, no repair or runner, no deployment, no user sessions or authentication. Nothing is written to GitHub. No code from an imported repository is executed.

## Requirements

### IN-1 Workspace foundation
- Root `package.json` declares npm workspaces `packages/*` and `apps/*`. A committed `package-lock.json` exists. `engines.node` is `>=22.18`.
- New workspaces: `packages/contracts` and `apps/api`. `packages/domain` keeps its public API and its 38 existing tests unchanged.
- `npm test --prefix packages/domain` still passes with 38 tests. `npm test` at the root runs every workspace's tests.
- `npm run typecheck` runs strict `tsc --noEmit` over all workspaces and reports 0 diagnostics.
- No dependency install script runs. Dependencies are added only after a registry check of version and `engines`, and each is listed in `docs/roadmap.md` with its purpose.
- A CI workflow file for Node 22 and 24 (`npm ci`, `typecheck`, `test`) is added locally and labeled as not yet run on GitHub. It is not pushed.

### IN-2 Repository URL intake
- Accept only `https://github.com/<owner>/<repo>`, with an optional trailing `/` or `.git`. Owner and repo match GitHub's allowed characters and lengths.
- Reject, with a stable error code and no network call: other schemes, hosts (including `github.com.evil.test`, `www.github.com` and userinfo tricks), credentials, ports, queries, fragments, extra path segments, percent-encoded or Unicode lookalikes, and over-long input.
- The parsed owner and name are only a lookup key. Every later request URL uses the owner and name that GitHub returns for the repository.

### IN-3 Read-only GitHub client
- Only `GET` requests, only to `https://api.github.com`, only through typed path builders. A transport wrapper throws on any other method or host, and a test proves it.
- Every response is parsed with Zod. A response that does not match is a recorded source error (`invalid_response`), not a crash and not a partial parse.
- `GITHUB_TOKEN` is optional, read from the environment, sent only as an `Authorization` header to `api.github.com`, and never logged, stored, echoed in errors or returned by the API. A canary-token test scans logs, the database and API responses.
- Per request: 15 s timeout, 1 MiB response cap (a larger body is `response_too_large`), at most one retry on a 5xx or network error with bounded backoff. Honor `x-ratelimit-remaining`, `x-ratelimit-reset` and `retry-after`. A rate-limit hit stops collection of the affected and later sources with `rate_limited` and the reset time. The client never sleeps longer than 10 s.
- Each import has a request budget (default 45). Exceeding it stops further requests and is reported as coverage, not silently ignored.
- The transport is injectable so tests replay recorded or synthetic responses with zero network calls.

### IN-4 Pinned, bounded import
- Resolve repository ID, canonical full name, default branch, archived flag, license identifier as GitHub reports it, and visibility. Reject a repository that is not public.
- Resolve the default branch head once. That SHA is the pinned snapshot. Every later read is by that SHA or a SHA derived from it.
- Limits: 100 commits, 30 tags, 20 releases, 30 files, 100 KiB per file. Limits are configuration with these defaults and appear in the coverage record.
- Commits keep their parent edges in order. A parent outside the collected window is kept as an edge and marked as outside the window.
- A release links to a commit only when its tag name matches a collected tag. Otherwise the link stays empty.
- File selection is deterministic and follows the rule list in the design. Every candidate that was not stored is recorded in `omitted_inputs` with a reason: `too_large`, `binary`, `not_utf8`, `symlink`, `submodule`, `unsafe_path`, `file_limit`, `request_budget_exhausted`, `blob_sha_mismatch`, `tree_truncated` or `fetch_failed`.
- Each stored file's bytes are decoded as UTF-8 without normalization (line endings and BOM preserved). The git blob SHA is recomputed from the bytes and compared with the tree entry's SHA. A mismatch is an omission, not a record.
- A stored file becomes a `SourceRecord` with `repositoryId` `github:<numeric id>`, the pinned `snapshotSha`, path, content and SHA-256 `contentDigest` computed by the domain's `computeContentDigest`. The record `author` is `null`, because file content does not establish who wrote it.
- Record IDs are opaque and deterministic: `rec_` followed by 24 hex characters derived from repository, SHA, path and digest.

### IN-5 Persistence
- SQLite through better-sqlite3 with WAL, `foreign_keys=ON`, and versioned migrations recorded in `schema_migrations`. The database path comes from `REVENANT_DB` (default `./data/revenant.db`, git-ignored).
- Tables: repositories, snapshots, commits, commit_parents, tags, releases, source_records, omitted_inputs, import_attempts, coverage_entries. Unique constraints on provider identities and on (repository, SHA, path). Foreign keys for associations.
- All SQL is parameterized. Triggers reject `UPDATE` of a source record's content or digest and any `DELETE` of a source record that belongs to a completed snapshot.
- Collection happens in memory first. Data tables are written in one transaction at the end. A failed import leaves earlier snapshots byte-identical and adds only an `import_attempts` row.
- Re-importing the same pinned SHA with the same limits adds zero rows to data tables and yields the same import fingerprint. A moved head adds a new snapshot and leaves the older snapshot's rows and digests unchanged.
- Two concurrent import requests for the same repository share one attempt. An attempt left `running` by a crashed process becomes `interrupted` at the next start.
- A file whose git blob SHA is already stored for the repository is not fetched again. Its content is re-hashed before reuse.

### IN-6 Honest coverage
- Each import has one coverage entry per source: `repository`, `commits`, `tags`, `releases`, `files`, `issues`, `pull_requests`, `ci_runs`. State is one of `complete`, `truncated`, `partial`, `failed`, `not_collected`. Each entry has requested limit, returned count, a note and, for failures, an error code.
- `issues`, `pull_requests` and `ci_runs` are `not_collected` with the note "not collected in this version". Therefore overall completeness is `partial` in this milestone, and a test asserts it can never read `complete`.
- Truncation is detected from the API's `Link: rel="next"` header or tree `truncated` flag. A source that errored after retry is `failed` while other sources continue.
- Every import and every API response carries `dataOrigin`: `live_github`, `recorded_github` or `synthetic_fixture`. Recorded data carries its capture time. Synthetic data is never described as an import of a real repository.

### IN-7 Local API and CLI
- Fastify 5 with Zod-validated params and bodies, bound to `127.0.0.1` by default. Endpoints: `GET /api/health`, `POST /api/imports`, `GET /api/imports/:importId`, `GET /api/snapshots/:snapshotId/records`, `GET /api/records/:recordId`.
- Reject requests whose `Host` is not a loopback name, and `POST` requests with an `Origin` that does not match the host. Request bodies are limited to 4 KiB. All errors use `{ "error": { "code", "message" } }`.
- `GET /api/records/:recordId` re-computes the digest on read and returns `integrity: "verified" | "failed"` with the content. Content is returned only as JSON text with `X-Content-Type-Options: nosniff`.
- CLI: `import <url>`, `import --recorded <name>`, `show <importId>`. It prints status, pinned SHA, data origin and the coverage table, including the not-collected rows.

### IN-8 Untrusted content
- Repository text (paths, commit messages, README, workflow files, package.json) is never executed, evaluated, written to a path, interpolated into a URL without validation, or treated as an instruction. Parsing `package.json` for entry points uses `JSON.parse` and Zod and only produces lookup keys into the already fetched tree.
- Commit messages are stored as text, capped at 8 KiB, with a truncation flag.
- Logs include request method, path, status and counts. They never include file content, commit messages or headers.
- Tests include hostile paths (`..`, absolute, backslash, NUL, over-long), a README and commit message containing instruction-like text, a symlink, a submodule and a binary file.

### IN-9 Verification and records
- Tests run on Node 22.23.x and 24.22.x with the built-in runner and no network. A separate opt-in script runs one live import and is never part of `npm test`.
- A recorded capture of one small public repository is stored in `fixtures/github-recorded/` with its capture date, source URL, license and attribution. Synthetic edge cases live in `fixtures/synthetic/` or in test builders and are labeled synthetic.
- At the end of the milestone: `docs/STATUS.md`, `README.md`, `docs/build-log.md` and `tasks.md` are updated and the work is committed locally. Nothing is pushed.

## Decisions I need from the owner

1. **GitHub token.** Without a token the limit is 60 requests per hour, which allows about one fresh import per hour plus cached re-imports. Do you want to provide a fine-grained, read-only, public-repositories token through `GITHUB_TOKEN` for live imports? If not, live imports will be rare and most checks will use recorded data.
2. **Blueprint changes D1 to D6** in `docs/roadmap.md`, especially D1 (own read-only `fetch` client instead of Octokit) and D5 (CI runs, issues and PRs move to milestone 2).
3. **Recorded real capture.** May I capture the public `sass/node-sass-middleware` metadata and a handful of its small files (GitHub reports MIT) as a committed fixture with attribution? This is a read-only GET of about 40 requests, and it does not assert that the repository is broken.
4. **File limit of 100 KiB and 30 files.** Lockfiles are usually larger than 100 KiB and would be recorded as `too_large` omissions with their size and blob SHA. Acceptable for now?
5. **`author: null`.** Authorship of decision records stays unknown until a later milestone derives it from the commit that last changed the file. Acceptable?
