# REVENANT status

Last updated: December 4, 2026, after removing `deploy/`, `docs/deployment-plan.md`, `docs/submission-checklist.md`, and `docs/devpost-submission.md` (build log session 40). Nothing is pushed or deployed.

## Resume in a fresh chat

1. Read `.kiro/steering/*.md` (loaded automatically in Kiro), then this file, then `docs/roadmap.md` (section "Current plan").
2. Done:
   - milestone 1 (ingestion) and milestone 1.5 (feasibility; final no-go for `sass/node-sass-middleware`);
   - deliverable A (browser interface), B (findings and recovery steps) and C (controlled repair demo on the labelled synthetic fixture), with their review fixes;
   - the acceptance pass over A to C.
3. **Milestone 6, the MCP server, is built and tested locally** (`apps/mcp`, `.kiro/specs/mcp-server/`), including the `verify_repair` reconciliation fix. **Kiro itself called all 7 tools on November 29** (task 9, `docs/build-log.md` session 22), after the owner configured the server in Kiro.
4. **Local deployment preparation is done; nothing is deployed** (`docs/deployment-plan.md`, `deploy/`):
   - rate limits, the public-host setting and storage bounds with cleanup are built;
   - each runner data directory has one owner: a lock with a heartbeat, and recovery only of demonstrably abandoned work;
   - run outputs are copied within a streamed extraction budget;
   - the verification scripts use their own data directories (`--data-dir`);
   - the runner limit probes pass 21/21 and the storage checks 8/8 on Docker Desktop;
   - the container `/home/node` volume still has no quota (a separate, documented limitation);
   - the deployment platform (Linux, rootless Docker) is **not verified**, because it is not provisioned.

   Added November 29:
   - two Kiro hooks in `.kiro/hooks/`. The domain-test hook was observed firing in Kiro on agent saves; the PreTaskExec readiness hook has not been observed firing yet;
   - the root MIT `LICENSE`, Copyright (c) 2026 Shahadat Sagor, with the holder confirmed by the owner. GitHub's license detection is not verified, because the repository is not public;
   - a fix for the readiness report, which hung when stdin stayed open with no EOF. It now reads stdin asynchronously with a 500 ms limit, and `npm run readiness` passes `--manual` and skips stdin. Measured with stdin held open: `npm run readiness` exits 0 in about 2.2 s (it was killed at the 15 s guard before the fix);
   - property-based tests (fast-check 4.11.0) for the five core invariants.

   Still pending, explicitly:
   - the official-rules check;
   - every approval for spending or publishing (`docs/submission-checklist.md`).

   Nothing has been published, deployed or paid for.
5. **Milestone 2 is implemented** (`.kiro/specs/history-and-baseline/`, all tasks ticked with results):
   - bounded read-only collection of workflow runs, job details of candidate runs, pull requests and issues;
   - the gate's `last_known_good` (STATED within the scanned history, or a bounded NO EVIDENCE) and `adapter_mismatch` (INFERRED) rules;
   - `GET /api/collections/:id/history`, the two MCP tools returning the gate's output verbatim, and the web lead sections and history timeline;
   - one approved live capture, `fixtures/github-recorded/node-sass-middleware-m2` (15 GET requests). GitHub listed no push runs for that repository, so its last known good is NO EVIDENCE.
6. Implementation plan and architectural departures from the original blueprint: `docs/roadmap.md`.

## Current status

