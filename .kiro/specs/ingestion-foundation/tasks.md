# Ingestion foundation: tasks (milestone 1)

Status: **implemented and verified locally on November 22, 2026. Awaiting the owner's review.** Nothing is pushed.
A task is ticked only after its check ran and passed. Results are under "Test results".

- [x] 1. Spec corrections: content versus collection identity, observations, derived parent-in-window, fingerprints, two-stage selection, replay rate-limit rule (requirements, design, tasks).
- [x] 2. Workspace foundation (IN-1): root `package.json`, `tsconfig.json`, `.env.example`, registry checks, install with no install scripts approved.
  - Domain 38/38 unchanged. `npm run typecheck` 0 diagnostics. Fastify, Zod and better-sqlite3 load under type stripping on Node 22 and 24.
- [x] 3. `packages/contracts`: URL parser, coverage and origin types (IN-2, IN-6). 55 tests, including 6 accepted and 49 rejected URL forms.
- [x] 4. Read-only GitHub client (IN-3): transports, guard, schemas, client, budget, live-only rate-limit state, recording projection.
- [x] 5. Blob, path and two-stage selection (IN-4, IN-8).
- [x] 6. SQLite schema, triggers, store (IN-5).
- [x] 7. Collection orchestration, fingerprints, coverage, import service (IN-4, IN-5, IN-6, IN-10).
- [x] 8. Synthetic builder and tests: unchanged replay, changed tags, partial-to-full, different limits, live/recorded separation, parent-in-window, replay rate-limit headers, head movement.
- [x] 9. API and CLI (IN-7).
- [x] 10. Rate-limit check, bounded live capture of `sass/node-sass-middleware`, fixture, attribution, offline replay test (IN-9).
- [x] 11. Gate adapter check.
- [x] 12. CI workflow file (written, **not run on GitHub**), README, STATUS, build log, roadmap, results below. Local commit.

## Test results

All runs on November 22, 2026, Windows x64. Routine tests run with `fetch` replaced by a function that throws, so they cannot reach the network.

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| `packages/domain` (existing evidence gate, unchanged) | 38 / 38 | 38 / 38 |
| `packages/contracts` | 55 / 55 | 55 / 55 |
| `apps/api` | 105 / 105 | 105 / 105 |
| Total | **198 / 198** | **198 / 198** |
| `npm run typecheck`, TypeScript 7.0.2, strict | 0 diagnostics | not run (type check runs once, on the installed compiler) |
| Clean copy, `npm ci --ignore-scripts`, typecheck, tests (earlier run, 193 tests before the last 5 were added) | pass | pass |
| Root `npm test` exit code with one deliberately failing test | 1 (failure not masked) | not run |

Coverage by requirement:

- IN-2: 55 URL tests in `packages/contracts`.
- IN-3: `github-client.test.ts` (guard, GET-only, retry, budget, live rate-limit state, replay never uses captured limits, canary token).
- IN-4, IN-8: `two-stage-selection.test.ts`, `untrusted-content.test.ts`, `collection.test.ts`.
- IN-5: `provenance.test.ts` and `database.test.ts` (unchanged replay, changed tags, partial-to-full, smaller limits, different limits, live/recorded separation, parent-in-window, head movement, triggers, conflicts, atomic failure, single-flight, interrupted, blob reuse).
- IN-6, IN-10: `collection.test.ts`, `http-api.test.ts`, `recorded-capture.test.ts`.
- IN-7: `http-api.test.ts`, `cli.test.ts`, and a manual smoke test of the running server over real HTTP.
- Gate adapter: `gate-adapter.test.ts`.

Mutation checks. I broke six behaviors one at a time and confirmed the suite fails each time (the file was restored after each): trusting rate-limit state from a non-live transport, putting tags into the content fingerprint, selecting entry points without a validated manifest, removing the record-immutability trigger, inferring record authors, and not counting fetches against the budget. All six were caught.

Live verification (read-only, unauthenticated):

| Step | Result |
|---|---|
| Live capture of `sass/node-sass-middleware` | completed, 12 requests, pinned SHA `f6c19edc966b73805c16755aabd201eef4fcc377`, 6 files, no omissions, commits truncated at 100 |
| Offline replay of the capture | same three fingerprints, 6 requests (stored blobs reused after re-hashing) |
| Second live import, same database | same three fingerprints, 6 requests, no new content rows |
| Live import through the running HTTP server, first attempt | failed with `rate_limited` after 1 request, correctly, because the shared unauthenticated limit was already 0 |
| Live import through the running HTTP server, single retry at 22:31 local time | **completed**: 6 requests, pinned SHA `f6c19ed…`, fingerprints identical to the three earlier collections, LICENSE record `integrity: verified`, `author: null` |
| Live imports of other repositories | not run |
| Branch names containing slashes against real GitHub | not verified |

## Files changed

New in this milestone (see `git show --stat` of the milestone commit for the exact list):

- Workspace: `package.json`, `package-lock.json`, `tsconfig.json`, `.env.example`, `.github/workflows/ci.yml`.
- `packages/contracts/`: `package.json`, `src/{index,repository-url,coverage,api}.ts`, `test/repository-url.test.ts`.
- `apps/api/`: `package.json`; `src/{config,cli,server-main}.ts`; `src/github/{transport,client,schemas,recorded}.ts`; `src/ingest/{paths,blob,select-files,fingerprint,collect,service}.ts`; `src/db/{open,store}.ts`, `src/db/migrations/001_init.sql`; `src/http/server.ts`.
- `apps/api/test/`: nine test files plus `support/{synthetic-github,helpers,replay,block-network}.ts`.
- `fixtures/github-recorded/node-sass-middleware/`: `manifest.json`, `ATTRIBUTION.md`, 12 response files.
- Spec and docs: `.kiro/specs/ingestion-foundation/*`, `.kiro/steering/*`, `docs/*`, `README.md`.

Not changed: `packages/domain/` (identical to commit `835baa7`).

## Known limitations

- Issues, pull requests and CI runs are not collected (milestone 2). Completeness is always `partial`.
- Entry-point selection resolves only `main` and `bin` with a few extensions, and `index.*` fallbacks. It does not follow `exports`.
- Authors are always null. Decision records cannot support a maintainer rationale until a later milestone defines how authorship is established.
- The CI workflow has never run on GitHub, and its action versions are unverified.
- The 30-file and 100 KiB limits are static-analysis bounds. Collections are marked `suitable_for_repair = 0` and the database refuses anything else.
