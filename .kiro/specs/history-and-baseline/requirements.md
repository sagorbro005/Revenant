# Milestone 2: bounded history archaeology, last known good, second drift rule, history timeline

Status: **draft for owner review, November 29, 2026. No implementation has started.**

Sources:
- the owner's request of November 29;
- blueprint sections 2 (R1 to R5, R8), 5 (claim model and validation pipeline), 6 (bounded read, baseline, drift), 8 (MCP tools) and 9 (report screen);
- `docs/roadmap.md` M2.

Every rule in `.kiro/steering/revenant-rules.md` applies. In particular:
- new fact types go into the shared domain gate first, with tests for missing, conflicting and unrelated evidence (rule 4);
- repository text, including issue and PR text, is untrusted (rule 5);
- bounded or partial results are labelled as such (rule 6).

## Scope

In scope:
- read-only collection of GitHub Actions workflow runs (plus job details for candidate runs), issues and pull requests, within fixed bounds;
- first-parent ancestry and last-known-good selection in `packages/domain`;
- the second drift rule;
- API, MCP and web wiring;
- an accessible history timeline;
- tests.

Out of scope:
- issue and PR bodies, comments and review threads;
- issue timeline and events APIs;
- checks/statuses APIs other than Actions;
- run logs and artifacts;
- running any historical revision;
- any model involvement;
- authors and logins (they stay `null`, as in milestone 1).

## Requirements

### HB-1 Bounded read-only collection

1. **Order.** After the existing sources, the importer fetches, in this order:
   1. one page of workflow runs for the default branch (`GET /repos/{o}/{r}/actions/runs?branch=<default>&per_page=50`);
   2. job details for at most `ciJobRuns` candidate runs (`GET /actions/runs/{id}/jobs?per_page=50`, default 8);
   3. one page of pull requests (`GET /pulls?state=all&sort=updated&direction=desc&per_page=50`);
   4. one page of issues (`GET /issues?state=all&sort=updated&direction=desc&per_page=50`).

   Each is GET-only, uses URLs built from GitHub-returned identities (as in milestone 1), and is Zod-validated.
2. **Request cost.** The new sources add at most `3 + ciJobRuns` requests: 11 by default. A fresh small import must stay within 30 requests, so that two imports fit in one unauthenticated hour (60 requests). The total request budget stays at 45. If the budget or the rate limit stops a source, that source and all later sources are recorded as `partial` or `not_collected` with the reason. The existing sources are never sacrificed for the new ones.
3. **Size bounds.** Each response is at most 1 MiB, as today. Stored text fields have fixed caps: titles 512 characters, workflow names and paths 256, job names 256. Anything longer is truncated, with a digest of the full value kept, like commit messages.
4. **Issues and PRs together.** The issues endpoint also returns pull requests. Items with a `pull_request` field are not stored as issues; they are counted in the issues coverage note.
5. **Coverage.** Each source gets its own coverage entry:
   - `complete`: the page held everything;
   - `truncated`: more pages exist;
   - `partial`: some requests failed or the budget ran out;
   - `failed`;
   - `not_collected`.

   A new `ci_jobs` coverage source reports how many runs were requested and how many had their jobs fetched. Notes state the time window actually returned (oldest and newest timestamps).
6. **Replay.** Replaying a recorded capture made before this milestone has no responses for the new endpoints. Those sources are then `not_collected` ("not in this capture"), never `failed` and never invented.

### HB-2 Links only where established

1. **PR links.** A pull request is linked to a commit only through GitHub metadata of a merged PR: `merged_at` is set and `merge_commit_sha` names a commit in the collected window. An unmerged PR's `merge_commit_sha` (GitHub's test merge) is never used. `head.sha` is stored as "PR head", and is linked only if it is in the window.
2. **Issue links.** No issue-to-commit link is made in this milestone: that needs the events API, which is out of scope. Issue links stay empty, and the UI says links were not collected.
3. **Mentions are not links.** A commit message that contains `#N` is shown as a mention in that commit's own text, not as a link. Messages are untrusted author text (blueprint section 5).

### HB-3 First-parent ancestry (domain)

1. `firstParentChain(commits, head)` in `packages/domain` returns the chain from the pinned head along `parents[0]`. It stops at:
   - a root commit (`root`);
   - a first parent outside the collected window (`window_boundary`);
   - a cycle or a duplicate SHA (`invalid_graph`, fail closed).
2. The result depends only on SHAs and parent edges. It never depends on timestamps or on input order.

### HB-4 Last known good (domain gate)

1. **Run records.** Each collected run, together with its fetched jobs, becomes one trusted source record of the new kind `ci_run`. It is a canonical, line-oriented projection written by the importer, with a digest: one field per line, and jobs in GitHub's order.
2. **Qualifying run.** A run qualifies its `head_sha` only if all of these hold:
   - `status=completed` and `conclusion=success`;
   - `event` is `push` on the default branch;
   - the workflow file path is under `.github/workflows/`;
   - job details were fetched, and the fetched job count equals GitHub's `total_count`;
   - at least one job exists, and every job has `status=completed`, `conclusion=success`;
   - no other collected run of the same workflow path for the same SHA has a non-success conclusion (a contradictory run).

   Any `skipped`, `cancelled`, `neutral`, `timed_out`, `action_required`, `stale` or missing job disqualifies the run. A run with `run_attempt > 1` qualifies only on its own latest attempt; the receipt says that earlier attempts were not fetched.
