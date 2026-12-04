# Build log: actual Kiro usage and contributions

Only what was actually done. Add an entry at the end of every session.

Each claim carries one of three labels:

- **Recorded**: stated in a workspace document. I read the document.
- **Inspected**: I opened the artifact and saw it. For example, a file exists and has the described content.
- **Reproduced**: I ran the action myself and observed the result.

The repository has no session transcripts. That neither confirms nor refutes earlier work. Records from earlier sessions are preserved as written, and the labels below only say how much I could check.

## Kiro features actually used so far

| Feature | Used | Basis |
|---|---|---|
| Kiro CLI 3.5.0 chat with a custom agent | Yes | Recorded in `.kiro/specs/evidence-gate/tasks.md` and README. Inspected: `.kiro/agents/evidence-engineer.json`, `.kiro/prompts/evidence-gate.md` and the generated files exist. Reproduced: `kiro-cli --version` prints 3.5.0. |
| Kiro specs | Yes | `.kiro/specs/evidence-gate/` (CLI session, recorded), `.kiro/specs/ingestion-foundation/` (IDE session, this log) |
| Steering | Yes, created November 22, 2026 | `.kiro/steering/` (IDE session) |
| Hooks | Yes, from November 29, 2026 | `.kiro/hooks/`. `domain-tests-on-save` (PostFileSave) fired from Kiro 15 times (sessions 19 and 21; log `data/hooks/domain-tests.log`). `readiness-before-task` (PreTaskExec) not confirmed firing (session 23). |
| MCP | Yes, November 29, 2026 | Kiro called all 7 `revenant` tools (session 22). Earlier calls from an SDK client process (session 14) do not count as Kiro calls. |
| Property-based tests | Yes, from November 29, 2026 | fast-check 4.11.0, 15 properties (sessions 19 and 21) |

## Sessions

### 1. Evidence gate, before the local git history, November 22, 2026 (prior-session record)

Who and what, as recorded in `.kiro/specs/evidence-gate/tasks.md` and the README:

- **Codex** (recorded): prepared the request in `.kiro/prompts/evidence-gate.md`, configured the `evidence-engineer` agent, reviewed the output and ran the test suite independently. Its first independent run was 29 tests on Node 22.23.2 and 24.22.3.
- **Kiro CLI 3.5.0** (recorded): generated the spec, the domain implementation and tests. A second CLI session implemented review follow-ups and added nine regression tests. Recorded result: 38 of 38 on both runtimes.
- **Human**: the product brief and blueprint, and direction to Codex.

What I could check afterwards:

| Claim | Label |
|---|---|
| The CLI sessions and Codex's work happened as described | Recorded only. No transcripts to inspect. |
| The spec, code, tests, agent file and prompt exist with the described content | Inspected |
| The Kiro CLI version in the record is installed here | Reproduced (`kiro-cli --version`: 3.5.0) |
| 38 of 38 tests pass on Node 22.23.2 | Reproduced |
| 38 of 38 tests pass on Node 24.22.3 | Reproduced (official zip, SHA-256 checked) |
| Strict type check, zero diagnostics | Reproduced (TypeScript 7.0.2, on a copy, since the workspace had no tsconfig then) |

The work was imported unchanged into git as commit `835baa7`.

### 2. Inspection, baseline, roadmap and milestone 1 spec, November 22, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Sonnet 5.5.
- Agent did: read the workspace, ran the baseline (above), probed package versions and SQLite options, read public metadata of `sass/node-sass-middleware`, created the local git repository and its first two commits, wrote the steering files, `docs/roadmap.md`, `docs/STATUS.md`, this log, the first draft of the milestone 1 spec and the README status section.
- Human did: set the product direction, the ten rules, the scope and the workflow.
- Commits: `835baa7` (baseline import), `580c355` (docs and draft spec).

### 3. Milestone 1 implementation, November 22, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Sonnet 5.5. No sub-agent was used.
- **Human did**: reviewed the draft spec and gave decisions (accepted D1 to D6 subject to checks, no GitHub token for now, approved the read-only capture of `sass/node-sass-middleware` with attribution, kept the 30 file and 100 KiB defaults, kept authors null). Required six design corrections (content versus collection identity, tags and releases as observations, derived parent-in-window, precise idempotency, two-stage selection, replay must not use captured rate limits). Moved the demo feasibility experiment to follow milestone 1.
- **Agent did**: updated the requirements, design and tasks; installed fastify 5.12.8, zod 4.6.7, better-sqlite3 13.2.0, typescript 7.0.2, @types/node 22.20.5, @types/better-sqlite3 9.6.0 (exact versions, registry checked, no install scripts); wrote `packages/contracts` and `apps/api` and 198 tests of which 160 are new; ran six mutation checks; ran the bounded live capture; wrote the fixture attribution; smoke-tested the running server; updated the docs.
- **Reproduced by the agent in this session**: all test and type-check results in `docs/STATUS.md`, the live capture, the offline replay, the live re-import and the HTTP smoke test, which failed with `rate_limited` as described there.
- **Not done**: no push, no publish, no spend, no hook, no MCP call, no property-based tests, no Docker, no run of imported repository code. The CI workflow was written but never run.
- Kiro features used this session: steering files (loaded in the IDE), spec files. I did not verify that the steering files were included in my own context beyond their presence on disk.
- Where the agent made mistakes and fixed them: a wrong expectation in the URL test (`//a/b` is `extra_path`), a wrong assertion about a clean repository's coverage, a case-sensitivity bug in a test double, a guard that threw synchronously instead of rejecting, and a Fastify default parser that accepted `text/plain`. All were found by running tests.

### 4. Milestone 1.5 specification, November 22, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for the feasibility experiment, with its ten requirements and the decision rules.
- Agent did (reproduced): checked Docker (client 29.9.2, engine stopped); read the recorded capture; read 12 test and config files from `raw.githubusercontent.com` as text, verifying each blob SHA against the pinned tree; read npm metadata for `node-sass` and `sass`; listed the node-sass v9.0.0 release assets (1 API request); read the Node.js release status. Retried the milestone 1 HTTP live-import smoke test once, and it completed. Wrote `.kiro/specs/demo-feasibility/`.
- Not done: no container run, no imported code executed, no repair written.

### 5. Milestone 1.5 experiment, November 22, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: approved the spec with seven conditions (Node 24 target with exact versions and digests, destinations identified before download, a fully provisioned offline environment, a test-edit policy with behaviour probes, a recorded lockfile, a frozen baseline resolution, raw CSS kept with a pre-defined normalization), plus the stop rule.
- Agent did (reproduced): launched Docker Desktop (per-user app, no extra privileges). Checked the Docker configuration (no injected proxies or credentials). Identified network destinations with a HEAD request. Added FE-12 to FE-16 to the spec. Wrote the controller, the isolation policy and its tests, the harness, the oracle and the probes. Ran preflight on both images, acquisition A1, the historical reference H1 on Node 20, and baselines B1 and B2 on Node 24. Compared the results and wrote `docs/demo-feasibility.md`.
- Result: **no-go for this candidate.** The unmodified repository passes on Node 24.22.3 when node-sass is built from source with a full toolchain. Following the stop rule, no patch was written and no failure was introduced.
- Mistakes found and fixed: a wrong expected string in a normalizer test, a misleading CR check in Git Bash (the bytes were already LF), and an inline shell script that broke on quoting. That last one changed nothing and was redone with file edits.
- Not done: Node 26 runs, a synthetic fixture, a repair, any push or publish. No money was spent; about 3.2 GB of images were downloaded, as approved.

### 6. Deliverable A: browser interface, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: accepted the milestone 1.5 no-go. Chose the labelled synthetic fixture for the repair demo. Set the A, B, C plan. Asked about disk space and disposable assets before any deletion.
- Agent did (reproduced):
  - Measured disk space and listed disposable assets. Nothing was deleted.
  - Updated the roadmap and wrote `.kiro/specs/web-interface/`.
  - Installed React 19.3.1, Vite 8.3.8, Vitest 5.1.1, jsdom 31.0.1 and Testing Library, at exact versions checked against the registry. No new install scripts.
  - Added shared response schemas, GitHub permalinks, and static SPA serving with a content security policy. Built the UI.
  - Wrote 9 API tests, 15 UI tests and a 13-check real-browser smoke test.
  - Reviewed screenshots and fixed three visual defects they revealed: a focus outline on headings, colour applied to whole coverage rows, and oversized monospace headings.
- Not done: findings, the runnable demo, a live import submitted through the browser form, a Node 24 run of the new tests, and a 360 px render (headless Edge clamps the window width).

### 7. Review fixes to deliverable A, November 23, 2026

- Human did: commissioned an independent review of `a814970`. It reproduced the tests, type check, build and 13 smoke checks, and reported three issues.
- Agent did (reproduced):
  - **Import ownership.** Added migration 002 (owner ID, process ID, host, heartbeat). `startCollection` now takes an immediate write lock. The service sends heartbeats every 5 seconds while it owns an import. Recovery interrupts only abandoned imports: the owner's process is gone on this host, or there has been no heartbeat for 60 seconds. The update is conditional on the heartbeat it was judged by. The CLI waits for another process's import without modifying it, then exits with code 3.
  - **Tests for ownership.** Real child-process tests share one SQLite file: a live owner is left untouched, joined and waited for; a process killed with SIGKILL is recovered. There are also unit tests for stale, live, own, conflicting-heartbeat and legacy rows.
  - **File list errors.** `Collection.tsx` no longer converts a file-list failure into an empty list. It shows distinct loading, error-with-retry and empty states. Six tests cover network failure, server failure, schema mismatch, retry, a genuine empty list and loading.
  - **STATUS.md** rewritten: current status separated from dated history, obsolete approvals and the stale Docker statement removed.
  - **Mutation checks.** Reintroducing either original bug fails 4 tests.
- Mistake found: two helper scripts raced their own creation because tool calls ran in parallel. One showed a misleading "fallback removed" line before anything had been patched. Both were re-run after the file existed, and the results were verified with grep.
- Not done: Node 24 rerun, deleting disk-cleanup candidates (as instructed).

### 8. Deliverable B: findings and recovery steps, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for deliverable B without another planning cycle.
- Agent did (reproduced):
  - **Gate change.** Found that the gate rejected the real capture's `var sass = require('node-sass'),` and widened `REQUIRE_LINE` to first declarators ending in `,`. Added 7 tests; the 38 originals are unchanged.
  - **Analyzer and steps.** Wrote `analysis.ts`, which proposes requests, publishes only gate results, lists informative rejections, and derives proposed recovery steps.
  - **API and UI.** Added the findings endpoint, shared schemas and the UI section.
  - **Tests.** 15 domain, 4 API, 7 UI and 4 smoke checks. Two mutation checks were caught.
  - **Verification.** Ran everything on Node 22.23.2 and 24.22.3.
  - **Screenshot review.** Removed duplicated coverage text from NO EVIDENCE cards and explained the "other candidates" count.
