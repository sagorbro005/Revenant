# REVENANT status

Last updated: November 23, 2026, after the verification-integrity fixes to deliverable C. Update this file at the end of every deliverable.

## Resume in a fresh chat

1. Read `.kiro/steering/*.md` (loaded automatically in Kiro), then this file, then `docs/roadmap.md` (section "Current plan").
2. Done: milestone 1 (ingestion), milestone 1.5 (feasibility, final no-go for `sass/node-sass-middleware`), deliverable A (browser interface) with its review fixes, and deliverable B (findings and recovery steps; `.kiro/specs/findings/`).
3. **Deliverable C is done:** the controlled repair demo on the labelled synthetic fixture `revival-sass-demo` (`.kiro/specs/controlled-repair/`). Next: the acceptance pass over A to C, then the remaining roadmap items (MCP, history analysis, deployment, submission preparation).
4. Blueprint: `REVENANT-Kiroween-2026-Plan.md`. Departures from it: `docs/roadmap.md`.

## Current status

| Component | State |
|---|---|
| Evidence gate (`packages/domain`) | Works. Changes since the baseline, all recorded in `.kiro/specs/findings/tasks.md`: `REQUIRE_LINE` accepts `var x = require('m'),`; require lines need an established `require` identity; documentation runtime lines must be Markdown prose; CI runtime lines must be a setup-node `node-version` input in a GitHub workflow. All checks fail closed. The 38 original tests are unchanged. |
| Read-only GitHub ingestion, SQLite, CLI, local API (`apps/api`) | Works against live GitHub (within the rate limit), the recorded capture and synthetic data. Running imports have an owner (process ID, host, heartbeat). Recovery interrupts only abandoned imports. |
| Browser interface (`apps/web`) | Works: import, collections, collection page with "Not known", source view with line ranges, and a labelled demo entry. The file list shows loading, error and retry states. |
| Findings and recovery steps | Work. Findings are published only by the evidence gate (STATED, INFERRED, NO EVIDENCE). Each citation opens its exact lines. Rejected candidates are listed separately. Steps are proposed and never executed. |
| Controlled repair demo | Works. **Run verification** runs real offline containers on the pinned Node 24.22.3 image: the unmodified fixture fails its build (`util.isString is not a function`), the gate publishes the measured failure, the reviewed patch is applied to a clean copy, the same checks pass, and a receipt is produced. Labelled SYNTHETIC throughout. Run artifacts and check results are validated fail-closed. Each step's retained log bytes are kept and served at their advertised digest (capped logs are labelled). |
| Isolated runner | Wired into the app for the demo fixture only (`apps/api/src/runner/`). It is a local controller on Docker Desktop, not a separate hosted worker. |
| MCP, CI/issue/PR history, deployment, submission | Not started. Still on the roadmap. |

## How to try it

```sh
npm ci --ignore-scripts                                       # once
npm run revenant -- import --recorded node-sass-middleware    # optional: offline sample, no GitHub quota
npm run start                                                 # builds the UI, serves UI + API on http://127.0.0.1:4180
```

| What you can click | What you should see | Real or synthetic |
|---|---|---|
| Home: enter a public GitHub URL, then **Import repository** | Progress, then the collection page. An invalid URL is rejected before any request. GitHub errors show their code. | Real read-only GitHub requests (60 per hour without a token) |
| Home: **Stored collections** | Each collection with its status, data origin and pinned commit | Real stored data |
| Collection page | GitHub-reported facts, pinned SHA, "Repair input: No", **Not known**, eight coverage rows, files, omissions, releases, provenance | Real stored data |
| Collection page: **Findings** | Gate findings with a text status, the exact cited lines (click to open them), INFERRED limits, NO EVIDENCE search scope, "Checked but not published", ordered recovery steps | Real analysis of stored records. For the recorded capture: STATED import at `middleware.js` line 3, NO EVIDENCE for the reason node-sass was chosen. |
| A file under **Stored source files** | Stored bytes with line numbers, "Verified" integrity, digests and a GitHub link at the pinned commit. Click a line number, shift-click another; the URL keeps the range. | Real stored bytes |
| **Controlled repair demo** | Synthetic label, fixture files, gate findings, **Run verification** (about 10 to 20 seconds once the cache exists), before failure with its log and gate observation, patch preview with digest, after pass, theme selector with swatch, verdict, receipt download | Real container runs on a labelled SYNTHETIC fixture. Needs Docker Desktop running and the pinned image present. |

Other commands: `npm test`, `npm run typecheck`, `node scripts/smoke-web.mjs` (real browser, needs Edge or Chrome and a built UI), `npm run revenant -- list | show <id> | import <url> | rate-limit`.

If another process is already importing the same repository, `import` waits up to 120 seconds without changing anything, then exits with code 3 and the owner's process ID.

## Current verification (November 23, 2026, after the verification-integrity fixes)

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| `npm test` workspaces | 377 pass: domain 128, contracts 55, api 158, web 36 | same 377 pass |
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

- Unauthenticated GitHub access allows 60 requests per hour. A fresh small import costs about 12; a cached re-import costs 6.
- Prose that only illustrates a requirement (for example "Requires Node.js 18" in an upgrade guide) is still read as a declaration. The gate cannot judge intent in ordinary prose.
- The demo runner is a local controller on Docker Desktop (WSL2), not a separate hosted worker. Dependency acquisition has network access with scripts disabled, and its destinations are not firewall-enforced. Only the synthetic fixture can be repaired.
- Findings answer three questions only (imports of declared dependencies, the reason for an imported dependency, documented versus CI Node.js runtime). For imported repositories they never say a project is broken; only the demo fixture gets measured runs.
- Authors are `null`. Decision records cannot support a maintainer rationale, and authorship is never inferred from the last commit that touched a file.
- Collections are bounded (30 files, 100 KiB each) and marked `suitable_for_repair = 0`. They are never repair inputs.
- Recovery treats an owner on another host as alive until it misses heartbeats for 60 seconds. On the same host, a dead process ID is recovered at once. If a process ID is reused by an unrelated process, recovery waits for the heartbeat timeout instead (the safe direction).
- The import form has been tested against a mocked API and the importer separately. No live import has been submitted through the browser form.
- A 360 px viewport is not verified. Headless Edge clamps its window to about 500 px, and the 500 px render is correct.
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
| Nov 23 | Verification-integrity fixes: 377 tests, 1 real restored run, 1 real negative control. | same, tasks 8 to 12 |

## Next concrete task

**Acceptance pass over deliverables A to C.**
- Do a clean checkout with `npm ci --ignore-scripts`, then `npm run start`.
- Import a public repository through the browser form, and open a finding's source lines.
- Run the controlled demo from a fresh `data/` directory, so the cache is acquired again.
- Check keyboard navigation and a narrow viewport.

After that: the MCP server (milestone 6 in the roadmap), then deployment and submission preparation. Both need owner approval for any hosting cost or publishing.
