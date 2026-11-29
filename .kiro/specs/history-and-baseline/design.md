# Milestone 2 design

Status: **draft for owner review, November 29, 2026.** The GitHub field names below are taken from the REST API (version 2022-11-28) as the collector already uses it. Each response schema is checked against the live API during the approved capture (task 2), or against GitHub's REST reference before that.

## 1. Collection

### Endpoints and bounds

| Source | Request | Bound | Fields kept |
|---|---|---|---|
| `ci_runs` | `GET /repos/{o}/{r}/actions/runs?branch={default}&event=push&exclude_pull_requests=true&per_page=50` | 1 request, at most 50 runs | `id`, `run_attempt`, `name` (capped), `path` (capped), `head_sha`, `head_branch`, `event`, `status`, `conclusion`, `html_url`, `created_at`, `run_started_at`, `updated_at`, `total_count` |
| `ci_jobs` | `GET /repos/{o}/{r}/actions/runs/{id}/jobs?filter=latest&per_page=50` | at most `ciJobRuns` requests (default 8, max 20) | `total_count`; per job: `id`, `name` (capped), `status`, `conclusion`, `started_at`, `completed_at`, `html_url` |
| `pull_requests` | `GET /repos/{o}/{r}/pulls?state=all&sort=updated&direction=desc&per_page=50` | 1 request, at most 50 | `number`, `state`, `draft`, `title` (capped, with a digest), `html_url`, `created_at`, `updated_at`, `closed_at`, `merged_at`, `merge_commit_sha`, `head.sha`, `base.ref` |
| `issues` | `GET /repos/{o}/{r}/issues?state=all&sort=updated&direction=desc&per_page=50` | 1 request, at most 50 items, PRs excluded | `number`, `state`, `title` (capped, with a digest), `html_url`, `created_at`, `updated_at`, `closed_at` |

Bodies, comments, labels, assignees, `user`, `actor` and `triggering_actor` are not stored. The `filter=latest` setting returns the jobs of the latest attempt only, which is what HB-4 qualifies.

### Which runs get job details

Job details are fetched for runs whose `head_sha` is on the first-parent chain (computed right after commits are collected), in chain order from the head. Only runs with `status=completed` and `conclusion=success` are fetched, at most `ciJobRuns` of them.
- Runs that already fail at the run level need no job details to be rejected.
- If the cap is reached before a qualifying run is found, `ci_jobs` coverage is `truncated`, and LKG is "unknown within the examined candidates" with that gap named.

### Request budget