| Component | State |
|---|---|
| Evidence gate (`packages/domain`) | Works. Changes since the baseline, all recorded in `.kiro/specs/findings/tasks.md`: `REQUIRE_LINE` accepts `var x = require('m'),`; require lines need an established `require` identity; documentation runtime lines must be Markdown prose; CI runtime lines must be a setup-node `node-version` input in a GitHub workflow. All checks fail closed. The 38 original tests are unchanged. |
| Read-only GitHub ingestion, SQLite, CLI, local API (`apps/api`) | Works against live GitHub (within the rate limit), two recorded captures and synthetic data. Collector `ingest/4` (stage 2 adds a framework source fallback; root `requirements.txt`, `pyproject.toml` and top-level Python modules are selected when a root Python manifest exists; the files coverage note counts tree blobs no rule matched) also reads one page of push workflow runs on the default branch, job details of up to 8 candidate runs, one page of pull requests and one page of issues, after every existing source. CI runs are stored as `ci_run` records in their own table (`collection_ci_runs`), not in `source_records`. `GET /api/collections/:id/history` serves the first-parent chain. Running imports have an owner (process ID, host, heartbeat). Recovery interrupts only abandoned imports. |
| Browser interface (`apps/web`) | Works: import, collections, collection page with "Not known", source view with line ranges, and a labelled demo entry. The file list shows loading, error and retry states. Findings lead with **Last known good** and **Drift**; **Project history** is a keyboard-accessible timeline of the first-parent chain with a skip link. |
| Findings and recovery steps | Work. Findings are published only by the evidence gate (STATED, INFERRED, NO EVIDENCE). Each citation opens its exact lines (a CI run citation opens the GitHub Actions run). Rejected candidates are listed in the Gate audit trail. Steps are proposed and never executed. Analyzer `analysis/3` adds `last_known_good`, `adapter_mismatch` (Sass compilers and SQL drivers), root Python `module_import`, and declared runtime drift (`engines.node`, `.nvmrc`/`.node-version`, `requires-python`). |
| Controlled repair demo ("Try a sample repair" in the UI, route `/demo`) | Works. **Run sample repair** runs real offline containers on the pinned Node 24.22.3 image: the unmodified fixture fails its build (`util.isString is not a function`), the gate publishes the measured failure, the reviewed patch is applied to a clean copy, the same checks pass, and a receipt is produced. Labelled SYNTHETIC throughout. Run artifacts and check results are validated fail-closed. Each step's retained log bytes are kept and served at their advertised digest (capped logs are labelled). |
| Isolated runner | Wired into the app for the demo fixture only (`apps/api/src/runner/`). It is a local controller on Docker Desktop, not a separate hosted worker. |
| MCP server (`apps/mcp`) | Works locally over stdio against the running API. It has 7 read-only tools: report, evidence search, recovery plan, project list, and `verify_repair`. `verify_repair` retrieves a verification and re-checks it: receipt hash; records reconciled with the receipt; log digests and command headers; identity recomputed; verdict re-derived. It never runs anything. `check_project_drift` and `get_last_known_good_state` return the gate's drift findings and last-known-good result from the findings response, verbatim. Calls from an external stdio MCP client were recorded. **Called from Kiro itself on November 29: all 7 tools, results in `docs/build-log.md` session 22.** |
| Deployment safeguards | Built and tested locally:<br>- per-client and global rate limits on the two POST endpoints;<br>- `REVENANT_PUBLIC_HOST` and loopback proxy trust;<br>- storage bounds for imports, verifications and logs, and the npm cache;<br>- run outputs copied within a streamed extraction budget, with entry validation;<br>- free disk checked first, as a precondition (not a quota);<br>- one controller per runner data directory (lock and heartbeat);<br>- failed-run cleanup only of a demonstrably abandoned owner's work (work directories, and containers and volumes labelled with this directory and the old owner);<br>- resource-limit events (OOM kill, process limit) treated as setup failures.<br>Deployment files are in `deploy/`. **Not deployed.** The limit probes have not been run on the deployment platform. |
| CI/issue/PR history, drift, last known good | Implemented in milestone 2, within fixed bounds. Drift compares records at the pinned commit only (documentation against CI runtime, documentation against imported adapter); changes across history are not analysed. Last known good is what GitHub recorded for a run; REVENANT does not run historical revisions. |

## How to try it

```sh
npm ci --ignore-scripts                                       # once
npm run revenant -- import --recorded node-sass-middleware    # optional: offline sample, no GitHub quota
npm run revenant -- import --recorded node-sass-middleware-m2 # optional: the milestone 2 capture (runs, PRs, issues)
npm run start                                                 # builds the UI, serves UI + API on http://127.0.0.1:4180
```

| What you can click | What you should see | Real or synthetic |
|---|---|---|
| Home: enter a public GitHub URL, then **Import repository** | Progress, then the collection page. An invalid URL is rejected before any request. GitHub errors show their code. | Real read-only GitHub requests (60 per hour without a token) |
| Home: **Stored collections** | Each collection with its status, data origin and pinned commit | Real stored data |
| Collection page | GitHub-reported facts, pinned SHA, "Repair input: No", **Not known**, nine coverage rows (for the ingest/1 capture, CI runs, CI job details, pull requests and issues are "Not in this capture"), files, omissions, tags and releases, provenance | Real stored data |
| Collection page: **Findings** | Gate findings with a text status, the exact cited lines (click to open them), INFERRED limits, NO EVIDENCE search scope, "Checked but not published", ordered recovery steps | Real analysis of stored records. For the recorded capture: STATED import at `middleware.js` line 3, NO EVIDENCE for the reason node-sass was chosen. |
| Collection page: **Last known good** and **Drift** | Last known good first: a STATED run with links to the GitHub run and its jobs, or NO EVIDENCE with the scanned chain, the runs examined, each rejected run and the coverage. Then drift findings, or "no drift finding ... not proof that no drift exists" | Real analysis of stored records. Both recorded captures: NO EVIDENCE (no runs listed) and no drift finding. |
| Collection page: **Project history** | The first-parent chain from the pinned head, newest first: commit links, dates labelled as context, parents as in-page links or "outside the collected window", tags and releases as milestones, CI results as text, merged PRs. "Skip project history" jumps past it. Other collected commits are listed separately. | Real stored data. Import `node-sass-middleware-m2` to see 38 chain commits and 32 merged PR links. |
| A file under **Stored source files** | Stored bytes with line numbers, "Verified" integrity, digests and a GitHub link at the pinned commit. Click a line number, shift-click another; the URL keeps the range. | Real stored bytes |
| **Try a sample repair** (`/demo`) | SYNTHETIC FIXTURE badge with the plain explanation, fixture files, gate findings, **Run sample repair** (about 10 to 20 seconds once the cache exists), before failure with its log and gate observation, patch preview with digest, after pass, theme selector with swatch, verdict, receipt download | Real container runs on a labelled SYNTHETIC fixture. Needs Docker Desktop running and the pinned image present. |

