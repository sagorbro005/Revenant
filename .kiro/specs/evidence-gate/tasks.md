# Evidence gate: tasks

- [x] 1. Write requirements and design for the evidence gate (EG-1 to EG-8).
- [x] 2. Implement `createClaimReport` with request parsing, evidence validation and the three claim rules in `packages/domain/src/evidence-gate.ts`.
- [x] 3. Add synthetic fixture records for `revival-sass-demo` with independently computed digests in `packages/domain/test/fixtures.ts`.
- [x] 4. Add tests through the public entry point in `packages/domain/test/evidence-gate.test.ts`:
  - STATED import (EG-4)
  - explicit rationale, exact-span rule and non-accepted status (EG-4)
  - bounded inference, incomplete coverage and agreeing runtimes (EG-5)
  - unanswered question with the searched records and partial coverage (EG-6)
  - the import link offered as a rationale (EG-2)
  - irrelevant import, ADR and prose; wrong repository and revision; altered bytes; invalid spans (EG-2)
  - fabricated citations, invented IDs, locators, SHAs, quotes, extra fields, duplicates and malformed shapes (EG-1)
- [x] 5. Run the suite on Node 22.18+ and Node 24 and record the result below.
- [x] 6. Implement the review follow-up and regression tests:
  - fail closed on import lines in comments, templates, strings or nested blocks, or after unclassifiable syntax (EG-4)
  - runtime-drift wording states only what the cited records declare (EG-5)
  - docs runtime reader accepts only a whole affirmative requirement line (EG-5)
  - integrity-failed decision record in a rationale search marks coverage partial (EG-6)
- [x] 7. Run the updated suite on Node 22.18+ and Node 24 and record the result below.

## How to run

From the workspace root:

```
npm test --prefix packages/domain
```

This runs `node --disable-warning=ExperimentalWarning --test test/evidence-gate.test.ts` and needs no install step.

## Files changed

- `.kiro/specs/evidence-gate/requirements.md` (new)
- `.kiro/specs/evidence-gate/design.md` (new)
- `.kiro/specs/evidence-gate/tasks.md` (new)
- `packages/domain/package.json` (new)
- `packages/domain/src/evidence-gate.ts` (new)
- `packages/domain/src/index.ts` (new)
- `packages/domain/test/fixtures.ts` (new)
- `packages/domain/test/evidence-gate.test.ts` (new)

## Test result

On November 22, 2026, Codex ran the first 29 tests successfully on Node 22.23.2 and 24.22.3. A second Kiro CLI session implemented the review changes and added nine regression tests.

| Runtime | Tests | Passed | Failed | Skipped |
|---|---:|---:|---:|---:|
| Node 22.23.2 | 38 | 38 | 0 | 0 |
| Node 24.22.3 | 38 | 38 | 0 | 0 |

Both runs exercised the public domain entry point using synthetic repository records. A separate strict TypeScript check of the source and tests returned zero diagnostics.
