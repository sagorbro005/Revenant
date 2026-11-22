# Deliverable B: tasks and results

Status: **done locally, November 23, 2026.** Not pushed.

## Design (as built)

- `packages/domain/src/analysis.ts`: `analyzeCollection()` and `deriveRecoverySteps()`.
  - The analyzer proposes candidate spans loosely: lines that mention `require(`, `import`, `from`, Node.js or `node-version`, and the body under a `## Rationale` heading.
  - It issues deterministic evidence IDs (`evidenceId()`).
  - It sends every request through `createClaimReport` and publishes only non-rejected results, unchanged.
- **Subjects** are the runtime `dependencies` in the stored `package.json`. A name must match the npm name pattern, with at most 50 names. If the manifest fails its integrity check, the API does not use it.
- **Rationale** is asked only for dependencies with a STATED import.
- **Checked but not published** (FB-4) lists:
  - dependency-matching import candidates that the gate rejects;
  - rationale rejections;
  - matching runtimes;
  - integrity failures.

  Everything else is counted.
- **API:** `GET /api/collections/:id/findings` returns 200 with the analysis, 404 for an unknown collection and 409 for one that is not completed. The schema is in `packages/contracts/src/findings.ts`.
- **UI:** `apps/web/src/pages/Findings.tsx` has its own loading, error-with-retry and empty states.

## Tasks

- [x] 1. Widen the gate's `REQUIRE_LINE` to first declarators ending in `,` (7 new domain tests; the 38 original tests are unchanged).
- [x] 2. Analyzer and recovery steps (15 domain tests).
- [x] 3. Findings endpoint (4 API tests, including the real recorded capture).
- [x] 4. Findings UI (7 UI tests), with the "Not known" list updated so it no longer says findings are missing.
- [x] 5. Smoke test extended with 4 findings checks (17 in total).
- [x] 6. Mutation checks: publishing a rejected import fails 3 tests; bypassing the gate for runtime pairs fails 1 test.

## Results (November 23, 2026)

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| domain | 60/60 | 60/60 |
| contracts | 55/55 | 55/55 |
| api | 125/125 | 125/125 |
| web (Vitest) | 28/28 | 28/28 |
| typecheck | 0 diagnostics | not run (one compiler) |
| smoke (headless Edge 157) | 17/17 | not run |

## What the real recorded capture shows

For `sass/node-sass-middleware` at `f6c19ed`:
- STATED: `middleware.js` line 3 imports `node-sass`.
- NO EVIDENCE: no accepted decision record explains why `node-sass` was chosen. 4 records were searched, and coverage is partial.
- No runtime inference: the CI line is a matrix expression, and the README declares no runtime.
- Steps: reproduce (not available for imported repositories), confirm the reason before replacing the dependency, collect CI history (not available).

## Known limits

- There are only three questions. The analyzer does not read `engines`, lockfiles or deprecation status.
- Imports are recognized only as a top-level line that the gate can classify. Continuation declarators such as `    util = require('util'),` are not recognized.
- No finding says the project is broken. That needs a measured run (deliverable C, fixture only).