Other commands: `npm run readiness` (read-only demo readiness report; always exits 0 and never waits on stdin; the PreTaskExec hook runs the same script and reads its event with a 500 ms limit), `npm test`, `npm run typecheck`, `node scripts/smoke-web.mjs` (real browser, needs Edge or Chrome and a built UI), `node scripts/accept-web.mjs [--skip-import] [--skip-demo]` (keyboard-only acceptance against a running server; without the skip flags it does a live import and real container runs), `npm run revenant -- list | show <id> | import <url> | rate-limit`.

If another process is already importing the same repository, `import` waits up to 120 seconds without changing anything, then exits with code 3 and the owner's process ID.

## Current verification (November 23, 2026, after the verification-integrity fixes; milestone 2 rows added November 29)

**Code cleanup and UI polish pass, December 2, 2026 (session 36):** Node 22.23.2. Wiped `data/` and `experiments/node-sass-middleware/work/`; removed UI quota notice (`Home.tsx`) and local-workspace sidebar footer (`App.tsx`); consolidated `apps/web/src/styles.css`; deduplicated `asApiError` (`api.ts`), `DRIFT_KINDS` (`model.ts`), and `shortSha` usage (`Findings.tsx`); removed 4 unused test locals; ignored `.kiro/settings/` in `.gitignore`. Checks after final edit: `tsc --noEmit --noUnusedLocals --noUnusedParameters` exit 0 on both configs; `npm run typecheck` exit 0; `npm test` 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66); `build:web` ok (CSS 36.22 kB, JS 415.80 kB); `mutation-history-gate.mjs` 38/38 killed; `smoke-web.mjs` 32/32; `accept-web.mjs --skip-import --skip-demo` (scratch DB, port 4186) 38/38, 2 demo checks skipped, 0 focus issues, 0 contrast failures, 0 360 px overflow. Live container demo leg not re-run after this UI refactor (last passed at `305c35f`, session 35).
**Final local acceptance gate, December 2, 2026 (session 35):** Node 22.23.2. `npm run typecheck` exit 0; `npm test` 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66); `build:web` ok (CSS 45.43 kB, JS 416.72 kB); mutation script 38/38 killed; smoke 32/32; server on 4180 restarted with `npm run start`; `npm run readiness` 8/8 ok (Docker 29.9.2, pinned image present); `node scripts/accept-web.mjs --skip-import` 45/45, 0 skipped, 0 focus issues, contrast passed on every page, no horizontal scroll at 360 px, demo verdict RESTORED for `ver_24cc9594d6644a6226406f75` (SYNTHETIC fixture, 25 s, 7/7 logs matched their SHA-256, receipt v3 recomputed, swatch changed). MCP from Kiro: `list_projects` and `verify_repair` (`validated`, 7/7). Hygiene: no real secrets (only the test canary), no host user paths, `data/` ignored, `.kiro/settings/` untracked, LICENSE unchanged. Node 24 not re-run in this session.
**Dossier and Python gate, December 2, 2026 (session 34):** typecheck exit 0; `npm test` 749 pass, 0 fail on Node 22.23.2 and 24.22.3 (contracts 61, domain 328, api 259, mcp 35, web 66); `build:web` ok; mutation script 38/38 killed; smoke 32/32; `accept-web.mjs --skip-import --skip-demo` on a scratch server (port 4182, copied database and runner data) 41/41, 0 skipped, 0 focus issues, 0 contrast failures, no 360 px overflow; `npm run readiness`: not ready (Docker engine not reachable, local API not running). Container demo leg not run (Docker stopped). Live read-only re-import of `sagorbro005/Chat-with-PDF` (`col_d3ee6940d366d96534273a2d`): 11 STATED Python imports, each matched by hand against GitHub.
**Completeness disclosure and framework fallback, December 1, 2026 (session 33):** typecheck exit 0; `npm test` 673 pass, 0 fail on Node 22.23.2 and 24.22.3 (contracts 61, domain 267, api 251, mcp 34, web 60). Content fingerprints of both recorded captures are unchanged; the node-sass-middleware outcome fingerprint changed only because it includes the collector version. Not re-run: build, smoke, browser acceptance, live import (GitHub quota was 0 until about 11:28 UTC).
**Professional UI completion gate, December 1, 2026:** typecheck 0; `npm test` 660 pass on Node 22.23.2 and 24.22.3 (web 60); build ok; smoke 32/32; browser acceptance 41/41, 0 focus issues, 0 contrast failures, no heading jumps, no Tab traps and no 360 px overflow. Production CSP confirmed (`style-src 'self'`, `script-src 'self'`); rendered demo DOM had 0 inline style attributes. Demo execution not re-run (Docker stopped).

