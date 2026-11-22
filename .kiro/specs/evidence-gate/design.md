# Evidence gate: design

## Public API (`packages/domain/src/index.ts`)

```ts
createClaimReport(scope: ReportScope, store: TrustedEvidenceStore, request: unknown): ClaimResult
computeContentDigest(content: string): string   // SHA-256 hex of UTF-8 content, for ingestion
CLAIM_KINDS
```

`ClaimResult` is one of `STATED`, `INFERRED`, `NO EVIDENCE` or `REJECTED`. A rejected result has a list of `{ code, evidenceId?, detail }` errors and no text or citations.

## Flow

1. Assert the trusted inputs. A bad scope SHA or duplicate store IDs throw a `TypeError`, because they are server bugs and not user errors.
2. Parse the request. It must be a plain object with only own data properties `kind` and `evidenceIds`.
3. Resolve every ID against the store. Any unresolved ID rejects the whole request.
4. Apply the claim rule for `kind`. Each rule checks the evidence count, then runs `checkEvidence` with the expectations it accepts.
5. `checkEvidence` re-derives meaning from the record bytes with deterministic line readers. Stored observations are not trusted.
   - import reader: one line, `import … from 'm'`, `import 'm'`, or `const x = require('m')`. A commented-out import does not match. The line must also be inside executable top-level code, established by `topLevelCodeLines`. That scanner tracks block comments, line comments, strings, template literals and bracket depth, and fails closed (rejects every later line) on regex/division `/`, `${`, line-continued or unterminated strings and unbalanced closers.
   - decision reader: one `Subject:` and one `Status:` line before `## Rationale`. The span runs from the first to the last non-empty line before the next heading.
   - documented runtime: the whole line is one affirmative `Requires|Supports Node[.js] N`, optionally with a list marker and trailing period.
   - CI runtime: `node-version: N` on the line.
6. Build text and citations from the validated record and trusted scope only, then deep-freeze the result.

## Decisions

- **Meaning is re-derived, not stored.** The gate checks the cited line against the claim, so a real but unrelated ID (the `postcss` import, the postcss ADR, README prose) fails `meaning_mismatch` or `wrong_source_kind`.
- **The rationale question has one eligible source kind.** Only `decision_record` can support `selection_rationale`. Source files, docs and CI config are recorded in the search as `not_eligible`. Issue and PR text are out of scope for this milestone.
- **The empty-evidence search can only produce NO EVIDENCE or a rejection.** This keeps the request as the only selector of published evidence. A record the server finds is reported back by ID and is never published implicitly.
- **Invalid evidence suppresses the claim.** It does not become NO EVIDENCE, because NO EVIDENCE means a search ran and found nothing.
- **Digest check before meaning check.** Altered bytes fail before their content is read.

## Out of scope for this milestone

Persistence, HTTP routes, MCP, GitHub ingestion, related-passage search over issues and PRs, conflicting-source display, and property-based tests.