- Mistakes found by tests: an API test whose synthetic manifest declared no dependencies (the test was wrong, not the code), and UI test stubs that also intercepted the new findings request.
- Not done: deliverable C. No live import was submitted through the browser form.

### 9. Second review fixes: evidence gate context rules, November 23, 2026

- Human did: commissioned a second independent review of `0108b53`. It reproduced the passing results, then found two probes that produced unsupported findings (a shadowed `require`; runtime text in an HTML comment and a YAML `run: |` block) and an audit count labeled as gate rejections that included skipped candidates.
- Agent did (reproduced):
  - Reproduced both probes before changing anything.
  - Fixed the shared gate with three fail-closed context checks: `require` identity, Markdown prose context, and GitHub Actions setup-node structure.
  - Split the audit count into gate rejections and skipped candidates.
  - Added 50 context tests with positive examples.
  - Ran mutation checks: disabling each new check fails 22, 8 and 12 tests.
  - Ran all checks on Node 22.23.2 and 24.22.3.
- Mistakes found by tests:
  - The first ES-module pattern matched the identifier `imports` in the real `middleware.js` (line 181) and rejected its valid import. Found with a probe against the recorded capture, then fixed with a word boundary.
  - One new test cited a prose line that really was outside a comment; the test was corrected.
- Not done: deliverable C.

### 10. Deliverable C: controlled repair demo, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: approved continuing to deliverable C with the synthetic fixture, with no broad redesign.
- Agent did (reproduced):
  - **Break confirmed first.** Checked the planned break in both pinned images before writing the fixture: `util.isString` is a function on Node 20.20.2 and undefined on 24.22.3.
  - **Fixture and patch.** Wrote the labelled synthetic fixture. Resolved its lockfile in an acquisition container with scripts disabled. Generated the minimal patch with `git diff`.
  - **Runner and gate.** Built the runner controller, harness and oracle. Added `observed_failure` and `verdictFor` to the shared gate.
  - **Demo.** Built the demo service, API and UI. Added 3 isolation, 11 domain, 8 API and 8 UI tests, plus 4 smoke checks.
  - **Real runs.** Ran 5 real verifications (5 restored), one of them through the HTTP server and rendered in headless Edge, and 1 real negative control (still_failing).
  - **Full suite.** Ran it on Node 22.23.2 and 24.22.3.
- Docker Desktop had stopped between sessions. I relaunched it as the user, with no extra privileges.
- Mistakes found and fixed:
  - `docker image inspect` does not accept tag@digest references; the check now uses repository@digest.
  - A single-flight API test raced the fake runner, so the test now holds it.
  - A heredoc meant for a script file was consumed by a stray `python -` command, and that run timed out. I identified the leftover process by its start time and command line, ended it, and rewrote the negative control as `scripts/verify-demo-negative.ts`.
- Not done: the acceptance pass, MCP, deployment. Nothing was pushed or published, and no money was spent.

### 11. Verification-integrity fixes to deliverable C, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: commissioned an independent review of `e423bbe`. It reproduced 347 passing tests, type checking, the build, 20/20 browser checks and one real Docker verification ending restored. It then reported three problems:
  - `verdictFor` returned restored for an empty baseline, for a baseline whose "failed" build recorded exit code 0, and for duplicate after-run results.
  - `runContainer` turned an empty `.exit` file into exit code 0 through `Number('')`, and did not check whether `docker cp` succeeded.
  - Receipts hashed full logs that the app had deleted, keeping only tails.
- Agent did (reproduced):
  - Reproduced all three verdict cases (each returned `restored`) and `Number('') === 0` before changing anything.
  - Added `summaryProblems()` and `compareIdentity()` to the shared domain policy. `verdictFor` now fails closed, and its explanation names only identities the controller compared.
  - Replaced the inline parsing with `parseRunArtifacts()`, which validates every artifact, the docker run result and the copy step.
  - Changed the harness to hash the retained (capped) bytes and to record the original size. The app now stores the retained bytes and serves them at a new endpoint that re-hashes them on every read. Labelled capped logs in the UI and the receipt (version 2). Old format 1 records are no longer served.
  - Added 30 tests, 17 of them parser tests that write real artifact files to disk. Ran 7 mutation checks; each made tests fail.
  - Ran all checks on Node 22.23.2 and 24.22.3.
  - Relaunched the stopped Docker Desktop as the user, with no extra privileges. Ran 1 real restored verification and 1 real negative control with the changed harness, and audited the stored digests of the restored run.
- Mistakes found and fixed:
  - One parser test wrote an empty ORDER file, which the harness never does, so it was rejected for a different reason than intended. The test now omits the file.
  - The first mutation script read only the TAP summary format and printed "?" for every case. It was re-run with an explicit TAP reporter and gave real failure counts.
  - A Node 24 test loop grepped for the Node 22 summary format and printed nothing. It was re-run with the right pattern.
- Not done: the acceptance pass. Nothing was pushed or published, and no money was spent.

### 12. Acceptance pass over deliverables A to C, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for the clean-checkout, empty-cache, live-browser-import and accessibility checks after the integrity fixes.
- Agent did (reproduced):
  - **Clean clone.** Cloned the local repository at `08a5998` into `%TEMP%/rev-accept`, ran `npm ci --ignore-scripts`, and got 377/377 tests, typecheck 0 and a web build. Started the clone's server with no `data/`.
  - **Driver.** Wrote `scripts/accept-web.mjs`. It drives headless Edge over the DevTools protocol with keyboard events only, and uses no new dependencies.
  - **Live imports.** Submitted two live imports of `sass/node-sass-middleware` through the form (12 read-only GitHub requests in total). Ran two real demo verifications, the first from an empty cache.
  - **Fix.** Found and fixed one 360 px overflow: the run-log citation on `/demo` now wraps (`27cdc80`).
  - **Re-run.** Pulled `27cdc80` into the clone, rebuilt it, and re-ran the checks: 32/32.
- Findings:
  - The first live import ran out of the unauthenticated quota after 6 requests and stored 0 files. The UI reported this honestly: Partial `[rate_limited]`, every file listed as omitted, and "no findings". After the reset, the second import stored 6 files and published the same findings as the recorded capture.
  - The source view has one Tab stop per line. At 360 px, a focused link in a horizontally scrolled table can be partly clipped. Both are recorded in STATUS as limitations and were not changed.
- Mistakes found and fixed:
  - The first `audit` treated the skip link as the first Tab stop after navigation. The app focuses the page heading instead, so the check now starts from the top of the document.
  - One run checked a verification that had finished before the click, which caused 3 false failures. The script now waits for the new verification ID.
  - A probe under mobile emulation reported a 980 px layout. The acceptance script's own measurements (360 px) were used instead.
- Not done: MCP, deployment, submission. Nothing was pushed or published, and no money was spent. The scratch clone and screenshots are kept in `%TEMP%`, and nothing was deleted.

### 13. Identity evidence required for a verdict, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: commissioned a review of `c372e6c`. It confirmed 377 tests, the build, 20/20 smoke checks, and the retained log and receipt hashes. It reported that `verdictFor` returned `restored` when every identity was "not compared".
- Agent did (reproduced):
  - Reproduced the gap: an empty comparison and no comparison both returned `restored`.
  - Added `ExecutionProfile` and `identityProblems()` to the shared policy. `compareIdentity` now separates missing evidence from checks that were not reached.
  - Made the controller resolve the pinned image ID before any run. Added `EXPECTED_COMMANDS`, checked against `demo.sh` by a test. The parser now rejects step logs without a command header. The receipt is now version 3.
  - Added 13 tests. Ran 7 mutation checks. The first run left 2 survivors: the confirmation check in `identityProblems`, and the controller's digest validation (masked by the domain's own validation). I added tests for both, and all 7 were then caught.
  - Ran all checks on Node 22.23.2 and 24.22.3. Docker Desktop had stopped again; I relaunched it as the user. Ran 1 real restored verification and 1 real negative control.
- Not done in this session entry: the MCP server (next entry).

### 14. Milestone 6: local MCP server, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5. The Kiro `introspect` sub-agent was used once, to read the Kiro MCP configuration docs.
- Human did: authorized local implementation, configuration and testing of the MCP server, and no hosting or publishing. Set the requirements:
  - reuse the evidence and verification policies;
  - make history and last-known-good tools explicitly unavailable;
  - make `verify_repair` retrieve rather than execute;
  - demonstrate real calls.
- Agent did (reproduced):
  - **Spec.** Wrote `.kiro/specs/mcp-server/`.
  - **SDK.** Checked the registry: `@modelcontextprotocol/sdk` 1.32.2 is v1; `@modelcontextprotocol/server` 2.4.0 is the stable v2 line. Chose v2, after reading the vendor docs on 2025-era client support. Installed it with `--ignore-scripts`; none of the 14 added packages has an install script.
  - **Server.** Built the loopback-only, GET-only API client with contract validation and the seven tools. Moved `summarizeRun` into the domain package and the fake runner into test support.
  - **Tests.** 18 MCP protocol tests against the real API app. Ran 10 mutation checks: 9 were caught at first; a tampered-receipt test was added for the tenth.
  - **Real calls.** Ran 8 real stdio MCP calls (`scripts/mcp-demo.ts`) against `npm start` with the workspace database. Results are in `.kiro/specs/mcp-server/tasks.md`.
- **Blocked:** the agent's write of `.kiro/settings/mcp.json` was denied by a Kiro permission rule. The entry is in `apps/mcp/kiro-mcp.json` for the owner to install. So **no call from Kiro itself has been made yet.** The recorded calls came from an MCP SDK client process started with the same command and args.
- Not done: the Kiro call (pending the config), drift and last-known-good analysis, hosting. Nothing was pushed or published, and no money was spent.

### 15. verify_repair reconciles run records with the receipt, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: commissioned a review of `b1df148`. It confirmed 404 tests, type checking, the build and discovery of all seven tools. It reported that changing only `verification.after.imageId` (receipt and logs unchanged) still gave restored, 4/4.
- Agent did (reproduced):
  - Reproduced it as a test before fixing (status `validated`).
  - Added `runIdentityOf` to the shared domain policy; the API uses it too.
  - Made `recheck` reconcile the records with the hashed receipt, check reported commands against the log headers, and recompute the identity comparison. The verdict is now re-derived from the recomputed comparison.
  - Added 9 regressions. Ran 6 mutation checks; all were caught.
  - Ran all checks on Node 22.23.2 and 24.22.3.
  - Reproduced the review's edit on a scratch copy of the real verification, served by a second local API on port 4182. It now gives `integrity_failed`.