**UI redesign gate, December 1, 2026:** typecheck exit 0; `npm test` 658 pass, 0 fail (web 58); build ok; smoke 32/32; `accept-web.mjs --skip-import --skip-demo` 41/41, 0 focus issues, 0 contrast failures, no heading jumps, no keyboard traps, no 360 px overflow. Demo leg not run (Docker stopped).

**Code-freeze gate, November 30, 2026, 09:25 to 09:29 UTC:**

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test`, Node 22.23.2 and 24.22.3 | 647 pass, 0 fail on both: contracts 61, domain 264, api 242, mcp 33, web 47 |
| `npm run build:web` | built |
| `node scripts/mutation-history-gate.mjs` | 23/23 |
| `node scripts/smoke-web.mjs` | 32/32 |
| `npm run readiness` | **not ready**: Docker engine not reachable (Docker Desktop stopped); everything else ok |
| Live audits (read-only) | `sagorbro005/Voice-Khata` and `expressjs/cors` matched GitHub on every checked fact (build log sessions 28 and 29) |

**Fix gate, November 30, 2026, 08:16 to 08:26 UTC (after the session 24 review fixes and the prompt-lab audit fixes):**

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm test`, Node 22.23.2 and 24.22.3 | 635 pass, 0 fail on both: contracts 61, domain 264, api 233, mcp 30, web 47 |
| `npm run build:web` | built |
| `node scripts/mutation-history-gate.mjs` | 23/23 caught (15 earlier plus 8 for the new fixes) |
| `node scripts/smoke-web.mjs` | 32/32 |
| `node scripts/accept-web.mjs --skip-import --skip-demo`, scratch server on port 4182 running the new code | 38/38 passed, 2 skipped, 0 focus issues. Its database was seeded with both recorded captures and a fresh live import of `sagorbro005/prompt-lab`, which used 9 requests and was rate-limited at pull requests. |
| Same, with the demo | **Not run.** Docker Desktop was stopped, so the first attempt failed at the demo (Run sample repair was disabled and no verification started; 24/26). The server on 4180 still runs the code from before these fixes until it is restarted. |

