# Deliverable B: supported diagnosis and recovery information

Status: in progress, November 23, 2026. The owner set the direction. The agent decides routine details. Rules: `.kiro/steering/revenant-rules.md`.

## Requirements

- **FB-1 Findings come only from the gate.** Every published finding is the unmodified result of `createClaimReport(scope, store, request)` over stored records. The analyzer proposes claim kinds and evidence IDs. It never writes claim text, citations, URLs, SHAs or line numbers. A rejected request is never shown as a finding.
- **FB-2 Deterministic evidence IDs.** Evidence items are issued by the server as `ev_` plus 24 hex characters of a hash of (record ID, start line, end line). The same collection always yields the same findings.
- **FB-3 Questions asked**, using only the existing claim kinds:
  - **Imports.** For each runtime dependency named in the stored, valid `package.json`, does a stored source file import it? Published as STATED, origin repository record.
  - **Rationale.** For each dependency with a STATED import, is there an accepted, attributed decision record explaining the choice? The result is STATED or NO EVIDENCE, with the searched records and partial coverage.
  - **Runtime.** Do a documentation line and a CI line declare different Node.js majors? Published as INFERRED, with what the relation does and does not establish.
- **FB-4 Checked but not published.** Some rejections are informative and are listed separately with the gate's error codes, never as findings:
  - an integrity failure;
  - a decision record with no recorded author;
  - matching runtimes;
  - a line that looks like an import of a dependency but that the gate cannot establish as top-level code.

  The number of other candidates checked is reported.
- **FB-5 Recovery steps.** These are ordered, proposed steps derived only from published findings and coverage. Each step has a title, its basis (finding or coverage entry), a rationale, an expected outcome, a verification method and an availability. Reproduction in the isolated runner always comes first. For imported repositories it is marked "not available in this version: static analysis only". No step is described as executed.
- **FB-6 One policy everywhere.** The analysis and the step derivation live in `packages/domain`. The API serializes them, the UI parses them with shared Zod schemas, and later MCP reuses them.
- **FB-7 UI.** The collection page shows:
  - findings with a text status label;
  - the gate's text;
  - each citation as a link to the exact lines in the source view;
  - INFERRED limits ("establishes", "does not establish", "weakened by");
  - NO EVIDENCE search scope;
  - the "checked but not published" list;
  - recovery steps with their basis and availability.

  A failed findings request shows an error with retry, never "no findings".
- **FB-8 Checks.** Domain tests cover:
  - the fixture-shaped repository (all three statuses);
  - unrelated imports and matrix CI expressions, which give no runtime finding;
  - an ADR without an author, which is suppressed;
  - tampered bytes, which are suppressed;
  - determinism;
  - every finding being equal to a fresh gate call.

  An API test runs the recorded real capture. UI tests cover rendering, links and error states. The smoke test is extended.

## Out of scope

New claim kinds (for example `engines` or deprecation status), measured runs (deliverable C), CI, issue and PR history, model-assisted proposals.

## Change to the evidence gate (recorded)

`REQUIRE_LINE` now also accepts a declaration whose first declarator is a require followed by `,`, for example `var sass = require('node-sass'),`. This is common CommonJS. It is the form used by the real recorded capture's `middleware.js` line 3, which the gate previously rejected. Continuation declarators (`    util = require('util'),`) are still rejected. Seven tests were added in `packages/domain/test/require-lines.test.ts`, and the 38 original tests are unchanged.
