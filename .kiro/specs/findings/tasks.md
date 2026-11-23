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

## Review fixes (November 23, 2026, after `0108b53`)

An independent review found two probes that produced unsupported findings, plus a mislabeled audit count. Each fix is in the shared gate (`packages/domain/src/evidence-gate.ts`), so the API and later MCP get the same protection.

- **Shadowed `require`.** A `require` line is published only if the whole file, comments and strings included, never uses the name `require` except as `require(...)` or `require.x` (property access). The gate fails closed (`meaning_mismatch`, naming the offending line) when the file:
  - declares `require` (`var`/`let`/`const`, function, generator, class);
  - reassigns it or assigns to a property named `require`;
  - uses it as a parameter or a destructured name, or passes it as a value;
  - imports, renames or creates it (`createRequire`);
  - uses ES module syntax, contains a `with` statement, or is an `.mjs`/`.mts` file.

  ES `import` lines are unaffected, and the real `middleware.js` line 3 is still STATED.
- **Runtime context.**
  - **Documentation:** only Markdown files (`.md`, `.markdown`) are read. The cited line must be ordinary prose, not inside front matter, a fenced or indented code block, an HTML comment, or a `<pre>`/`<code>`/`<script>`/`<style>`/`<textarea>`/`<template>` block.
  - **CI:** only `.github/workflows/*.yml|yaml` files are read. The cited line must be the `node-version:` key directly under the `with:` of a step whose `uses:` is `actions/setup-node@…`, inside `jobs.<id>.steps`. Block scalars (`run: |`, `>-`) are content, not configuration. A workflow with tabs, anchors, aliases, merge keys, multi-line flow collections or multi-line quoted values is rejected as unsupported.
- **Audit counts.** `otherRejectedCount` is replaced by `unlistedRejectionCount` (sent to the gate and rejected) and `skippedCandidateCount` (never sent, because the candidate matched no question). The UI explains both.
- **Tests.** `packages/domain/test/context.test.ts` has 50 tests. The reviewer's probes are reproduced through both `createClaimReport` and `analyzeCollection`. There are 20 shadowing variants, 10 non-prose documentation contexts and 12 non-configuration CI contexts, plus positive examples: the real middleware shape, an ES import, prose after a closed comment and fence, a compact steps list, a quoted action, `with:` before `uses:`, and a trailing comment.
- **Mutation checks.** Disabling the require-identity check fails 22 tests. Disabling the documentation-context check fails 8. Disabling the workflow-structure check fails 12.

| Check (after the fixes) | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| domain | 110/110 | 110/110 |
| contracts | 55/55 | 55/55 |
| api | 125/125 | 125/125 |
| web | 28/28 | 28/28 |
| typecheck | 0 diagnostics | not run |
| smoke (Edge 157) | 17/17 | not run |

Known remaining limit: a whole-line affirmative statement in ordinary Markdown prose that only illustrates something (for example "Requires Node.js 18" in a migration guide) is still read as a declaration. The gate cannot judge intent in prose. The INFERRED text says what the line declares, not what the project requires.