3. **The claim.** A new claim kind `last_known_good` (STATED, origin `repository_record`) is published only by the gate, citing the run record's lines. The gate re-derives everything from the cited bytes and the trusted history:
   - the record's `head_sha` is on the first-parent chain from the scope snapshot;
   - every qualification rule holds;
   - no commit nearer to the head on the chain has a qualifying collected run (the nearest rule).

   The text says "within the scanned history": the chain position, run ID, attempt, workflow path, job names and conclusions, run time and GitHub URL. A release tag alone never qualifies.
4. **Unknown.** When no run qualifies, the result is `NO EVIDENCE` for `last_known_good`. It names:
   - the scanned chain range (head SHA, last scanned SHA, chain length and stop reason);
   - how many runs were collected, matched to chain commits, and examined for jobs;
   - each rejected candidate with its reason code;
   - the coverage gaps (truncated runs, partial jobs, rate limit, not collected).
5. **No partial shortcut.** If coverage is partial, a nearer commit may have an uncollected passing run, so the nearest claim is only "within the scanned history". If runs were not collected at all, the result is always `NO EVIDENCE`.

### HB-5 Second drift rule (domain gate)

1. **Relation.** A new INFERRED relation, `documented_adapter_differs`, holds only when all of these are true at the same pinned snapshot:
   - one Markdown prose line (the same documentation-context rules as the runtime rule) affirmatively names exactly one member `A` of a known adapter family. The verb must be one of `uses`, `requires`, `is built with`, `compiles with`, `depends on`, and the member must be named by its package name;
   - an established top-level import (the existing `module_import` gate checks) in a stored entrypoint or source file imports a different member `B` of the same family;
   - `package.json` declares `B` in `dependencies`;
   - neither `A` is imported anywhere in the stored files, nor is `A` declared.
2. **Families.** The initial families are fixed in code:
   - Sass compilers: `node-sass`, `sass`, `sass-embedded`;
   - SQL and SQLite drivers: `pg`, `mysql`, `mysql2`, `sqlite3`, `better-sqlite3`.

   Adding a family is a domain change with tests.
3. **No claim when ambiguous.** The relation is not published, and the candidate appears under "Checked but not published" with a reason code, when:
   - both members are imported or declared;
   - an import is conditional or inside a `try` block, or its context is not established;
   - more than one documentation line names different members;
   - the manifest is missing or fails integrity.

   There is never an inference from a lockfile, transitive dependencies, comments or tests alone.
4. **Wording.** The INFERRED text states only that the documentation names `A` while the code imports `B`. It does not say which one runs, and it lists what would weaken the inference: coverage, other entrypoints and uncollected files.

### HB-6 API and MCP

1. **Findings.** `GET /api/collections/:id/findings` includes the gate's `last_known_good` result and any `documented_adapter_differs` findings, using the existing finding schema extended in `@revenant/contracts`.
2. **History.** A new `GET /api/collections/:id/history` returns the timeline data:
   - the first-parent chain and the other window commits with parent edges;
   - tags and releases;
   - per-commit CI runs (conclusion and URL);
   - PR links, per HB-2;
   - coverage.

   It is read-only and Zod-validated.
3. **MCP.** `get_last_known_good_state` and `check_project_drift` in `apps/mcp` return the gate's results from the findings response verbatim, plus scope and coverage. They no longer return fixed `unknown` and `unavailable` values. The MCP server still holds no claim logic.

### HB-7 History view (web)

1. **What leads the page.** The collection page opens its findings with:
   - Last known good: the verified SHA with links to the run and its jobs, or the bounded NO EVIDENCE with its scanned range and gaps;
   - then the drift findings (runtime and adapter).
2. **Timeline.** A "Project history" timeline is an ordered list along the first-parent chain, newest first. Each commit shows:
   - its short SHA (a link to GitHub at that commit);
   - its date, labelled as context and not as order;
   - its parents as in-page links when in the window, otherwise "outside the collected window";
   - tags and releases as milestones, not as evidence of a working build;
   - its CI run results as text (`success`, `failure` and so on) with links;
   - linked PRs.

   Commits off the first-parent chain that are in the window are listed in a separate "other collected commits" group.
3. **Accessibility.** A skip link jumps past the timeline. Status is never shown by colour alone. Contrast meets WCAG AA. There are no keyboard traps. There is no horizontal page scroll at 360 px.

### HB-8 Tests and fixtures

1. **Offline.** All automated tests stay offline. `SyntheticGitHub` serves the new endpoints with configurable runs, jobs, issues, PRs, failures and pagination.
2. **Recorded capture.** One new bounded live capture of `sass/node-sass-middleware` with the new endpoints, under the D11 projection (no bodies, logins, emails or avatars), with attribution. This happens **only if the owner approves it** (decision 3 in `design.md`). Without it, the recorded tests cover only the "not in this capture" path.
3. **Required cases:**
   - domain: missing, conflicting (contradictory reruns), unrelated (another workflow, another branch, another SHA, a PR run), skipped or cancelled jobs, missing job details, a tampered run record, skewed timestamps, a window boundary, a cycle, and drift ambiguity (both imported, a conditional import, two documented members, a missing manifest);
   - property tests: the chain is independent of input order and dates; `last_known_good` is never published unless every HB-4 rule holds;
   - contracts: the new schemas;
   - API: budget priority, partial and rate-limited coverage, replay of the old capture, link rules, the history endpoint;
   - MCP: both tools return the gate output verbatim;
   - web: lead section, timeline rendering, unknown state, keyboard and 360 px smoke checks.
4. **No regressions.** The 459 existing tests keep passing, and strict `npm run typecheck` stays at 0.
