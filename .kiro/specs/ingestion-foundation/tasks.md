# Ingestion foundation: tasks (milestone 1)

Status: **not started. Waiting for owner approval of `requirements.md` and `design.md`.**
Tick a task only after its check ran and passed. Record the command, runtime and counts under "Test results".

- [ ] 1. Workspace foundation (IN-1)
  - Root `package.json` with workspaces, `tsconfig.base.json`, per-package `tsconfig.json`, `.env.example`.
  - Registry check for each dependency, then `npm install`. Record versions in `docs/roadmap.md`. No install scripts approved.
  - Check: `npm test --prefix packages/domain` is 38/38. `npm run typecheck` is 0 diagnostics. Fastify `inject` and better-sqlite3 load under type stripping on Node 22 and 24.
- [ ] 2. `packages/contracts`: repository URL parser and coverage types (IN-2, IN-6)
  - Check: table-driven URL tests.
- [ ] 3. Read-only GitHub client (IN-3)
  - Transport, guard, schemas, retry, rate-limit, size caps, budget, recorded and recording transports.
  - Check: guard, stub-fetch, rate-limit, retry and canary-token tests.
- [ ] 4. Blob and path handling, file selection (IN-4, IN-8)
  - Check: synthetic edge cases and byte-exact digest tests.
- [ ] 5. SQLite schema, migrations, store and triggers (IN-5)
  - Check: idempotency, moved head, immutability, atomic failure, single-flight, interrupted attempts.
- [ ] 6. Import orchestration and coverage (IN-4, IN-5, IN-6)
  - Check: recorded and synthetic end-to-end imports, coverage for all eight sources, completeness never `complete`.
- [ ] 7. Capture a real recorded fixture, with the owner's approval of decision 3 (IN-9)
  - `sass/node-sass-middleware`, unauthenticated or with the owner's token. Add `ATTRIBUTION.md` with capture time and license.
  - Check: recorded import test passes offline.
- [ ] 8. Fastify API and CLI (IN-7)
  - Check: `inject` tests, CLI smoke on the recorded fixture.
- [ ] 9. Gate adapter check (IN-4)
  - `toGateRecords()` and the digest re-verification test.
- [ ] 10. CI workflow file, README, `docs/STATUS.md`, `docs/build-log.md` (IN-1, IN-9)
  - Check: all suites pass on Node 22.23.x and 24.22.x. Optional live import if the owner supplies a token or accepts the 60-per-hour limit.
- [ ] 11. Review checkpoint: summarize results and ask the owner to try it. Commit locally.

## Test results

(none yet)

## Files changed

(none yet)