The order is: existing sources (repository, branch, commits, tags, releases, tree, blobs), then `ci_runs`, `ci_jobs`, `pull_requests`, `issues`.
- The `RequestBudget` (45) is shared.
- On `request_budget_exhausted` or `rate_limited`, the current source is `partial` and later sources are `not_collected`, with the code.
- Expected fresh import: about 12 (today's measurement) + 1 + up to 8 + 1 + 1 ≈ 23 requests.

`Limits` gains `ciRuns` (50, max 100), `ciJobRuns` (8, max 20), `pullRequests` (50, max 100) and `issues` (50, max 100).

### Storage (migration `003_history.sql`)

All new tables are per collection. They are observations, like tags and releases (D9), so a re-import adds a new collection with its own rows and never mutates an earlier one.

```
collection_ci_runs      (collection_id, provider_id, run_attempt, workflow_path, workflow_name, head_sha, head_branch,
                          event, status, conclusion, html_url, created_at, run_started_at, updated_at, record_id NULL,
                          jobs_state CHECK IN ('fetched','not_fetched','truncated','failed'), PRIMARY KEY (collection_id, provider_id))
collection_ci_jobs      (collection_id, run_provider_id, position, provider_id, name, status, conclusion, started_at,
                          completed_at, html_url, PRIMARY KEY (collection_id, run_provider_id, position))
collection_pull_requests(collection_id, number, state, draft, title, title_digest, html_url, created_at, updated_at,
                          closed_at, merged_at, merge_commit_sha NULL, head_sha NULL, base_ref, PRIMARY KEY (collection_id, number))
collection_issues       (collection_id, number, state, title, title_digest, html_url, created_at, updated_at, closed_at,
                          PRIMARY KEY (collection_id, number))
```

PR-to-commit links are not stored as a column. They are derived by a view (`collection_pr_links`), the same way `parent_in_window` is today: `merge_commit_sha` when `merged_at IS NOT NULL` and the SHA is in `collection_commits`. This keeps HB-2 in one place. The observation fingerprint gains runs, jobs, PRs and issues (sorted by provider ID). The content fingerprint does not change.

### `ci_run` source records

One record per run whose jobs were fetched, stored in `source_records` with `kind = 'ci_run'`, `path = 'actions/runs/<id>/attempts/<attempt>'` and author `null`. The content is a canonical text projection written by the importer: fixed field order, one field per line, values escaped (`\n` → `\\n`). For example:

```
# revenant-ci-run: 1
run_id: 7151234567
run_attempt: 1
workflow_path: .github/workflows/ci.yml
workflow_name: CI
head_sha: 6140544f3001...(40 hex)
head_branch: master
event: push
status: completed
conclusion: success
created_at: 2023-09-24T08:20:11Z
html_url: https://github.com/<owner>/<name>/actions/runs/7151234567
jobs_total: 2
job: 1 | build (20.x) | completed | success | https://github.com/.../job/1
job: 2 | build (22.x) | completed | success | https://github.com/.../job/2
```

The gate parses only this format. A record without the `# revenant-ci-run: 1` header is rejected (as with `run_log`).

**Alternative considered:** store raw JSON and let the gate parse JSON. That was rejected, because line spans over a canonical projection keep citations line-addressable, like every other record type.

## 2. Domain

### Trusted history input

`TrustedEvidenceStore` gains an optional `history: { commits: ReadonlyArray<{ sha, parents }> , defaultBranch: string, runsCoverage: Coverage }`.
- It is trusted server data, the same as records.
- `assertTrustedInputs` checks: full SHAs, unique commits, and the scope snapshot as the first commit.

### `firstParentChain`

`firstParentChain(commits, head): { chain: string[], stop: 'root' | 'window_boundary' | 'invalid_graph' }`. It builds a `Map` by SHA, then walks `parents[0]` and keeps a visited set. Order and dates are never read.

### `last_known_good` (STATED) and its NO EVIDENCE form

- **Request:** `{ kind: 'last_known_good', evidenceIds: [ev] }`, where `ev` spans the whole `ci_run` record, or `evidenceIds: []` for the NO EVIDENCE form.
- **Gate checks** (each with its own error code):
  - `ci_run` record kind;
  - header;
  - repository and snapshot scope. A `ci_run` record is collection-scoped: its `snapshotSha` is the collection's pinned SHA, because it is an observation made at that pin;
  - digest;
  - the span covers the whole record;
  - every HB-4.2 rule, from the bytes;
  - `head_sha` on the chain, with its position;
  - the nearest rule: no other `ci_run` record in the store for a nearer chain commit qualifies;
  - contradictions: a non-success record for the same SHA and path.
- **Empty request:** the gate scans every `ci_run` record and the history. It returns NO EVIDENCE with `searched` extended by a bounded `history` block:
  - head, last scanned, length, stop reason;
  - runs collected, runs matched, runs examined;
  - rejected candidates `{ runId, sha, reason }` (reasons: `run_not_success`, `not_push_on_default_branch`, `workflow_path`, `jobs_not_fetched`, `jobs_incomplete`, `job_not_success`, `contradictory_run`, `off_chain`);
  - coverage.

  If a qualifying run exists, the empty request is **rejected** with `incomplete_coverage`, as the rationale rule does when a matching record exists but was not cited. So NO EVIDENCE can never hide available evidence.
- **Analyzer:** `analysis.ts` proposes the nearest candidate, or the empty request. It never decides itself.

### `documented_adapter_differs` (INFERRED)

- **Request:** `{ kind: 'adapter_mismatch', evidenceIds: [docLine, importLine] }`. The manifest is trusted analyzer input, as today. It chooses only which questions to ask, and the gate re-reads the dependency from the manifest the analyzer passes in scope.

  **Decision 5** below asks whether the manifest should become a cited record instead.
- **Gate checks:**
  - the documentation line passes `documentationProseLines` and the affirmative-verb pattern, and names exactly one family member;
  - the import line passes the existing `module_import` checks (require identity, top-level context, not in a comment or string) and imports a different member of the same family;
  - both records are in the same snapshot;
  - the gate reads all `source_file` records in the store and rejects with `relation_not_satisfied` if the documented member is imported anywhere, or if any import of a family member is inside `try` or a conditional (the existing context classifier);
  - two documentation lines naming different members give `meaning_mismatch` ("documentation is ambiguous").
- **The analyzer** pairs candidates. Rejected pairs land in `suppressed`, with reason text, like today's runtime candidates.

### Shared types

Both claims use the existing `ClaimResult` union; `ClaimKind` gains `last_known_good` and `adapter_mismatch`. `analyzeCollection` returns `lastKnownGood: ClaimResult` (never absent) and folds the adapter findings into `findings`. Recovery steps change: the "history" step becomes `proposed` with its basis when a last known good exists, and stays `not_available` otherwise.

## 3. API, MCP and web

- **Findings.** `collectionFindings` loads the `ci_run` records and history, and passes them to `analyzeCollection`. The response adds `lastKnownGood`. The `FindingsResponseSchema` adds it, and the `ClaimKind` and `SourceKind` enums are extended.
- **History.** `GET /api/collections/:id/history` returns `{ chain: [{ sha, position, parents: [{ sha, inWindow }], date, messageFirstLine, tags, releases, runs: [{ id, attempt, workflowPath, conclusion, url }], pullRequests: [{ number, title, url, via: 'merge_commit' }] }], otherCommits: [...], coverage }`.
  - Commit messages are untrusted, so only the first line is shown, capped at 200 characters.
  - No claim logic lives here: it is a view of stored observations, and labelled as such.
- **MCP.**
  - `get_last_known_good_state` returns `findings.lastKnownGood`, the stop reason and coverage.
  - `check_project_drift` returns the findings with kind `runtime_mismatch` or `adapter_mismatch`, plus their suppressed candidates.
  - Both are verbatim, and both are tested against the API output.
- **Web.**
  - The collection page orders sections: Last known good, then Drift, then the other findings, then Project history.
  - The timeline is an `<ol>` of `<li id="commit-<sha>">` items. Parent links are in-page anchors with descriptive accessible names ("parent 1, abc1234").
  - A "Skip project history" link comes before the list.
  - CI results appear as text badges.
  - On narrow screens the layout is a single column, and long SHAs and URLs wrap.
  - Checked with `scripts/accept-web.mjs` (keyboard, contrast, 360 px), extended to the new sections.

## 4. Owner decisions needed before implementation

| # | Decision | Recommendation |
|---|---|---|
| 1 | Which jobs are "relevant" (HB-4.2) | **All** jobs of a successful push run on the default branch must succeed, and any skipped or cancelled job disqualifies the run. The alternative, matching job names such as "build" and "test", is heuristic and can qualify a run whose tests never ran. |
| 2 | Issue and PR links (HB-2) | Only merged PRs via `merge_commit_sha`. No issue links in this milestone. `#N` in commit messages is shown as a mention, not a link. |
| 3 | A new live capture of `sass/node-sass-middleware` (HB-8.2) | Approve one bounded capture: about 15 read-only GET requests, unauthenticated, metadata only. Without it, the recorded path is only tested for "not in this capture", and the demo report shows LKG unknown because runs were not collected. **Not predicted:** whether that archived repository still has listable Actions runs. |
| 4 | Request budget | Keep 45, with the priority order above. |
| 5 | Manifest as evidence for the adapter rule | Keep it as trusted analyzer input for this milestone (as `runtime_mismatch` and `module_import` already do), and cite only the documentation and import lines. Citing `package.json` lines would need a new `manifest` source kind in the gate; that is possible, at about half a day more. |
| 6 | Adapter families (HB-5.2) | Sass compilers and SQL drivers only. |
| 7 | Timeline length | The full collected window (at most 100 commits), with the skip link. No pagination in the UI. |

## 5. Risks

- **Retention.** GitHub may not list runs for old or archived repositories. That gives an honest unknown, not a failure.
- **Tab stops.** Up to 100 commits with parent links means many Tab stops. The skip link and in-page anchors keep that navigable. It will be measured with `accept-web.mjs`.
- **Fingerprint change.** Adding runs, issues and PRs changes the observation fingerprint of new imports. Older collections keep their stored fingerprints, and the outcome fingerprint inputs are versioned by bumping `COLLECTOR_VERSION` to `ingest/2`.
