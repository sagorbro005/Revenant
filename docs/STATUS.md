# REVENANT status

Last updated: November 23, 2026, after the second review fixes (gate context rules). Update this file at the end of every deliverable.

## Resume in a fresh chat

1. Read `.kiro/steering/*.md` (loaded automatically in Kiro), then this file, then `docs/roadmap.md` (section "Current plan").
2. Done: milestone 1 (ingestion), milestone 1.5 (feasibility, final no-go for `sass/node-sass-middleware`), deliverable A (browser interface) with its review fixes, and deliverable B (findings and recovery steps; `.kiro/specs/findings/`).
3. **Next: deliverable C**, the controlled repair demo on the labelled synthetic fixture `revival-sass-demo`.
4. Blueprint: `REVENANT-Kiroween-2026-Plan.md`. Departures from it: `docs/roadmap.md`.

## Current status

| Component | State |
|---|---|
| Evidence gate (`packages/domain`) | Works. Changes since the baseline, all recorded in `.kiro/specs/findings/tasks.md`: `REQUIRE_LINE` accepts `var x = require('m'),`; require lines need an established `require` identity; documentation runtime lines must be Markdown prose; CI runtime lines must be a setup-node `node-version` input in a GitHub workflow. All checks fail closed. The 38 original tests are unchanged. |
| Read-only GitHub ingestion, SQLite, CLI, local API (`apps/api`) | Works against live GitHub (within the rate limit), the recorded capture and synthetic data. Running imports have an owner (process ID, host, heartbeat). Recovery interrupts only abandoned imports. |
| Browser interface (`apps/web`) | Works: import, collections, collection page with "Not known", source view with line ranges, and a labelled demo entry. The file list shows loading, error and retry states. |
| Findings and recovery steps | Work. Findings are published only by the evidence gate (STATED, INFERRED, NO EVIDENCE). Each citation opens its exact lines. Rejected candidates are listed separately. Steps are proposed and never executed. |
| Controlled repair demo | Not built (deliverable C). The page is labelled SYNTHETIC FIXTURE and says "not yet available". |
| Isolated runner | Proven in milestone 1.5 (`experiments/node-sass-middleware`). Not yet wired into the app. |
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
| **Controlled repair demo** | Labelled SYNTHETIC FIXTURE, "Status: not yet available" | Labelled synthetic |

Other commands: `npm test`, `npm run typecheck`, `node scripts/smoke-web.mjs` (real browser, needs Edge or Chrome and a built UI), `npm run revenant -- list | show <id> | import <url> | rate-limit`.

If another process is already importing the same repository, `import` waits up to 120 seconds without changing anything, then exits with code 3 and the owner's process ID.

## Current verification (November 23, 2026, after the second review fixes)

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| `npm test` workspaces | 318 pass: domain 110, contracts 55, api 125, web 28 | same 318 pass |
| `npm run typecheck` | 0 diagnostics | not run (one compiler) |
| `npm run build:web` | builds | not run |
| `node scripts/smoke-web.mjs` | 17/17 in headless Edge 157 | not run |

Mutation checks:
- First review fixes: restoring "interrupt every running collection" fails 4 tests; restoring the empty-list fallback fails 4.
- Deliverable B: publishing a rejected import fails 3 tests; bypassing the gate for runtime pairs fails 1.
- Second review fixes: disabling the require-identity check fails 22 tests; disabling the documentation-context check fails 8; disabling the workflow-structure check fails 12.

Never run: the CI workflow on GitHub.

## Known limitations (current)

- Unauthenticated GitHub access allows 60 requests per hour. A fresh small import costs about 12; a cached re-import costs 6.
- Prose that only illustrates a requirement (for example "Requires Node.js 18" in an upgrade guide) is still read as a declaration. The gate cannot judge intent in ordinary prose.
- Findings answer three questions only (imports of declared dependencies, the reason for an imported dependency, documented versus CI Node.js runtime). They never say a project is broken; that needs a measured run (deliverable C, fixture only).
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

- **Disk cleanup** (asked November 23; nothing deleted). C: had 14 GB free (95% used). All of these can be recreated:

  | Item | Size | Note |
  |---|---|---|
  | Docker image `node@sha256:8f693e…` (Node 20.20.2) | 1.59 GB | not needed for A to C |
  | Docker image `node@sha256:9d2667…` (Node 24.22.3) | 1.65 GB | likely reused by deliverable C; keep |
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

## Next concrete task

Deliverable C: the controlled repair demo.
- Create the labelled synthetic fixture `revival-sass-demo`. Its README declares Node 20, its CI declares Node 24, and it uses node-sass with its own tests and an independent CSS check.
- Run its required checks in the isolated runner (reusing `experiments/node-sass-middleware/docker-args.ts`) on the pinned Node 24.22.3 image, and record the real failure.
- Show the source-backed diagnosis from the gate, plus the measured failure.
- Preview the minimal patch and its digest, apply it to a clean copy, rerun the same checks, and show the receipt.