**Release-preparation gate, November 29, 2026, 08:24 to 08:30 UTC, Node 22.23.2, npm 12.0.1, at `c1a29ab` plus the documentation changes of this session (no code changes):**

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0, 0 diagnostics |
| `npm test` | 614 pass, 0 fail: contracts 61, domain 251, api 228, mcp 29, web 45. Not re-run on Node 24.22.3 in this session (last run there: 614 pass, milestone 2). |
| `npm run build:web` | built |
| `node scripts/smoke-web.mjs` | First run: the script exited 1 after its checks and printed only a Node stack footer; the cause was not captured. The next 4 runs: 31/31 each. Treat it as intermittent until reproduced. |
| `npm run readiness` | ready, 8/8: Node v22.23.2, dependencies, web build, LICENSE, Docker 29.9.2, pinned image `node:24.22.3-bookworm@sha256:9d2667…`, local API at 127.0.0.1:4180 ok, runner lock held by running process 1984 |
| `node scripts/accept-web.mjs --skip-import` against the running server on 127.0.0.1:4180 (Docker running) | **45/45 passed, 0 skipped, 0 focus issues** (headless Edge). Citation flow on live collection `col_4cc22a15c31f4efdecce3016`; history page on `col_83de5217c20a41ee86ee021f` (38 chain, 62 other commits, 32 merged PR links, 270 Tab stops). A **real** demo run of the SYNTHETIC fixture, `ver_ac5422e22286ef7b576a5e73`: restored in 19 s with a reused cache, 7/7 retained logs re-hashed in the browser, receipt version 3 recomputed. |
| Secret and hygiene audit (`git grep` over 407 tracked files) | No real tokens, keys or auth headers. Only the test canaries `ghp_CANARY…` (`apps/api/test/github-client.test.ts`) and `Bearer HEADERCANARY` (`apps/api/test/http-api.test.ts`), which tests use to prove secrets are never logged. No `C:\Users\` paths; the only `/home/...` paths are the container path `/home/node`. No database, cache, log or `.env` file is tracked (only `.env.example`, names only). `data/` is ignored; `.kiro/settings/` is untracked, not ignored. |

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| `npm test` workspaces (after milestone 2, Nov 29) | 614 pass: contracts 61, domain 251, api 228, mcp 29, web 45 | same 614 pass |
| `npm run typecheck`, `npm run build:web` (Nov 29) | 0 diagnostics; builds | not run |
| `node scripts/smoke-web.mjs` (Nov 29) | 31/31 in headless Edge, seeded from both recorded captures | not run |
| `node scripts/accept-web.mjs --skip-import --skip-demo` (Nov 29) | 38/38 passed, 2 skipped (theme selector and receipt link need an existing verification; the scratch server had none), 0 focus issues. Scratch server on port 4182 seeded from both captures. History page: 270 Tab stops, no trap; skip link and parent links move focus as expected; no horizontal scroll at 360 px. | not run |
| Mutation checks on the milestone 2 rules (`node scripts/mutation-history-gate.mjs`) | 15/15 caught | not run |
| Live capture `node-sass-middleware-m2` (Nov 29, owner decision 3) | 15 unauthenticated GET requests. GitHub reported 0 push runs on `master`; 50 pull requests (36 merged); 26 issues plus 24 pull requests in the issues list. | n/a |
| `npm test` workspaces (after the deployment safeguards) | 432 pass: domain 132, contracts 55, api 182, mcp 27, web 36 | same 432 pass |
| Runner limit probes (`node scripts/probe-runner-limits.ts`) | 21/21 on Docker Desktop 29.9.2 (WSL2, cgroup v2). Memory: OOM kill at about 1984 MiB. Processes refused at 504. CPU ratio 2.02. `/tmp` 256 MiB. No egress or DNS. Not run on the deployment platform. | n/a |
| `npm test` workspaces (after the property tests, Nov 29) | 459 pass: domain 139, contracts 55, api 202, mcp 27, web 36 | same 459 pass |
| Property tests (fast-check 4.11.0) | 11 properties pass. Domain: 2,000 runs for the gate fuzz, 4,000 for the verdict. Ingestion: 25 runs each. Mutation checks: 11 of 12 caught by the properties. The 12th (the integrity note in the NO EVIDENCE search) is caught by an existing example test, not by a property. | same |
| Kiro hook `domain-tests-on-save` | Fired 9 times on agent saves of `packages/domain/test/properties.test.ts` (Kiro event `PostFileSave`, with `cwd`, `file_path`, `hook_event_name`, `session_id` on stdin). Results: exit 1 while the new properties failed, then exit 0 at 139/139. | n/a |
| `npm test` workspaces (after ownership and bounded extraction) | 448 pass: domain 132, contracts 55, api 198, mcp 27, web 36 | same 448 pass |
| Real storage checks (`node scripts/check-runner-storage.ts`) | 8/8 on Docker Desktop:<br>- 96 MiB of output under a 64 MiB budget: refused at 67108864 bytes, peak on disk 67108864, nothing kept;<br>- under a 128 MiB budget: extracted;<br>- a symbolic link is refused;<br>- the sweep removed only the abandoned owner's 2 containers and 2 volumes of this directory, and left the current owner's, another directory's and unlabelled ones. | n/a |
| Real ownership checks | `verify-demo.ts --data-dir data/runner` refused (exit 3) while the server held the lock, and the 9 stored records were unchanged. Through the server: `ver_1482e449…` restored with the bounded copy. On isolated directories at the same time: `ver_033716ca…` restored (cache acquired) and negative `ver_0f47809a…` still_failing. No work directories, containers or volumes left. | n/a |
| Real runs with the new harness (limit counters) | `ver_eceeb5ff…` restored; negative `ver_5f8d207c…` still_failing; `ver_9fba9d0f…` restored from an empty cache, so acquisition ran too. No work directories, containers or volumes left. | n/a |
| Real MCP calls over stdio (`node scripts/mcp-demo.ts`, an SDK client, not Kiro) | 8 calls. The report, search, plan and `verify_repair` (4/4 checks) returned as recorded in `.kiro/specs/mcp-server/tasks.md`. | not run |
| Real verification after the identity fix | `ver_c5712f8d…` restored, with every essential identity confirmed against the profile; negative control `ver_6845a36c…` still_failing | n/a |
| `npm run typecheck` | 0 diagnostics | not run (one compiler) |
| `npm run build:web` | builds | not run |
| `node scripts/smoke-web.mjs` | 20/20 in headless Edge | not run |
| Real demo verification after the fixes (`node scripts/verify-demo.ts 1`) | `ver_8457e4f6…` restored; all 7 retained logs re-hash to their digests; image ID, fixture, cache, install and build commands compared equal | n/a (the container runs Node 24.22.3) |
| Real negative control after the fixes (`node scripts/verify-demo-negative.ts`) | `ver_61a84fcd…` still_failing, correctly | n/a |
| Earlier real runs (deliverable C, before the fixes) | 5 of 5 restored, 1 negative still_failing. These are format 1 records, which are no longer served (their full logs were not kept). | n/a |

Mutation checks:
- Verification integrity: ignoring summary problems fails 4 tests; reading an empty `.exit` as `Number('')` fails 2; skipping the retained-bytes digest, the `docker cp` check, the duplicate-step check, the log re-hash or the identity comparison fails 1 each.
- Review fixes: restoring "interrupt every running collection" fails 4 tests; restoring the empty-list fallback fails 4.
- Deliverable B: publishing a rejected import fails 3 tests; bypassing the gate for runtime pairs fails 1.
- Gate context rules: disabling the require-identity, documentation-context and workflow-structure checks fails 22, 8 and 12 tests.

Never run: the CI workflow on GitHub.

## Known limitations (current)

- **Last known good can rest on any workflow**, including a security scan. On `expressjs/cors` it was STATED on a CodeQL run, while the same commit's test workflow (28 jobs, all success on GitHub) was not fetched, because job details are fetched highest run ID first and the search stops at the first qualifying run. The text names the workflow. Whether to prefer test workflows is an open owner decision (decision 1 allows any workflow).
- **Imports inside a wrapper function are not published.** `require` lines inside `(function () { … })` (as in `expressjs/cors`) are refused as not top-level and listed under "checked but not published": a false negative, never a false positive.
- **Python support is root-only and narrow.** Root `requirements.txt` and `pyproject.toml` `[project].dependencies` choose the questions; root `app.py`, `main.py`, `manage.py`, `wsgi.py`, `asgi.py`, `logic.py`, other top-level `*.py`, `src/*.py` and `app/*.py` are read (not `tests/`, `__pycache__/`, `venv/`, `.venv/`, `setup.py`). A Python import is STATED only when it is a column-0 statement outside strings, docstrings, brackets and continuations whose top-level module equals the declared name after PEP 503 normalization. Distribution names that differ from module names (`python-dotenv` / `dotenv`) are not matched. Poetry tables, `setup.py`, `Pipfile`, `.python-version` and nested packages are not read.
- **Declared runtimes are single pinned versions only.** `engines.node` (`20`, `20.x`, `^20`, …), `.nvmrc`/`.node-version` (one line), README "Requires/Supports Node N" or "Python 3.Y", and `requires-python = "==3.Y"` are compared with `actions/setup-node` / `actions/setup-python`. Ranges, aliases (`lts/*`), lists, matrix expressions and an unquoted YAML `3.10` are refused.
- **The evidence exports are client-side formatting** of the validated responses. Their content is tested in jsdom; a real browser download and clipboard write were not exercised by script.
- **Selection is still rule-based, not whole-tree.** Stage 2 now also takes, after main/bin and index files, framework source conventions: `src/app/**`, `app/**`, `src/pages/**`, `pages/**`, `src/main.*` and top-level `src/*` code files (`.ts .tsx .js .jsx .mjs .cjs`), excluding `node_modules/`, `dist/`, `build/` and `.next/`, within the 30-file and 100 KiB limits (overflow is a `file_limit` omission). Other folders such as `src/components/`, `lib/` and `tests/` are still not read. The files coverage note says how many tree blobs no rule matched, and the findings notes say findings cover only the stored files. Files coverage `complete` means every rule-matched file was stored, not that every file was read.
- **The November 29 review bugs and the prompt-lab audit issues are fixed** (`docs/build-log.md` sessions 26 and 27). Remaining limits from that audit, by design: only root files are selected, so a repository with its code in subfolders (like `sagorbro005/prompt-lab`) gets README and LICENSE only, and the report says so; other ecosystems (Go, Rust, Java and others, and nested Python packages) are not analyzed; root Python is analyzed since session 34.

- Unauthenticated GitHub access allows 60 requests per hour. A fresh small import costs about 15 (measured on `sass/node-sass-middleware`), plus one request per candidate CI run whose jobs are fetched (at most 8); a cached re-import costs 9 plus job requests. The total budget stays 45.
- CI history is bounded: one page of 50 push runs on the default branch, job details for at most 8 candidates, one page of 50 pull requests and 50 issue-list items. A last known good is the nearest qualifying run **within the scanned history**: an uncollected older or nearer run is not seen. GitHub may not list runs for old or archived repositories; that gives NO EVIDENCE, not a failure.
- Last known good requires every job of the latest attempt to succeed (owner decision 1). Earlier attempts are not fetched. It reports what GitHub recorded; REVENANT did not run that revision.
- Pull requests link to commits only through GitHub metadata: "merged" when their merge commit is in the window, "PR head" when their head commit is (merged or not). An unmerged pull request's test-merge SHA is never used. Squash or rebase merges whose commits are not in the window, and issues, are not linked. `#N` in commit messages is shown as text.
- The history timeline shows the full collected window (up to 100 commits). On the recorded capture it has 270 Tab stops; the skip link jumps past it.
- Prose that only illustrates a requirement (for example "Requires Node.js 18" in an upgrade guide) is still read as a declaration. The gate cannot judge intent in ordinary prose.
- The demo runner is a local controller on Docker Desktop (WSL2), not a separate hosted worker. Dependency acquisition has network access with scripts disabled, and its destinations are not firewall-enforced. Only the synthetic fixture can be repaired.
- Findings answer fixed questions only: imports of declared dependencies, the reason for an imported dependency, declared versus CI runtime (Node.js and Python), documented versus imported adapter (Sass compilers and SQL drivers only), and last known good. For imported repositories they never say a project is broken; only the demo fixture gets measured runs.
- Authors are `null`. Decision records cannot support a maintainer rationale, and authorship is never inferred from the last commit that touched a file.
- Collections are bounded (30 files, 100 KiB each) and marked `suitable_for_repair = 0`. They are never repair inputs.
- Recovery treats an owner on another host as alive until it misses heartbeats for 60 seconds. On the same host, a dead process ID is recovered at once. If a process ID is reused by an unrelated process, recovery waits for the heartbeat timeout instead (the safe direction).
- The source view has one Tab stop per line-number button (360 stops for `middleware.js`). Keyboard users can skip it with the skip link, but there is no shortcut past a long file.
- At 360 px the step tables on `/demo` scroll horizontally inside their container. A focused log link at the right edge can be partly clipped (about 19 px) until the table is scrolled.
- Accessibility was checked by script only: headings, accessible names, computed text contrast, Tab order and focus indicators. No screen reader was used, and no third-party audit tool was run.
- The CI workflow `.github/workflows/ci.yml` has never run on GitHub. Its action versions are unverified.
- The Devpost rules page returned HTTP 403 to the fetch tool on November 22. It must be read before submission.
- Earlier Kiro CLI and Codex work is known from workspace records only (see `docs/build-log.md`).

## Optional: a GitHub token

Not needed now. If you want more live imports, create a fine-grained token with **public repositories, read-only** access and no other permissions. Do not paste it into chat. Set it only in your own terminal:

```powershell
$env:GITHUB_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host -AsSecureString 'GitHub token')).Password
npm run revenant -- rate-limit      # should show "token set" and a limit of 5000
```

The token is sent only to `api.github.com`. Tests show it is not written to the database, logs or API responses.

## Pending owner decisions

- **Disk cleanup** (asked November 23; nothing deleted). C: had 14 GB free (95% used) when asked, and 25 GB free (90% used) at the end of deliverable C. All of these can be recreated:

  | Item | Size | Note |
  |---|---|---|
  | Docker image `node@sha256:8f693e…` (Node 20.20.2) | 1.59 GB | used once in deliverable C to confirm the break exists only on Node 24; not needed to run the app |
  | Docker image `node@sha256:9d2667…` (Node 24.22.3) | 1.65 GB | **required** by the deliverable C runner; keep |
  | `experiments/node-sass-middleware/work/` | 142 MB | evidence is committed in `runs/` |
  | `%TEMP%/revenant-probe` | 204 MB | scratch Node 24 zip and installs |
  | `%TEMP%/rev-accept` and `%TEMP%/rev-accept-shots*` | 165 MB and 11 MB | acceptance-pass clone (with its own `data/`) and screenshots |
  | Other `%TEMP%` scratch files and screenshots | under 1 MB | |

- **Kiro credits**: the blueprint gives December 2, 2026, 2:00 a.m. Dhaka time as the request deadline. Not checked on Devpost.

## History (dated records; superseded where noted)

| Date | Event | Record |
|---|---|---|
| Nov 22 | Baseline: 38/38 domain tests reproduced on Node 22.23.2 and 24.22.3 | `docs/build-log.md` session 2 |
| Nov 22 | Milestone 1: 198 tests on Node 22.23.2 and 24.22.3; clean `npm ci --ignore-scripts`; six mutation checks; live capture (12 requests) and offline replay with identical fingerprints | `.kiro/specs/ingestion-foundation/tasks.md` |
| Nov 22 | HTTP live-import smoke test: first attempt `rate_limited` (quota 0, cause not fully accounted for); a single retry at 22:31 completed | same |
| Nov 22 | Docker Desktop was stopped while the milestone 1.5 spec was written. **Superseded:** it was started at about 23:05 and used for all milestone 1.5 runs. | `docs/build-log.md` sessions 4 and 5 |
| Nov 22 | Milestone 1.5: unmodified `sass/node-sass-middleware` passed on Node 24.22.3 in two offline containers. No-go, final. | `docs/demo-feasibility.md` |
| Nov 23 | Deliverable A at `a814970`: 222 tests and 13/13 smoke checks. An independent review reproduced these results and found three issues, fixed in `c7d6407`. | `.kiro/specs/web-interface/tasks.md` |
| Nov 23 | Deliverable B at `0108b53`: 268 tests and 17/17 smoke checks. A second review found two probes that produced unsupported findings and a mislabeled count. These are fixed in the gate in the commit after it. | `.kiro/specs/findings/tasks.md` |
| Nov 23 | Gate review fixes at `8c2fa09`: 318 tests. | `docs/build-log.md` session 9 |
| Nov 23 | Deliverable C at `e423bbe`: 347 tests, 20/20 smoke checks, 5 of 5 real demo verifications restored, 1 real negative control still_failing. A third review found that `verdictFor` and the artifact parser accepted inconsistent evidence (`Number('')` became exit code 0), and that receipts hashed log bytes that were deleted. Fixed in the commit after it. | `.kiro/specs/controlled-repair/tasks.md` |
| Nov 23 | Verification-integrity fixes at `08a5998`: 377 tests, 1 real restored run, 1 real negative control. | same, tasks 8 to 12 |
| Nov 23 | Review of `c372e6c`: `restored` was possible with no identity evidence. Fixed in the next commit: 386 tests, a real restored run with every essential identity confirmed, and a negative control. | `.kiro/specs/controlled-repair/tasks.md` tasks 13 to 15 |
| Nov 24 | Review of `cee570a` found two problems: the startup sweep could delete another controller's active work (the scripts shared `data/runner`), and output limits were applied only after an unbounded `docker cp`. Both fixed: per-directory ownership lock, labelled sweep, streamed extraction budget. 448 tests. | `docs/deployment-plan.md` |
| Nov 23 | Deployment safeguards and bounds: 432 tests; 21/21 limit probes on Docker Desktop. The memory probe showed that an OOM-killed process can leave the container at exit 0; limit events are now setup failures. | `docs/deployment-plan.md` |
| Nov 23 | MCP server: 7 read-only tools, 18 protocol tests, 10/10 mutations caught, real stdio calls against the workspace API. The Kiro config was not installed: the write was blocked by a permission rule. | `.kiro/specs/mcp-server/tasks.md` |
| Nov 29 | Milestone 2 at `f6eff30` to `b0d9801`: 614 tests on Node 22.23.2 and 24.22.3, 15/15 mutation checks, 31/31 smoke, 38/38 acceptance (2 skipped), one live capture of 15 requests. | `.kiro/specs/history-and-baseline/tasks.md` |
| Nov 23 | Acceptance pass from a clean clone: 2 live imports through the form (the first was rate-limited and reported as partial), 2 demo runs (one from an empty cache), keyboard and 360 px checks, 32/32. One overflow was fixed in `27cdc80`. | this file, "Acceptance pass" |

## Acceptance pass over A to C (November 23, 2026)

How it was run:
- **Clean checkout.** `git clone` of the local repository at `08a5998` into `%TEMP%/rev-accept`, then `npm ci --ignore-scripts` (Node 22.23.2, npm 12.0.1). That gave 377/377 tests, typecheck 0 and a web build. The server was started with `npm start` from the clone, with no `data/` directory.
- **Browser checks.** `node scripts/accept-web.mjs` drives headless Edge over the DevTools protocol, **by keyboard only**. Results are below.

| Check | Result |
|---|---|
| Live import through the form (`https://github.com/sass/node-sass-middleware`) | **First attempt, 19:11 UTC:** completed but partial. The unauthenticated quota ran out after 6 requests (`remaining 0`; the quota had already been used earlier in that hour, cause not determined). 0 of 6 files stored, and every file is listed as omitted with its reason. The page said "The gate published no findings" and showed the files coverage as Partial `[rate_limited]`. **Second attempt after the reset, 19:41 UTC:** `col_f0ddb5ed…` completed from live GitHub at `f6c19edc…`, 6 requests, 6 files. It showed STATED `module_import` and NO EVIDENCE `selection_rationale`, the same as the recorded capture. |
| Citation by keyboard | Tab to `middleware.js line 3`, Enter, then the source view opens with line 3 selected and integrity Verified |
| Demo from an empty cache | `ver_142c67c0…` restored in 31 s. The cache was acquired fresh (`run_ac9e7f8b…`, digest `ed446c8f…`), and `observed_failure` was STATED. |
| Demo again, cache reused | `ver_fb370eaf…` restored in 26 s. All 7 retained logs re-hashed in the browser to their advertised SHA-256. The receipt is version 2 and its SHA-256 recomputes. |
| Keyboard | The skip link is the first Tab stop and is visible on focus. Navigation focuses the page heading. Run verification, the theme radios (arrow keys change the swatch) and the receipt link are all reachable. On every page the Tab cycle returns to its start (no traps), and every focus stop has a visible indicator. |
| Structure | On home, collection, source and demo: one h1 and no skipped heading levels. No unnamed button, link, input, image or heading in the accessibility tree. |
| Contrast | No text element under WCAG AA (computed from styles; 33 to 727 elements per page) |
| 360 px viewport | No horizontal page scroll on home, collection, source or demo after one fix. The run-log citation on `/demo` overflowed by 16 px and now wraps (`27cdc80`). |

Final run: 32/32 checks, 0 focus issues (`--skip-import`, after both live imports). The run before it was 36/39. Its 3 failures came from the script, which read a verification finished before the click; the script now waits for the new verification ID.

## Next concrete task

The Kiro MCP demonstration is done (task 9, November 29). The running API now serves the milestone 2 collection `col_83de5217c20a41ee86ee021f`, so migration 003 has been applied to the database it uses. The release preparation is done locally: README, `docs/devpost-submission.md` (draft text, judges' walkthrough, video script), and the audit above.

Before any `git add`: `.kiro/settings/mcp.json` is untracked and holds machine-specific paths. Stage files by name, as the workflow rule says; never `git add -A`.

**Next: the official rules check** (`docs/submission-checklist.md` O1), then the rest of that checklist. These owner decisions block everything that is left:
- the official rules text (still unread: HTTP 403);
- eligibility;
- approvals for the public repository, hosting spend, host name and server token.

The local deployment preparation is complete. The next deployment step needs spending approval: provision the host, then run `scripts/probe-runner-limits.ts` there before anything else.
