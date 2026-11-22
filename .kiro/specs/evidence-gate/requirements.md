# Evidence gate: requirements

Source: `REVENANT-Kiroween-2026-Plan.md`, R4 and section 5 (Evidence integrity).

## Context

A maintainer asks two questions about the same revision of `revival-sass-demo`:

1. Does a file import the compiler (`node-sass`)?
2. Why was that compiler chosen?

Repository records can answer the first. Only an accepted decision record that states the reason can answer the second. A valid link to the import must never become an answer about intent.

## Requirements

### EG-1 Trusted and untrusted inputs are separate
- The report API takes a trusted scope (repository ID, `owner/name`, full 40-character snapshot SHA, subject module, coverage) and a trusted store of source records and server-issued evidence items.
- The claim request is untrusted. It is exactly `{ kind, evidenceIds }`.
- `kind` is one of `module_import`, `selection_rationale`, `runtime_mismatch`.
- `evidenceIds` holds at most 8 IDs matching `ev_[a-z0-9_]{1,64}`.
- Any other field (citations, prose, SHA, quote, path, line, status, `__proto__`) is rejected with `unknown_field`. Locators, SHAs and quoted text in place of IDs are rejected with `invalid_evidence_id`.
- Duplicate IDs are rejected with `duplicate_evidence_id`. IDs not issued by the server are rejected with `unresolved_evidence_id`.

### EG-2 Each cited evidence item is validated against the claim
Checks run in this order, and the first failure rejects the item:
- the record exists (`unresolved_record`)
- the record belongs to the requested repository (`wrong_repository`)
- it is from the requested snapshot (`wrong_snapshot`)
- the SHA-256 of its bytes equals the digest recorded at ingestion (`digest_mismatch`)
- the record kind is the one the claim needs (`wrong_source_kind`)
- the span is 1-indexed integer lines inside the record (`invalid_span`)
- the span means what the claim needs (`meaning_mismatch`, `span_mismatch`)

### EG-3 Displayed text and citations come only from validated records
Claim text is templated by the domain module. Citations carry the evidence ID, record ID, repository, full SHA, source kind, path, span, digest, verbatim excerpt and a GitHub blob URL generated from trusted metadata. The result is deeply frozen.

### EG-4 STATED
- `module_import`: exactly one single-line span in a `source_file` record whose line is a static `import` or `require` of the subject module, and which the gate can establish is executable top-level code. Origin is `repository_record`.
  - The gate runs a narrow scanner over the record from line 1. A line counts only if it starts and ends outside block comments, template literals, strings and bracket nesting.
  - The scanner fails closed. It gives up, and every later line is rejected with `meaning_mismatch`, on anything it cannot classify: a `/` that is not a comment (regex or division), `${` in a template, an unterminated or line-continued string, or an unbalanced closing bracket. Narrow support is intended.
- `selection_rationale`: exactly one span in a `decision_record` with one `Subject:` equal to the subject, `Status: Accepted`, a recorded author, and a span equal to the non-empty body of its `## Rationale` section. Origin is `maintainer_statement`, and the text quotes the excerpt verbatim with the author.

### EG-5 INFERRED
- `runtime_mismatch` uses the relation `documented_runtime_differs`. It needs one `documentation` line that is entirely one affirmative requirement ("Requires/Supports Node N", with an optional list marker and trailing period) and one `ci_config` line `node-version: M`, both at the requested snapshot, with N ≠ M. Negations, ranges ("20+", "or newer"), alternatives and other surrounding prose are `meaning_mismatch`.
- The output states what each cited record declares, that the declarations differ, and what that does not establish: that any build failed or that the difference causes a failure. It lists observations that would weaken it. The text assumes no prior build failure.
- Missing a side is `incomplete_coverage`. Equal runtimes are `relation_not_satisfied`.

### EG-6 NO EVIDENCE
- `selection_rationale` with no evidence IDs searches every in-scope record.
- If no accepted decision record for the subject exists, the result lists each record searched (ID, kind, path, result), the eligible source kinds, the revision and the coverage, including whether it was partial.
- If any decision record failed its digest check during the search, its result is `integrity_failed`, coverage is marked partial, and the coverage description names the unreadable records.
- If a matching record exists but was not cited, the request is rejected with `incomplete_coverage` naming the evidence ID. The search never upgrades itself to STATED.

### EG-7 Count rules
Claims that need a fixed number of evidence items reject fewer with `incomplete_coverage` and more with `excess_evidence`.

### EG-8 Runtime and dependencies
TypeScript run by Node's built-in type stripping and `node:test`, on Node 22.18+ and Node 24. The module needs no network, GitHub credentials, LLM or npm dependencies.