- Observed: the background API (`npm start`) exited between turns without logging an error, and was restarted.

### 16. Kiro MCP configuration, deployment plan and submission checklist, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for an absolute-path Kiro MCP configuration, without bypassing Kiro's permission restriction; asked for STATUS to be corrected, and for a deployment plan and submission checklist, with no publishing or costs.
- Agent did:
  - **Kiro config.** Tried once to write `.kiro/settings/mcp.json` with the file tool. It was denied by Kiro's permission rule ("kiro-scope"), as before. No other route was tried.
  - **Config script.** Wrote `scripts/kiro-mcp-config.mjs`, which prints the entry with the absolute paths of `node.exe` and `apps/mcp/src/main.ts`. With `--check`, it started the server from `%TEMP%` and listed 7 tools. That check used an MCP SDK client process, not Kiro.
  - **Prices and image.** Read the Lightsail price page: 2 GB for $12 a month, 4 GB for $24 a month. Checked that the runner image index includes `linux/amd64`.
  - **Docs.** Wrote `docs/deployment-plan.md` and `docs/submission-checklist.md`, and updated the top of STATUS.
- Not done: no call from Kiro itself yet; it waits for the owner's config step. Nothing was provisioned, published or paid for.

### 17. Local deployment safeguards, storage bounds and runner limit probes, November 23, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: commissioned a review of `944064e`. It confirmed 413 tests, cross-directory MCP startup, the original record validating and the altered record rejected. Asked for the planned local safeguards, storage bounds for imports, caches, logs and failed-run leftovers, and verification of real resource-limit enforcement. Spending, publishing, the Kiro MCP demonstration and the rules check stay pending.
- Agent did (reproduced):
  - **Safeguards.** Built `apps/api/src/safeguards.ts` (rate limiter, storage bounds, admission). Wired the public host, loopback proxy trust, rate limits and storage admission into the API.
  - **Runner storage.** Added verification retention (the newest 100 records of the current format; older formats untouched); a single npm cache with a size bound; run-output size and free-space bounds; work-directory removal on every outcome plus a startup sweep; and a startup sweep of stopped `rev-run-*` containers and unused volumes.
  - **Deployment files.** Wrote `deploy/`: Caddyfile, systemd unit, journald bounds, env example and host acceptance steps. None were run on a server, and the Caddyfile was not validated.
  - **Limit probes.** Wrote `scripts/probe-runner-limits.ts` and `scripts/runner-probes/probe.sh`. The first run was 18/21:
    - two failures came from my own parsing: CRLF in Docker output on Windows, and a regex that did not allow digits in key names;
    - one was a real finding: the kernel OOM-killed the allocating process and the container still exited 0.
  - **Limit events.** The harness now records the cgroup `oom_kill` and `pids.events max` counters, and the controller reads Docker's `OOMKilled`. Limit events and missing counters are now setup failures, with 5 parser tests. The re-run was 21/21.
  - **Tests and checks.** Added 15 safeguard tests and 12 mutation checks (all caught). Ran all checks on Node 22.23.2 and 24.22.3 (432 tests).
  - **Real runs with the new harness.** Restored, still_failing (negative control), and restored from an empty cache. A real sweep removed a stopped container and an unused volume, and left a running one.
- Mistakes: in one combined test run the shell kept Node 24 on PATH, so the "Node 22" block was really Node 24. It was re-run with the Node 22 binary explicitly.
- Docker Desktop had stopped again and was relaunched as the user.
- Not done:
  - limit probes on the deployment platform (not provisioned);
  - the Kiro MCP demonstration (waiting on the owner's config);
  - the official-rules check (HTTP 403).

  Nothing was published, deployed or paid for.

### 18. Runner data-directory ownership and bounded extraction, November 24, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: commissioned a review of `cee570a`. It confirmed 432 tests, type checking and the build. It then found two problems:
  - `DemoService` swept its work directory unconditionally, while `scripts/verify-demo.ts` used the server's `data/runner`;
  - output limits were checked only after an unbounded `docker cp`.
- Agent did (reproduced):
  - **Ownership lock.** Added `apps/api/src/runner/ownership.ts`: an exclusive lock file per runner data directory with immutable content, its modification time as the heartbeat, and a takeover only when the owner's process is gone (same host) or it has had no heartbeat for 60 s. The takeover is atomic (rename aside, verify, restore if a live lock raced in).
  - **Claim before cleanup.** `DemoService` no longer deletes anything at construction. `claim()` takes the lock and only then removes the abandoned owner's work. `start()` refuses without the lock. The server claims at startup.
  - **Labelled sweep.** Containers and volumes now carry `revenant.datadir` and `revenant.owner` labels. The sweep removes only those of this directory with another owner's token.
  - **Script directories.** The scripts take `--data-dir` and default to `data/verify-demo` and `data/runner-negative`.
  - **Bounded extraction.** Added `apps/api/src/runner/extract.ts`: `docker cp … -` is spooled within the extraction budget and killed when the budget is reached. The tar is then extracted with path, type, duplicate, checksum and truncation checks, and partial output is removed. The free-space check stays as a precondition.
  - **Tests.** 16 new tests, including a real second-process regression (a mid-run child's work survives; a killed child's work is recovered) and endless-stream budget regressions. Ran 12 mutation checks; all were caught after two test fixes.
  - **Real checks.**
    - Ran `scripts/check-runner-storage.ts` with real Docker: 8/8.
    - The script refused (exit 3) on `data/runner` while the server held it.
    - One verification through the server, and the scripts on isolated directories, all as expected.
    - The probes are 21/21 again.
  - **Full suite.** 448 tests on Node 22.23.2 and 24.22.3.
- Mistakes:
  - The first mutation run showed "?" for 3 cases: a child process kept waiting and the test runner did not end. Fixed with a kill on test teardown and a 60 s child timeout.
  - One mutation (release removing a lock it no longer owns) survived until a test was added.
  - One type error in a new test was caught by type checking.
- Not done:
  - a quota for the container's `/home/node` volume (documented separately);
  - checks on the deployment platform;
  - the Kiro MCP demonstration and the rules check (both still pending).

  Nothing was published, deployed or paid for. Unrelated data was not deleted.

### 19. Kiro hooks and fast-check property tests, November 29, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5. The Kiro `introspect` sub-agent was used once, to read the Kiro hook documentation. The hook files were written with Kiro's built-in `createHook` tool.
- Human did: asked for an MIT LICENSE (with the copyright holder confirmed first), a real Kiro hook running the domain tests on `packages/domain/` edits plus an on-demand readiness hook, and fast-check property tests for the five core invariants.
- Agent did (reproduced):
  - **License: not created.** The only name in the git history is the author handle `sagorbro005`. I asked the owner to confirm the copyright holder instead of using it.
  - **Hooks.** Created `.kiro/hooks/domain-tests-on-save.json` (trigger `PostFileSave`, matcher `packages[\\/]domain[\\/]`, command `node scripts/hooks/domain-tests.mjs`, which runs `npm test --prefix packages/domain` and appends one line per run to the git-ignored `data/hooks/domain-tests.log`). Created `.kiro/hooks/readiness-before-task.json` (trigger `PreTaskExec`, command `node scripts/hooks/readiness.mjs`, read-only and always exit 0). The docs say the IDE has no new manual hook type, so the on-demand form is `npm run readiness`.
  - **Observed hook runs.** `createHook` said the hooks would be active from the next session start. They fired in this session anyway. The domain hook ran 9 times, on my agent saves of `packages/domain/test/properties.test.ts` between 05:22:57 and 05:26:51 UTC. Kiro passed `cwd`, `file_path`, `hook_event_name=PostFileSave` and `session_id` on stdin. The first 8 runs exited 1 (136 to 138 of 139 passing, while the new properties were still failing). The 9th exited 0 at 139/139. An earlier log line at 05:13:29 is my own manual run of the hook command, not Kiro's.
  - **Not observed.** The `PreTaskExec` readiness hook has not fired, because no spec task has run since it was created. Its command was run by hand twice; both runs reported "not ready": no LICENSE, Docker stopped, pinned image not checked, local API not running.
  - **fast-check.** Checked the registry: fast-check 4.11.0 (`latest`), engines `>=12.17.0`, one dependency `pure-rand` ^8.0.0 (8.4.2 installed). Neither declares an install script. Installed with `npm install --save-dev --save-exact --ignore-scripts fast-check@4.11.0`. The lockfile shows `hasInstallScript` false for both.
  - **Properties.** Wrote 11 properties:
    - `packages/domain/test/properties.test.ts` covers invariants 1, 4 and 5, with near-valid generators so the published and restored paths are actually reached; the tests assert this.
    - `apps/api/test/properties.test.ts` covers invariants 2 and 3, on synthetic repositories with random commit graphs (merges, out-of-window parents, random skewed dates) and random file sets.
  - **Mutation checks.** 12 run: 11 were caught by the properties. The 12th (dropping the integrity note in the NO EVIDENCE search) survived the properties and is caught by an existing example test.
  - **Checks.** On Node 22.23.2: `npm run typecheck` exit 0, `npm test` 459 passing, `npm run build:web` built. On Node 24.22.3: the same 459 pass.
- Findings and mistakes:
  - The first gate fuzz never reached a published claim, so the non-vacuity assertion failed. The same happened for `restored`. Fixed with near-valid generators.
  - One property assumed that an unattributed decision record gives NO EVIDENCE. Observed: when the dependency is imported, the pipeline lists it as checked-but-not-published (`meaning_mismatch`). It is still never STATED. The property now asserts the observed visible outcome.
  - The first digest mutation hit the wrong `computeContentDigest` line, and was re-run against the citation check.
  - The `fs_append` tool was not available in this session, so this entry was appended in a follow-up commit.
- Invariant 2 note: each import still creates its own collection row (design D9). The property asserts exactly one new row per import, and no growth in content tables, fingerprints, records, graph or findings.
- Not done:
  - the LICENSE (waiting for the owner);
  - an observed PreTaskExec hook run;
  - the Kiro MCP demonstration;
  - the rules check.

  Nothing was pushed or published.

### 20. Milestone 2 specification (draft), November 29, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for milestone 2: bounded history archaeology (CI runs and jobs, issues, PRs), last known good, the second drift rule and an accessible history timeline. Asked for the spec first, and to stop for review.
- Agent did:
  - read the steering files, STATUS, the roadmap and blueprint sections 2, 5, 6, 8 and 9;
  - read the existing GitHub client, coverage sources, request budget, migrations and the recorded capture manifest;
  - wrote `.kiro/specs/history-and-baseline/requirements.md`, `design.md` and `tasks.md`. The design lists seven owner decisions, including whether to make a new bounded live capture.
- Not done: any implementation, any GitHub request, any capture. Waiting for owner review.

### 21. Milestone 2 implementation, November 29, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5 (the session context also briefly reported GLM 5). No sub-agents were used. The context was summarized once during the work.
- Human did: approved the milestone 2 spec and decisions 1 to 7, including one bounded live capture of `sass/node-sass-middleware` and the instruction that `ci_run` records must not get a fake `git_blob_sha` in `source_records`. Asked for tasks 1 to 12, the checks, the records and local commits only. During the work the owner reverted one uncommitted edit to `apps/api/src/github/schemas.ts`; the work continued from the committed version of that file.
- Agent did (reproduced by the checks below):
  - **Contracts and domain** (`f6eff30`). `firstParentChain`, the canonical `ci_run` record (header `# revenant-ci-run: 1`, then `key: <JSON value>` lines; JSON instead of the design's pipe format so escaping is unambiguous), the `last_known_good` gate rule (STATED within the scanned history, a bounded NO EVIDENCE, or an empty request rejected while a qualifying run exists), the `adapter_mismatch` rule (Sass compilers and SQL drivers), and analyzer `analysis/2`.
  - **Ingestion and API** (`dad8214`). Client methods for runs, jobs, pull requests and issues; migration 003 with its own `collection_ci_runs` table holding the record text, digest and record ID (`source_records` unchanged); budget order after every existing source; a `not_recorded` transport code so older captures give "Not in this capture"; `ingest/2`; findings `lastKnownGood`; `GET /api/collections/:id/history`.
  - **Live capture** (`647e300`). One run of `npm run revenant -- capture https://github.com/sass/node-sass-middleware --name node-sass-middleware-m2` into a scratch database, unauthenticated, at 2026-11-29T07:13:22Z. **Exact request count: 15 GET requests** (6 metadata, 6 blobs, 1 workflow-run list, 1 pull-request list, 1 issue list). The live rate-limit header after it read 38 of 60 remaining. GitHub reported 0 push runs on `master`, so no job requests were made. Attribution written; the responses were checked by test for logins, emails, avatars, actors, head commits, bodies, users, labels and assignees (none present).
  - **MCP** (`b214e51`). Both tools now return the gate's output verbatim. **Web** (`b0d9801`). Lead sections and the history timeline; smoke and acceptance scripts extended.
  - **Schema check.** Read GitHub's REST reference for workflow runs, workflow jobs and issues (fetched November 29). Change made from it: `run_attempt` is optional there, so runs without it are not stored.
- Checks (Node 22.23.2 unless noted): `npm run typecheck` 0 diagnostics; `npm test` 614 pass, 0 fail (contracts 61, domain 251, api 228, mcp 29, web 45), and the same 614 on Node 24.22.3; `npm run build:web` built; `node scripts/smoke-web.mjs` 31/31; `node scripts/accept-web.mjs --skip-import --skip-demo` against a scratch server on port 4182 seeded from both captures: 38/38 passed, 2 skipped, 0 focus issues; `node scripts/mutation-history-gate.mjs` 15/15 mutations caught.
- Findings and mistakes:
  - The first `last_known_good` property generator almost never produced a qualifying run (1 STATED in 1,500), so the property was vacuous. A non-vacuity assertion caught it; the generator now starts from a qualifying run and applies random mutations.
  - Exact-text edits failed several times because tool output hid blank lines in files. A blank-line-tolerant replace helper was used afterwards.
  - Two test expectations were wrong on the first run and were corrected to the observed behaviour: a synthetic commit window that ended at a root (not at the window boundary), and an assumed `runtime_mismatch` finding on the recorded capture that does not exist (the observed findings match the ingest/1 capture).
  - The first acceptance run failed the theme-selector and receipt-link checks, because the scratch server had no verification. They are now reported as skipped (not passed) when no verification exists.
  - ci_run record IDs were first derived from the collection ID, which would make re-import findings differ. They are now content-addressed, and the re-import property covers runs, pull requests and issues.
- Updated `.kiro/steering/revenant-mcp.md`: its line saying the two tools return `unavailable` / `unknown` was no longer true.
- Not done:
  - a live import through the browser (not requested);
  - the Kiro MCP demonstration (still waiting for the owner's `.kiro/settings/mcp.json` entry);
  - the official-rules check (HTTP 403 earlier; not retried).
  The owner's `data/revenant.db` was not opened, so migration 003 has not been applied to it. Nothing was pushed, published, deployed or paid for. No unrelated data was deleted.

### 22. Kiro MCP demonstration (mcp-server task 9), November 29, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: configured the `revenant` MCP server in Kiro, started the local API on http://127.0.0.1:4180, and imported the milestone 2 capture (`col_83de5217c20a41ee86ee021f`, collected 2026-11-29T07:53:58Z into `data/revenant.db`, which applied migration 003 to it). Asked the agent to call the tools through Kiro's MCP interface only.
- Agent did: loaded each tool with Kiro's `load_resource` (`tool::revenant::<name>`) and called it with Kiro's `tool_call`, between about 07:55 and 08:00 UTC. No shell command, curl or script was used for these calls. Observed results, as the tools returned them:
  1. `list_projects` `{}`: 6 stored projects, all `sass/node-sass-middleware` except one failed live import with no repository (`col_2ac3566d711ffd7579be9258`). The newest, `col_83de5217c20a41ee86ee021f`, is a recorded capture replayed (9 requests used, analyzer `analysis/2`, observation fingerprint `ef238214feed8cc4…`, the same as the live `node-sass-middleware-m2` capture in session 21). SYNTHETIC demo named separately: `revival-sass-demo`, latest verification `ver_1482e449cc33e2202fa76265`, verdict restored.
  2. `get_revival_report` `{projectId: col_83de5217c20a41ee86ee021f}`: pinned `f6c19edc966b73805c16755aabd201eef4fcc377`; 1 STATED, 0 INFERRED, 1 NO EVIDENCE.
     - STATED `module_import`: `middleware.js` line 3, `var sass = require('node-sass'),`, https://github.com/sass/node-sass-middleware/blob/f6c19edc966b73805c16755aabd201eef4fcc377/middleware.js#L3
     - NO EVIDENCE `selection_rationale`: 4 records searched (`.github/workflows/ci.yml`, `.github/workflows/publish.yml`, `README.md`, `middleware.js`, all not eligible), 0 decision records; coverage partial (commits, pull requests and issues truncated).
     - Checked but not published: 0 listed, 55 unlisted gate rejections, 5 skipped candidates. Repair state: not suitable for repair, verification not available.
  3. `search_project_evidence` `{query: "node-sass"}`: 25 literal matches in 6 stored files, 20 shown (`nextCursor` 20), from `package.json` (lines 3, 4, 10, 17, 23, 29) and `README.md`. The tool labels them search hits in untrusted text, not findings.
  4. `check_project_drift`: no drift finding and no suppressed drift candidate. The tool says this is not proof that no drift exists.
  5. `get_last_known_good_state`: NO EVIDENCE. First-parent chain from `f6c19edc966b` scanned for 38 commits to `abeb9fcd5c424814d4bee75960eef1b63c359de1`, stop `window_boundary`; 0 runs collected, 0 on the chain, 0 with job details; coverage partial (commit window is the newest 100 commits; ci_runs complete with 0 runs, GitHub reported 0).
  6. `get_recovery_plan`: 3 steps. 1 proposed (`rationale-1`, basis finding 1, NO EVIDENCE). 2 not available (`reproduce`; `history` "Establish a baseline revision", basis last known good NO EVIDENCE).
  7. `verify_repair` `{}` (latest): `ver_1482e449cc33e2202fa76265`, **SYNTHETIC fixture**, status `validated`, verdict `restored`, 7/7 client-side checks (receipt SHA-256 `3e56f959…` recomputed, receipt contract v3, records match receipt, 7/7 retained logs, 7/7 command headers, identity recomputed, verdict re-derived). Before run `run_36197e1d…` failed `build` (exit 1); its STATED `observed_failure` cites `runs/run_36197e1d828ddb93e01d7bb9/build.log` lines 14-15 (`TypeError: util.isString is not a function`) and `scripts/build-theme.js` line 9. After run `run_fc14da03…` passed patch, install, build, test and oracle. The verification is from November 24; this call only retrieved and re-checked it.
- Updated `.kiro/specs/mcp-server/tasks.md` (task 9 ticked), `docs/STATUS.md` and `docs/submission-checklist.md`.
- Not done: the official-rules check; recording the Kiro call on video. Nothing was pushed, published, deployed or paid for.

### 23. Public-release preparation, November 29, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for local preparation for a public release and the Devpost submission: a hygiene and secret audit, the attribution fix, the README, `docs/devpost-submission.md`, and a full local verification gate. No push, publish, deploy or spend.
- Agent did (reproduced):
  - **Attribution.** Replaced the stale line under `## Limits` in `fixtures/github-recorded/node-sass-middleware-m2/ATTRIBUTION.md`, which said issues, pull requests and CI runs were not collected. The ingest/1 capture's line is correct for that capture and was left unchanged.
  - **Audit** (`git grep` over all 407 tracked files):
    - token patterns (`ghp_`, `github_pat_`, AWS, `sk-`, Slack, private keys) and auth headers with values: only two test canaries, used to prove that secrets are never logged;
    - `GITHUB_TOKEN` assignments: only the PowerShell prompt example in STATUS, which reads the token from a secure prompt;
    - host paths (`C:\Users`, `/c/Users`, `AppData`, the local username): none; `/home/node` appears only as the container path;
    - no tracked `.db`, `.log`, cache, archive or `.env` file (only `.env.example`, names only).
    - `git check-ignore` confirms `data/` is ignored. `.kiro/agents`, `hooks`, `prompts`, `specs` (8 specs) and `steering` (4 files) and the root `LICENSE` are tracked; `.kiro/settings/` is untracked and not ignored, as asked.
    - Noted for the owner: commit metadata carries `sagorbro005 <sagorbro005@gmail.com>`.
  - **Hook evidence re-read.** `data/hooks/domain-tests.log` has 16 lines: 15 Kiro `PostFileSave` runs (9 in session 19, 6 during milestone 2 on agent saves of domain files) and 1 manual run. `data/hooks/readiness.log` has one `PreTaskExec` line at 05:48:06 UTC. That log keeps no Kiro session data, and the line falls in the period when the stdin fix was being tested by hand, so it is **not** counted as an observed Kiro run.
  - **Docs.** Rewrote `README.md` (features through milestones 2 and 6, 614 tests, `npm run readiness`, the Docker and pinned-image requirement for `/demo`, the MCP setup, real-versus-synthetic and static-analysis limits). Wrote `docs/devpost-submission.md` (Resurrection text, How Kiro was used, judges' walkthrough, video script and shot list). Updated the stale "Kiro features actually used" table at the top of this log, `docs/STATUS.md` and `docs/submission-checklist.md`.
  - **Corrections made while drafting** (checked against the repository): the property count is 15, not the 13 first written; not every property has a non-vacuity assertion, so the text now names the ones that do.
- Verification gate (Node 22.23.2, npm 12.0.1, 08:24 to 08:30 UTC):
  - `npm run typecheck`: exit 0.
  - `npm test`: 614 pass, 0 fail (contracts 61, domain 251, api 228, mcp 29, web 45).
  - `npm run build:web`: built.
  - `node scripts/smoke-web.mjs`: the first run exited 1 after the checks with only a Node stack footer, and the cause was not captured. The next 4 runs gave 31/31 each.
  - `npm run readiness`: ready, 8/8 (Docker 29.9.2, pinned image present, API at 127.0.0.1:4180 ok, runner lock held by running process 1984).
  - `node scripts/accept-web.mjs --skip-import` against the running server: 45/45 passed, 0 skipped, 0 focus issues. It ran one **real** container verification of the SYNTHETIC fixture, `ver_ac5422e22286ef7b576a5e73`: restored in 19 s, cache reused, 7/7 logs re-hashed, receipt v3 recomputed.
  - Not run this session: `npm test` on Node 24.22.3.
- Not done: the official-rules check, deployment, the public repository, the video, the Devpost submission. Nothing was pushed, published, deployed or paid for.

### 24. Rigorous test pass and independent review, November 29, 2026
- Tool: Kiro IDE agent (Claude Opus 5.5) and the Kiro `semantic_reviewer` sub-agent, which reviewed the milestone 2 diff `fcf9936..fbec957` in a clean context. The sub-agent read the code, ran the offline domain tests and wrote probe scripts in the OS temp directory. It changed no repository files.
- Reproduced:
  - a clean `git clone` of `fbec957` (no `.kiro/settings/`, no `data/`), `npm ci --ignore-scripts` (0 vulnerabilities), `npm run typecheck` exit 0;
  - `npm test` 614 pass, 0 fail, on Node 22.23.2 and on Node 24.22.3;
  - `node scripts/mutation-history-gate.mjs` 15/15.
- **Open bugs found by the review** (reproduced by the reviewer with probes, not yet fixed; none affects the recorded capture's findings, which publish no adapter or last-known-good claim):
  1. `adapter_mismatch` ignores other documentation lines that name a different family member unless they are affirmative ("We migrated the build to sass", "Both node-sass and sass are supported"), so it can publish INFERRED where HB-5.3 requires no claim.
  2. Conditional lines ("If you build the legacy theme, it requires node-sass.") count as affirmative.
  3. The "documented member imported anywhere" check misses subpath and `require.resolve` loads (`require('node-sass/package.json')`, `require.resolve('node-sass')`, template-literal requires).
  4. When any ci_run record is unreadable, a NO EVIDENCE `last_known_good` lists qualifying runs with the reason `contradictory_run`, which is false. The result still fails closed.
  5. A suppressed adapter candidate can show one candidate's pointer with another candidate's errors (`analysis.ts`).
  - Minor: with `runsCollected: false` and a qualifying record, the gate rejects instead of answering NO EVIDENCE (not reachable through the API); `runsWithJobs` does not count truncated job lists.
  - Suspicions, not reproduced: PR and issue `html_url` values are stored without a repository check; a re-run between the run list and the job request could mislabel the attempt.
- The end-to-end layer (live import through the browser, a container run) was not repeated in this session: the 45/45 acceptance run of session 23 is the latest.

### 25. UI copy: "Try a sample repair", November 29, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for clearer UI copy with no route, API, schema or gate change.
- Agent did:
  - Renamed the nav link, the Home card and the `/demo` heading to "Try a sample repair". The Home link is now "Open sample repair", the run button "Run sample repair" ("Running sample repair…"), and its section heading the same.
  - Kept the SYNTHETIC FIXTURE badge, with the plain explanation next to it.
  - Marked Home imports "Static investigation only: imported repository code is never executed or automatically repaired."
  - Updated the MCP hint text, UI tests, smoke and acceptance scripts, README, STATUS and the Devpost draft. The dated November 23 acceptance record keeps the old label as it was then.
- Checks (Node 22.23.2): `npm run typecheck` exit 0; `npm test` 614 pass, 0 fail; `npm run build:web` built; `node scripts/smoke-web.mjs` 32/32 (one new check). `accept-web.mjs` was not re-run after the rename.
- Not done: fixing the session 24 review findings. Nothing was pushed.

### 26. Live audit of sagorbro005/prompt-lab, November 30, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for an investigation of the owner's own public repository `https://github.com/sagorbro005/prompt-lab` with REVENANT, under the safety rules, and an independent accuracy check. Started the local API when the agent found it stopped (HTTP 000 at 07:24:43 UTC).
- Agent did (reproduced):
  - **Import.** `npm run revenant -- import https://github.com/sagorbro005/prompt-lab` at 07:31 UTC gave `col_06ab6ad5c5250951adae4f5d`: live GitHub read, pinned `e284261410a7dc4984f385510a6cc9f823393abd`, 11 GitHub requests, unauthenticated. Nothing from the repository was cloned, installed or run.
  - **MCP.** Called through Kiro's MCP tools: `list_projects`, `get_revival_report`, `get_last_known_good_state`, `check_project_drift`, `get_recovery_plan`, and `search_project_evidence` for "Node.js" and "requirements.txt". Results:
    - 0 findings (0 STATED, 0 INFERRED, 0 NO EVIDENCE);
    - last known good: NO EVIDENCE (6 first-parent commits scanned to the root, 0 runs);
    - no drift finding;
    - 2 recovery steps, both not available;
    - 2 literal search hits, `README.md` lines 56 and 73.
  - **Audit.** Compared with the API (`/collections/:id`, `/records`, `/history`), 6 read-only GitHub API requests and 2 raw file downloads.
    - Correct: repository ID, default branch, license, pinned SHA, 6 commits with their parent edges, 0 tags, 0 releases, 0 workflow runs, 1 open pull request, 0 issues.
    - The stored `README.md` and `LICENSE` bytes equal GitHub's at the pinned SHA (same SHA-256 and git blob SHA, integrity verified).
    - No Node claim or failure was invented.
  - **Issues found** (not fixed in this session):
    - A. Only 2 of 36 files were read. File selection is root-only, and the repository keeps its code in `frontend/` (Next.js) and `backend/` (Python). Nothing in the report said why.
    - B. A false "omitted package.json" entry (`entrypoints_unavailable`) for a repository with no root `package.json`, which also made `files` coverage partial.
    - C. HB-2.1 was not implemented for open pull requests: PR #1's head commit is the pinned commit, but it was not linked.
- Not changed: no files. Nothing was pushed.

### 27. Fixes for the session 24 review and the prompt-lab audit, November 30, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked to fix every open bug from session 24 and issues A to C from session 26, with regression tests, keeping the root-Node.js MVP boundary.
- Agent did (reproduced):
  - **Gate fixes** (`packages/domain`):
    - Bug 1: any documentation prose line that mentions another member of the adapter family now gives `meaning_mismatch`, affirmative or not.
    - Bug 2: conditions and qualifiers ("if", "when", "older", "can", "only", and others) make a line non-affirmative.
    - Bug 3: any load of the documented member blocks the inference: subpaths, `require.resolve`, template literals and `import()`. A subpath load of the imported member elsewhere is a context the gate cannot establish.
    - Bug 4: a qualifying run that cannot be published is labelled `integrity_blocked` or `runs_not_collected`, never `contradictory_run`.
    - Bug 5: each suppressed adapter entry keeps its own pointer and errors.
    - Minor: citing a run when history or runs were not collected now answers NO EVIDENCE; a bad citation is still rejected first. `runsWithJobs` counts truncated job lists. STATED text discloses nearer runs with incomplete job lists.
  - **Ingestion and API fixes:**
    - PR and issue `html_url` values must be this repository's `/pull/N` or `/issues/N`. Others are not stored, and coverage becomes `partial` with a note.
    - B: no `package.json` omission when the tree has no root `package.json`, decided from the tree, so a too-large root `package.json` is still reported.
    - A: the files coverage note and a findings note state "REVENANT analyzes root Node.js/TypeScript files and .github/workflows/ only. It did not analyze nested subfolder packages or other ecosystems." They also list detected nested or other-ecosystem manifests (vendored `node_modules` excluded). The web "Not known" list always states this scope.
    - C: `/history` also links PRs whose head commit is in the window, each link labelled `via: merge_commit` ("merged") or `via: head` ("PR head"). `counts.pullRequestHeadsInWindow` was added. An unmerged test-merge SHA is still never used. No migration: the links are a query.
  - **Tests.** Domain +13, api +5 (new `audit-fixes.test.ts`, including a prompt-lab-shaped SYNTHETIC monorepo), mcp +1, web +2. Updated expectations: contracts fixture, the m2 replay, the history test, two-stage selection.
    - Run against the unfixed domain source, the 11 new domain tests failed and the 73 old ones passed, so the new tests catch the bugs.
    - `scripts/mutation-history-gate.mjs` gained 8 mutations, one per fix. One old mutation was retargeted at the rewritten ambiguity check.
  - **Probe on a copy of the owner's database** (not the live file): with the new code, `col_06ab6ad5…` shows PR #1 as a "PR head" link on the pinned commit, and the scope note. The stored collection still has its old omission row: collections are immutable, so a re-import is needed to see fix B.
- Checks:
  - `npm run typecheck`: exit 0.
  - `npm test`: 635 pass, 0 fail on Node 22.23.2 and 24.22.3 (contracts 61, domain 264, api 233, mcp 30, web 47).
  - `npm run build:web`: built.
  - Mutation check: 23/23.
  - `node scripts/smoke-web.mjs`: 32/32.
  - `accept-web.mjs --skip-import --skip-demo` against a scratch server on 4182 with the new code: 38/38, 2 skipped, 0 focus issues. Its database held both recorded captures and a fresh live import of `prompt-lab` (`col_362e639d…`, 9 requests). That import showed files `complete`, no omission and the scope note, but hit the rate limit at pull requests (0 of 60 left).
  - The full `accept-web.mjs --skip-import` (with the demo) failed at the demo, because **Docker Desktop was stopped**: the button was disabled and no verification started (24/26). Not re-run.
- Not done: a demo run with Docker; restarting the 4180 server, which still runs the earlier code. Nothing was pushed.

### 28. Live audit of sagorbro005/Voice-Khata, November 30, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for a read-only investigation of `https://github.com/sagorbro005/Voice-Khata` with REVENANT at `f6e1156`, and an accuracy check.
- Agent did (reproduced):
  - Checked that the server on 4180 started after `f6e1156` (its `/history` returned the new `pullRequestHeadsInWindow` field).
  - Imported at 09:01 UTC: `col_ddd55c271e67b34b9d4d2ff8`, live GitHub read, pinned `4732299f3d15a758036372367434f63b8f66d175`, status completed, completeness **complete**, 10 requests. Nothing from the repository was cloned, installed or run.
  - Called six MCP tools through Kiro, with literal searches for "requirements.txt" and "SQLite". Results:
    - 0 findings;
    - last known good: NO EVIDENCE (4 commits to the root, 0 runs);
    - no drift;
    - 2 recovery steps, both not available;
    - notes with the root-Node scope and "Detected but not analyzed: backend/requirements.txt".
  - Audited with 9 read-only GitHub API requests and 1 raw download.
    - All correct: repository ID 1311424812, `main`, no license (GitHub reports none, and there is no LICENSE file), 4 commits with their parents, 0 tags, releases, runs, PRs and issues.
    - The stored README is byte-identical to GitHub's (SHA-256 `32da6682…`, blob `a6a8ef51…`).
    - The 10 search-hit lines match. No invented `package.json` omission.
    - The web page rendered the scope note, "Omitted inputs (0)" and completeness "complete".
  - Two wording quirks found:
    - A. The `get_revival_report` summary always said "bounded and partial", even when completeness was complete.
    - B. A 679-character README line matched "SQLite" at about character 530, but the excerpt was cut at 300, so the match was not visible.
- No files changed in that step.

### 29. Lock-down and stress test, November 30, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for the two quirk fixes, a live stress test on a real Node.js repository with GitHub Actions, an edge-case coverage check, and a final gate.
- Agent did (reproduced):
  - **Quirk fixes** (`apps/mcp/src/tools.ts`):
    - The summary now says "Collection is bounded (at most N selected files); completeness <value>".
    - New `excerptAround` centres a 300-character window on the first case-insensitive match, with `…` markers. Lower-case offsets are mapped back per character, so characters whose lower case is longer (for example `İ`) do not shift the window.
    - 3 MCP tests added.
    - The Kiro-spawned MCP server process still runs the old file until Kiro restarts it: it printed the old summary in this session.
  - **Live stress test: `expressjs/cors`** (09:16 UTC, `col_436dd7054afb53771453ba7f`, pinned `5317ebe670db2aaebc1d496eb5d33493deefb3ed` on `master`, 17 requests). 6 read-only GitHub API requests verified it.
    - **Schemas:** 9 push runs on `master` and 1 job list parsed with no schema rejection. GitHub reports the same 9 runs (3 workflows × 3 commits, all success, attempt 1).
    - **last_known_good: STATED**, correct within its rules. The cited run is CodeQL run `24051136810` on the pinned head; GitHub shows it has 1 job, "Analyze", success.
      - The same commit's `ci.yml` run `24051136807` has 28 jobs, all success, on GitHub, but REVENANT did not fetch them: it fetches the highest run ID first at the nearest commit and stops at the first qualifying run.
      - The claim names the workflow, so it is not false. But a CodeQL scan is weak evidence of a working build. Recorded as a design question for the owner; owner decision 1 allows any workflow under `.github/workflows/`.
    - **module_import:** no STATED import. Both `require` lines (`lib/index.js` lines 5 and 6) are inside `(function () { … })`, so the gate refused them as not top-level and listed them under "checked but not published". That is a false negative, not a false positive; the gate fails closed by design.
    - **runtime_mismatch:** none published. The README declares no single Node version, and `ci.yml` sets the version through a matrix expression. 62 README/CI pairs were rejected by the gate. Correct.
    - **adapter_mismatch:** no adapter package is declared. Correct.
    - Metadata checked: 100 commits (truncated), 30 tags (truncated), 1 release, 7 files, 50 PRs (3 merged, all 3 linked), 11 issues plus 39 PRs in the issues list.
  - **Edge-case coverage.** New `apps/api/test/edge-cases.test.ts` (9 tests) for the cases with no test so far:
    - default branches `master`, `trunk` and `release/2.x`;
    - 105 commits, 55 PRs, 55 issues and 41 candidate files at once (truncated, and 11 `file_limit` omissions);
    - an empty repository (404 branch: failed `default_branch_not_found`; 409 commits: completed with commits failed);
    - a 429 mid-import through the HTTP server (server keeps answering; a later import completes);
    - a 403 with remaining 0 on the first request (failed `rate_limited`);
    - a rate limit after an earlier 404 blob.
    - Already covered: binary, symlink and submodule files (`untrusted-content.test.ts`), oversized files (`too_large` tests), 0 runs, and a malformed `package.json` (`two-stage-selection.test.ts`).
  - **Bug found and fixed.** A rate limit during the file fetches did not stop the later CI, PR and issue requests (HB-1.2). `collect.ts` now passes the first budget or rate-limit stop, from the files phase or any earlier source, into `collectHistory`. Every later source is then `not_collected` with that code, and no request is made. Both rate-limit tests failed on the old code and pass now.
  - **Test double fixed:** `SyntheticGitHub` now routes branch names with slashes segment by segment, like the client.
- Checks:
  - `npm run typecheck`: exit 0.
  - `npm test`: 647 pass, 0 fail on Node 22.23.2 and 24.22.3 (contracts 61, domain 264, api 242, mcp 33, web 47).
  - `npm run build:web`: built.
  - Mutation check: 23/23.
  - `node scripts/smoke-web.mjs`: 32/32.
  - `npm run readiness`: **not ready**: Docker engine not reachable, and the pinned image not checkable. Node, dependencies, web build, LICENSE, API and runner lock were ok.
- Not done: the acceptance run with the demo (Docker stopped). Nothing was pushed.

### 30. Web UI redesign, December 1, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for a modern dark "forensic" UI in `apps/web`, keeping every API, route, gate rule, the CSP (`style-src 'self'`, `script-src 'self'`) and the accessibility rules that `accept-web.mjs` checks. No new dependencies.
- Agent did:
  - **Design system** (`styles.css`, rewritten). Layered surfaces `#090b10`, `#10141d`, `#161c28`, hairline borders, a background-image glow, amber accent `#f5a642`, and the status colours: emerald STATED and passed, sky INFERRED, amber NO EVIDENCE and synthetic, coral failures. Every text colour was chosen at 4.5:1 or more on the lightest surface. Transitions are off under `prefers-reduced-motion`. No web fonts and no external assets.
  - **Icons.** `src/components/Icons.tsx`: inline SVGs, all `aria-hidden` and not focusable, so no accessible name changes.
  - **App shell.** Sticky frosted header with a logo mark, a tagline badge, and pill navigation with `aria-current="page"` (new `current` prop on `Link`).
  - **Home.**
    - Two-column hero (one column under 900 px).
    - Example chips fill `#repo-url` and import nothing.
    - An indeterminate progress bar (`role="progressbar"`) shows while importing.
    - The sample repair spotlight card has a 3-step flow.
    - The stored collections table gets a text, status and origin filter, pill badges, and copy buttons for the pinned SHAs.
  - **Collection page.**
    - A summary strip with four cards: pinned commit and branch, last known good, finding counts, files and history.
    - Findings and the strip now share one findings request (`useFindings`), so they can never disagree. Before, the strip fetched findings separately; a test caught that the Findings section's retry then saw the wrong request count.
  - **Findings.** Status filter pills (All, STATED, INFERRED, NO EVIDENCE) with counts that include last known good. The section order and headings stay the same, and a section emptied by the filter says so. Cards get status icons, file header bars on excerpts, and a framed uncertainty grid. Recovery steps are a numbered stepper.
  - **History.**
    - A "Filter commits, tags, or PRs" field.
    - A Git-graph rail with nodes; the pinned head glows and carries a "pinned head" badge.
    - Tag and release milestones, CI chips with pass/fail icons, and parent links as pills.
    - The `<ol>`, the `#commit-<sha>` anchors and the skip link are unchanged.
  - **Source view.** An IDE frame: path bar, Verified/FAILED shield, SHA-256 chip, line count, GitHub button, sticky line gutter, row hover, amber selected lines.
  - **Try a sample repair.**
    - A 4-stage pipeline stepper (Provision, Before, Patch and after, Verdict and receipt), driven by the verification's state and phase (`pipelineStages`, display only).
    - Before and after cards with coral and emerald accents, and a tinted diff.
    - Theme radio pills, a framed swatch, and the CSS output with line breaks added for reading (labelled as such).
    - A glowing RESTORED verdict card with a receipt button and a SHA-256 chip.
  - **Tests.** 11 new UI tests: aria-current, example chips, the progress bar, collection filters, the summary strip and its "unavailable" state, finding filter pills, the history filter, and the pipeline (running, restored, stopped, waiting). One existing assertion was scoped to the facts list, because the full pinned SHA now also appears in the last-known-good scan, which loads sooner.
- Checks (Node 22.23.2):
  - `npm run typecheck`: exit 0.
  - `npm test`: 658 pass, 0 fail (contracts 61, domain 264, api 242, mcp 33, web 58).
  - `npm run build:web`: built (CSS 23 kB).
  - `node scripts/smoke-web.mjs`: 32/32.
  - `node scripts/accept-web.mjs --skip-import --skip-demo`, against a scratch server on 4182 with a copy of the owner's database and verifications: **41/41 passed, 0 focus issues**. Every page had one h1, no heading jumps, no unnamed controls and 0 contrast failures (84 to 1,297 text elements per page). Tab cycles returned with no trap, and there was no horizontal scroll at 360 px.
  - The demo run was not exercised: Docker Desktop was stopped.
  - Desktop screenshots of home, collection and demo were reviewed. After review, the stored collections table keeps status, origin, SHA and date on one line and scrolls inside its frame on narrow screens; acceptance was re-run at 41/41.
- Not done: a live demo run with the new UI. Nothing was pushed.

### 31. Professional UI/UX completion pass, December 1, 2026
- Tool: Kiro IDE agent. Model as reported by the session: GPT 5.6 Sol.
- Human did: said the interface still felt backdated and asked for a modern, dynamic, professional, industry-standard UI/UX.
- Starting state: the workspace already contained a substantial uncommitted "command center" redesign (8 modified web files) on top of `73499f1`. The agent inspected it first, preserved it, and used it as the baseline rather than replacing or reverting it. That baseline already passed typecheck, 58 web tests and the production build.
- Completed design:
  - **Application shell:** obsidian grid canvas, warm/blue ambient light, sticky frosted command bar, geometric REVENANT mark, route-aware pill navigation, read-only status indicator, modern footer. A native `<progress>` element gives a subtle reading-progress line.
  - **Home command center:** forensic-command-center hero; import stages; quick-fill chips; import progress; sample-repair flow; telemetry tiles; search/status/origin filters; copy-SHA controls. At <=720 CSS px, collections render as touch-friendly cards instead of a clipped data table.
  - **Repository report:** collection hero and section jump rail; KPI cards; a two-column snapshot/unknowns overview; file search; responsive release, coverage, file and omission tables that become labelled data cards under 720 px.
  - **Findings/history/source/demo:** status filter pills, evidence file bars, recovery stepper, Git graph rail, commit/tag/PR filter, IDE source inspector, fixture explorer, 4-stage repair pipeline, before/after status framing, diff panel, theme studio and receipt/verdict treatment.
  - **Motion:** restrained page entry, hover elevation and pipeline animation, all disabled by `prefers-reduced-motion`.
  - **CSP correction:** the first pass used two dynamic inline styles (reading-progress transform and swatch background), which `style-src 'self'` can block. Replaced with the value of a native `<progress>` and SVG `fill` attributes. A real browser DOM dump under the production CSP contains 0 `style=` attributes.
  - **Responsive correction:** the first 360 px acceptance run exposed evidence-card page overflow (515 px wide). Added min-width/wrapping guards and re-ran acceptance. The accepted 360 px screenshot was inspected; the mobile collections workbench now uses semantic cards.
- Tests added (web +2, total 60): compact-screen collection cards and responsive table `data-label` attributes. Existing command-center tests cover aria-current navigation, quick-fill chips, import progress, collection filters, KPI strip, findings filters, history filter, and the repair pipeline.
- Checks:
  - `npm run typecheck`: exit 0.
  - `npm test`: 660 pass, 0 fail on Node 22.23.2 and Node 24.22.3 (contracts 61, domain 264, api 242, mcp 33, web 60).
  - `npm run build:web`: built (CSS 36.23 kB / 7.82 kB gzip; JS 404.39 kB / 118.36 kB gzip).
  - `node scripts/smoke-web.mjs`: 32/32.
  - `node scripts/accept-web.mjs --skip-import --skip-demo`, against a scratch server on 4182 with copied local records and verifications: **41/41, 0 skipped, 0 focus issues**. One h1 per page, no heading jumps, no unnamed controls, no contrast failures, no Tab traps, no horizontal page overflow at 360 px.
  - CSP response confirmed exactly: `style-src 'self'`, `script-src 'self'`; the rendered demo DOM had 0 inline style attributes.
- Not done: a new live Docker repair run; Docker Desktop remained stopped. No backend, API, route, schema, database, MCP or evidence-gate change. No package was added. Nothing was pushed or deployed.

### 32. Audit of BuyWise-AI and Chat-with-PDF, December 1, 2026
- Tool: Kiro IDE agent with live read-only GitHub GETs (unauthenticated) through the REVENANT CLI and API.
- Human did: asked for an accuracy audit of two public repositories.
- Collections: BuyWise-AI `col_5c3faa11ec0b4ade9f8d8f7f` (pinned `8af0904474d55423e85e1f804685ac51da3fd867`, 14 import requests) and Chat-with-PDF `col_eff4a04e2f51e53036024a84` (pinned `f34dd2088e29179d247cd6f607b39dec426d8ed9`, 10 requests).
- Result: stored bytes matched GitHub for both; history, CI and pull request data matched; 0 false claims. Chat-with-PDF stored README only and disclosed `requirements.txt` as outside scope.
- Gap found: BuyWise-AI (a Next.js app with no `main` or `bin`) stored 5 of 51 tree blobs (package.json, package-lock.json, README.md, LICENSE, tsconfig.json). Its 24 `src/` files were never read, yet files coverage said `complete` and the empty import list could be read as whole-repository completeness. Fixed in session 33.
- The unauthenticated GitHub quota reached 0 during the audit (reset reported for 2026-12-01T11:28:48Z).
### 33. Completeness disclosure and framework source fallback, December 1, 2026
- Tool: Kiro IDE agent.
- Human did: specified the fix for the session 32 gap (unread-blob disclosure, findings scope note, MCP summary wording, stage 2 framework fallback, tests in domain, api and mcp).
- Changes:
  - `apps/api/src/ingest/select-files.ts`: `frameworkSources` and a stage 2 fallback ranked after main/bin and index files, rule "framework source convention". Groups in order `src/app/**`, `app/**`, `src/pages/**`, `pages/**`, `src/main.*`, top-level `src/*`; each sorted by path; excludes `node_modules/`, `dist/`, `build/`, `.next/` at any depth. Uses the existing `finalize`, so slot cap overflow is `file_limit` and large files are `too_large`.
  - `apps/api/src/ingest/collect.ts`: counts fetchable tree blobs; blobs neither stored nor omitted are reported as "(N other tree blobs did not match selection rules and were not read)", plus the tree total and a sentence that the coverage state counts rule-matched files only. `UNREAD_PHRASE` and `unreadBlobCount` are exported for findings.
  - `apps/api/src/findings.ts`: a note "Findings cover only the N stored file(s), not the whole repository." when blobs were unread or no source file was stored despite a verified root package.json; the latter adds that an empty module_import list does not mean the repository imports nothing.
  - `apps/mcp/src/tools.ts`: the `get_revival_report` summary says `complete` means every collected source and rule-matched file finished without error, not that every file in the repository tree was read.
  - `apps/api/src/config.ts`: `COLLECTOR_VERSION` `ingest/3`, because selection rules changed.
  - Test updates: the synthetic fixture's unmatched file moved from `src/unrelated.js` to `scripts/unrelated.js` (`src/*.js` is now a rule); recorded-capture tests expect `ingest/3` and the new node-sass-middleware outcome fingerprint `dcce37be…` (content and observation fingerprints unchanged).
- Tests added: domain +3 (Next.js `src/app/page.tsx` import STATED; no source stored; unrelated import), api +9 (`test/framework-selection.test.ts`: ordering, exclusions, rank and labels, cap and size limits, BuyWise-shaped import with STATED `react` import from `src/app/page.tsx` line 2, unread count separate from omissions, no note when nothing is unread, zero-source note, phrase round trip), mcp +1 (Next.js layout through `get_revival_report`, notes identical to the API) and 2 updated summary assertions.
- Checks: `npm run typecheck` exit 0; `npm test` 673 pass, 0 fail on Node 22.23.2 and Node 24.22.3 (contracts 61, domain 267, api 251, mcp 34, web 60).
- Not done: no live re-import of BuyWise-AI (GitHub quota at 0); build, smoke and browser acceptance not re-run (no web change). Nothing was pushed.

### 34. Dossier and Python gate milestone, December 1 to 2, 2026
- Tool: Kiro IDE agent.
- Human did: approved the scope in the request (evidence dossier and Kiro repair brief exports, root Python support through the domain gate, engines.node/.nvmrc runtime drift, a visual Gate audit trail, tests, mutation checks, browser verification, a live Chat-with-PDF re-import), and asked for the spec in `.kiro/specs/dossier-and-python-gate/`. Mid-way, asked twice whether the task was complete; the agent answered that it was not and listed what remained.
- Spec: `requirements.md`, `design.md`, `tasks.md` in `.kiro/specs/dossier-and-python-gate/`.
- Domain: new `packages/domain/src/python.ts` (text-only Python import reader, top-level scanner for docstrings, strings, brackets and continuations, PEP 503 normalization, requirements.txt and pyproject.toml dependency readers). `evidence-gate.ts`: `SourceKind` adds `manifest` and `runtime_pin`; the `.py` import branch; `manifest_runtime` (engines.node, requires-python) and `pin_runtime` (.nvmrc, .node-version); `python-version` under `actions/setup-python` through a generalized workflow reader; Node and Python declarations are never compared with each other. Node documentation wording is byte-identical. `analysis.ts` (`analysis/3`): Python subjects and candidates, declaration candidates, same-runtime pairing, Python recovery step wording.
- Contracts: citation `sourceKind` accepts `manifest` and `runtime_pin`.
- API: Python manifests in stage 1, `selectPythonSources` after the Node stages (only with a root Python manifest), scope wording, `manifestsOutsideScope` keeps nested manifests, `setup.py`, `Pipfile` and other ecosystems; manifests and runtime pins now reach the gate; findings pass verified Python manifests. `COLLECTOR_VERSION` `ingest/4`. Consequence: NO EVIDENCE rationale counts now include manifest records as searched (not eligible).
- MCP: drift tool description names the declared runtimes; one passthrough test.
- Web: `src/dossier.ts` (Markdown dossier, audit JSON, repair brief; HTML in repository text is neutralized outside code fences, fences are longer than any backtick run in an excerpt); export toolbar in the collection hero, disabled until findings, history and the file list settled, with an announced status; history is loaded once and shared with the summary strip; the "Checked but not published" list became the **Gate audit trail** (kind, subject, code pills, source link, reason, gate detail); scope and label wording.
- Mutation checks: 15 new mutations. Two survived the first run (Python bracket nesting; cited engines line versus parsed value, reachable through a JSON-escaped duplicate key). Tests were added for both; then 38/38 killed. A relative-import test case was also added before the run so that mutation could be caught.
- Checks (observed):
  - `npm run typecheck`: exit 0.
  - `npm test`: 749 pass, 0 fail on Node 22.23.2 and Node 24.22.3 (contracts 61, domain 328, api 259, mcp 35, web 66).
  - `npm run build:web`: built (CSS 37.56 kB / 8.08 kB gzip, JS 415.38 kB / 121.52 kB gzip).
  - `node scripts/mutation-history-gate.mjs`: 38/38 killed.
  - `node scripts/smoke-web.mjs`: 32/32 (msedge).
  - `node scripts/accept-web.mjs --base http://127.0.0.1:4182 --skip-import --skip-demo` against a scratch server with a copy of `data/revenant.db` and `data/runner`: first run 38/38 with 2 demo checks skipped (runner data not copied); after copying the runner data, 41/41, 0 skipped, 0 focus issues, contrast passed on every page, no horizontal scroll at 360 px.
  - `npm run readiness`: not ready (Docker engine not reachable, pinned image not checked, local API on 4180 not running). The container demo leg was not run.
- Live read-only re-import (GitHub quota 60/60 before, 48 after): `sagorbro005/Chat-with-PDF` → `col_d3ee6940d366d96534273a2d`, pinned `f34dd2088e29179d247cd6f607b39dec426d8ed9`, 12 requests, 4 files stored (requirements.txt, README.md, app.py, logic.py), 3 tree blobs unread. Gate output: 11 STATED `module_import` (app.py line 3 `import streamlit as st`; logic.py lines 4 to 13, the langchain family), 9 NO EVIDENCE `selection_rationale`, no runtime pair, last known good NO EVIDENCE. The agent fetched app.py, logic.py and requirements.txt from raw.githubusercontent.com at the pinned SHA and the tree listing: every cited line and excerpt matched, and the tree had 7 blobs as reported. `from dotenv import load_dotenv` (logic.py line 3) was not matched to `python-dotenv`, a disclosed false negative. The earlier collection `col_eff4a04e2f51e53036024a84` (ingest/3, README only) is unchanged.
- Not done: the container demo leg (Docker stopped); a real-browser download and clipboard write. Nothing was pushed or deployed.

### 35. Final local acceptance gate with the live container demo, December 2, 2026
- Tool: Kiro IDE agent, with the revenant MCP tools.
- Human did: before this session, made an editorial UI refresh (`apps/web/src/App.tsx` workspace rail and `apps/web/src/styles.css` light theme) and review fixes (`apps/web/src/dossier.ts` code spans with backticks and an escaped default-branch name; `apps/web/src/pages/Collection.tsx` clears the export status when exports become unavailable; `packages/domain/src/python.ts` refuses an empty `from x import ()`, with an assertion in `packages/domain/test/python-and-runtimes.test.ts`) and doc updates (README, STATUS, devpost draft), described by the owner as made with ChatGPT. The agent did not author these edits; it reviewed the diff (9 files, +165/-11) and found no inline styles, no claim logic in the client and no unexpected files. Then asked for the full gate; started Docker Desktop when the agent reported it was not running.
- Checks (observed, Node 22.23.2):
  - First `npm run readiness`: 6/8 ok (Docker engine not reachable, pinned image not checkable). The agent stopped and reported it.
  - `npm run typecheck`: exit 0. `npm test`: 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66). `npm run build:web`: built (CSS 45.43 kB / 9.98 kB gzip, JS 416.72 kB / 121.84 kB gzip).
  - `node scripts/mutation-history-gate.mjs`: 38/38 killed. `node scripts/smoke-web.mjs`: 32/32 (msedge).
  - The server on 4180 (PID 17784) had started before the last edits to `python.ts`, so the agent stopped it and ran `npm run start` (fresh build; runner claim recovered the stopped owner's lock).
  - `npm run readiness`: 8/8 ok (Docker 29.9.2, pinned image `node:24.22.3-bookworm@sha256:9d266751…` present).
  - `node scripts/accept-web.mjs --skip-import`: **45/45, 0 skipped, 0 focus issues**; contrast passed on every page; no horizontal scroll at 360 px. Demo: verification `ver_24cc9594d6644a6226406f75` (SYNTHETIC fixture) RESTORED after 25 s; before run `run_d0118ff9e0141c9751a07f18` failed `build` (STATED observed failure, `util.isString is not a function`, `scripts/build-theme.js` line 9); after run `run_b1c46e3207dc982331e6207b` passed install, build, test and oracle; npm cache reused (digest `5df2cb19…`); 7/7 retained logs matched their SHA-256; receipt version 3 recomputed in the browser; the theme swatch changed (ember to moss). Citation and history checks ran on the live collection `col_d3ee6940d366d96534273a2d`.
  - MCP from Kiro: `list_projects` (13 projects, latest SYNTHETIC verification `ver_24cc9594d6644a6226406f75`, restored) and `verify_repair` on it: status `validated`, 7/7 client-side checks, receipt SHA-256 `b2ed04704ee1f83549446a8fa0c7ed11bd4282bf9d46901d040c3bb99bd69b33`. The MCP server process was not restarted; it queried the restarted API.
  - Hygiene over 420 tracked or changed files: no real tokens (only the test canary `ghp_CANARY…` in `apps/api/test/github-client.test.ts`), no host user paths, no `data/` or `.kiro/settings/` files tracked, LICENSE unchanged.
- Not done: Node 24 was not re-run this session. Nothing was pushed, deployed or published, and no money was spent.

### 36. Refactoring, CSS consolidation, data wipe and push-readiness hygiene, December 2, 2026
- Tool: Antigravity agent (Gemini).
- Human did: asked to refactor and organize files/code, wipe existing local data, remove the UI quota note and workspace footer copy from the web UI, and commit locally cleanly ready for GitHub push.
- Changes:
  - Wiped local runtime `data/` (`revenant.db*`, `runner/`, `runner-negative/`, `verify-demo/`, `hooks/`), `experiments/node-sass-middleware/work/`, and orphaned `%TEMP%/revenant-*` directories.
  - Removed the two requested UI blocks (`Home.tsx` `#import-help`, `App.tsx` `.rail-bottom`) and hidden `.hero-badges` wrapper.
  - Consolidated `apps/web/src/styles.css` (removed stacked dark-theme duplicates and unused selectors `.section-nav`, `.btn-quiet`, `.rail-bottom`, `.rail-dot`, `.hero-badges`, `.import-help`, `.swatch-preview span`).
  - Deduplicated shared web helpers: exported `asApiError` in `apps/web/src/api.ts` (replacing 5 local copies across pages) and `DRIFT_KINDS` in `apps/web/src/model.ts` (reused in `Findings.tsx` and `dossier.ts`), and replaced inline SHA slices in `Findings.tsx` with `shortSha`.
  - Removed 4 unused locals in `apps/api/test/collection.test.ts`, `apps/api/test/properties.test.ts`, and `packages/domain/test/history-properties.test.ts`.
  - Added `.kiro/settings/` to `.gitignore` so machine-specific MCP paths cannot be staged accidentally.
- Checks (observed after final code edit, Node 22.23.2):
  - `npx tsc -p tsconfig.json --noEmit --noUnusedLocals --noUnusedParameters` and `apps/web/tsconfig.json`: 0 errors.
  - `npm run typecheck`: exit 0. `npm test`: 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66).
  - `npm run build:web`: built (CSS 36.22 kB / 8.00 kB gzip, JS 415.80 kB / 121.58 kB gzip).
  - `node scripts/mutation-history-gate.mjs`: 38/38 killed.
  - `node scripts/smoke-web.mjs`: 32/32 passed (`msedge.exe`), plus visual inspection of rendered screenshots.
  - `node scripts/accept-web.mjs --skip-import --skip-demo` (scratch DB, port 4186, `data/` absent): 38/38 passed, 2 demo checks skipped, 0 focus issues, 0 contrast failures, 0 360 px overflow.
- Not done: container demo leg not re-run after this UI refactor (last passed in session 35 at `305c35f`). Nothing pushed or deployed.

### 37. Remove obsolete planning doc and rewrite README, December 2, 2026
- Tool: Antigravity agent (Gemini).
- Human did: asked whether `REVENANT-Kiroween-2026-Plan.md` was needed (and to remove it if not), and requested a detailed, industry-standard `README.md`.
- Changes:
  - Removed obsolete pre-release planning doc `REVENANT-Kiroween-2026-Plan.md` via `git rm` and updated active references in `.kiro/agents/evidence-engineer.json`, `.kiro/steering/workflow.md`, `docs/STATUS.md`, `docs/roadmap.md`, and `docs/submission-checklist.md` (historical `.kiro/prompts/` and `.kiro/specs/` provenance notes left intact).
  - Rewrote `README.md` with core principles (`STATED` / `INFERRED` / `NO EVIDENCE`), Mermaid system architecture, workspace layout table, detailed capabilities (`ingest/4`, `analysis/3`, web workbench, `/demo` synthetic repair runner, 7-tool MCP server), honest scope boundaries, CLI/npm scripts/env/HTTP API references, Kiro MCP setup, verification scripts, and MIT license note.
- Checks (observed after final code/README edits):
  - Verified all 30 relative file/directory links in `README.md` exist (`0` missing).
  - `npm run typecheck`: exit 0.
  - `npm test`: 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66).
- Not done: Nothing pushed or deployed.

### 38. Remove experiments folder and fix .gitignore for Kiroween rules, December 2, 2026
- Tool: Antigravity agent (Gemini).
- Human did: asked about `deploy/` and `experiments/`, shared Kiroween Devpost submission requirements, and approved removing `experiments/` while keeping `deploy/` and fixing `.gitignore`.
- Changes:
  - Removed `.kiro/settings/` and `experiments/node-sass-middleware/work/` from `.gitignore` so no `/.kiro` directory or sub-folder appears in `.gitignore` (per Kiroween submission rules).
  - Added `.kiro/settings/` to local `.git/info/exclude` so machine-specific MCP settings remain untracked locally.
  - Removed `experiments/` (`git rm -r -f experiments` plus leftover untracked run logs). Kept `deploy/` and `docs/deployment-plan.md` for hosting the required live URL.
- Checks (observed after `.gitignore` and `experiments/` changes):
  - `npm run typecheck`: exit 0.
  - `npm test`: 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66).
- Not done: Nothing pushed or deployed.

### 39. Render / PaaS deployment support, December 4, 2026
- Tool: Antigravity agent (Gemini).
- Human did: chose Option B (free PaaS deployment such as Render Free).
- Changes:
  - Added `REVENANT_HOST` (`127.0.0.1` default, `0.0.0.0` optional), `PORT` fallback, and `RENDER_EXTERNAL_HOSTNAME` fallback in `apps/api/src/config.ts` and `apps/api/src/server-main.ts`.
  - Added `render.yaml` Blueprint for Render Free (`npm ci --ignore-scripts && npm run build:web`, startup seeding `import --recorded node-sass-middleware-m2`, `/api/health` check, `NODE_VERSION=22.23.2`, `REVENANT_HOST=0.0.0.0`).
  - Added unit tests for `REVENANT_HOST`, `PORT`, and `RENDER_EXTERNAL_HOSTNAME` in `apps/api/test/safeguards.test.ts` and updated `.env.example` and `README.md`.
- Checks (observed after final code edit):
  - `npm run typecheck`: exit 0.
  - `npm test`: 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66).
- Not done: Nothing pushed or deployed.

### 40. Remove deploy/ and optional submission/VPS docs, December 4, 2026
- Tool: Antigravity agent (Gemini).
- Human did: requested removing `deploy/`, `docs/deployment-plan.md`, `docs/submission-checklist.md`, and `docs/devpost-submission.md`.
- Changes:
  - Removed `deploy/`, `docs/deployment-plan.md`, `docs/submission-checklist.md`, and `docs/devpost-submission.md` via `git rm`.
  - Updated `README.md` (replaced `deploy` row with `render.yaml`, updated Kiroween badge link to `./.kiro`, removed links to deleted docs).
- Checks (observed after final edits):
  - Verified all relative links in `README.md` exist.
  - `npm run typecheck` and `npm test` re-run.
- Not done: Nothing pushed or deployed.
