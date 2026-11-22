# REVENANT status

Last updated: November 23, 2026, after deliverable A (browser interface). Update this file at the end of every deliverable.

## Resume in a fresh chat

1. Read `.kiro/steering/*.md` (loaded automatically in Kiro), then this file, then `docs/roadmap.md`.
2. Milestone 1 (`.kiro/specs/ingestion-foundation/`) is implemented and verified locally.
3. Milestone 1.5 is complete and final: no-go for `sass/node-sass-middleware` (`docs/demo-feasibility.md`). The owner chose the labelled synthetic fixture `revival-sass-demo` for the repair demo. The current plan is in `docs/roadmap.md`, under "Current plan" (deliverables A, B and C).
4. **Deliverable A (browser interface) is done.** Deliverable B is next. The spec for A is in `.kiro/specs/web-interface/`.
4. The original blueprint is `REVENANT-Kiroween-2026-Plan.md`. `docs/roadmap.md` lists where the work departs from it.

## What works and how to try it

Start the application. This builds the UI, then serves the UI and the API together:

```sh
npm ci --ignore-scripts      # once
npm run start                # http://127.0.0.1:4180
```

To see a stored collection without using GitHub quota, first seed the local database from the recorded capture: `npm run revenant -- import --recorded node-sass-middleware`.

| What you can click | What you should see | Real or synthetic |
|---|---|---|
| Home: enter a public GitHub URL, then **Import repository** | Progress text, then the collection page. Invalid URLs are rejected before any request is made. GitHub errors show their code. | Real read-only GitHub requests (60 per hour without a token) |
| Home: **Stored collections** | Every stored collection, with its status, data origin and pinned commit | Real stored data |
| Collection page | Repository facts as GitHub reported them, the pinned SHA, the "No" repair-input label, a **Not known** section, eight coverage rows, stored files, omissions, releases and provenance | Real stored data. "Not known" is derived from the collection's own coverage. |
| A file in **Stored source files** | The stored bytes with line numbers, integrity "Verified", the digests, and a GitHub link at the pinned commit. Click a line number, then shift-click another to select a range. The URL keeps the range. | Real stored bytes. Integrity is recomputed every time the file is opened. |
| **Controlled repair demo** (header or home card) | A page clearly labelled SYNTHETIC FIXTURE, with "Status: not yet available" | Labelled synthetic. Nothing runs yet. |

Not yet built: findings (deliverable B; the page says so), the runnable repair demo (deliverable C), MCP, CI, issue and PR history, and deployment.

Other commands:
- `npm test` (222 tests)
- `npm run typecheck`
- `node scripts/smoke-web.mjs`: a real-browser check that needs Edge or Chrome and a built UI
- the CLI: `npm run revenant -- list | show <id> | import <url> | rate-limit`
- `experiments/node-sass-middleware`: the milestone 1.5 evidence and harness

## Checks actually run (November 22, 2026)

| Check | Result |
|---|---|
| `npm test`, Node 22.23.2 | 198 tests: 38 + 55 + 105 pass, 0 fail, 0 skipped |
| Same three suites, Node 24.22.3 (official zip, SHA-256 matched `SHASUMS256.txt`, run from a scratch directory) | 198 tests pass, 0 fail, 0 skipped |
| `npm run typecheck` (strict, TypeScript 7.0.2) | 0 diagnostics |
| `packages/domain` against baseline commit `835baa7` | no differences |
| Clean copy of the tree: `npm ci --ignore-scripts`, typecheck, tests, on Node 22 and 24 | pass (run when the suite had 193 tests) |
| Root `npm test` with one deliberately failing test | exit code 1, so failures are not masked |
| Six mutation checks (break one behavior, expect failures) | all six caught |
| Live capture of `sass/node-sass-middleware` | 12 requests, 6 files, no omissions |
| Offline replay and a second live import of the same repository | identical content, observation and outcome fingerprints in all three collections |
| Running HTTP server (real sockets): bad Host, cross-origin POST, `text/plain` POST, bad URL | each rejected with the expected status |
| Running HTTP server: live import over HTTP | First attempt failed with `rate_limited` (quota 0). **The single retry at 22:31 completed**: 6 requests, same fingerprints as the other three collections, record integrity verified. |

I have **not** run: any live import of a repository other than `sass/node-sass-middleware`, branch names containing slashes against real GitHub, the CI workflow on GitHub, Docker, or any build of a third-party repository.

## Known limitations and blockers

- **GitHub quota was exhausted by something other than my tests.** The CLI reported 33 of 60 remaining at 21:13 local time and 0 at 21:51. My test suite blocks `fetch`, and a test proves the block applies inside test processes, so the suite did not spend it. I made a handful of manual requests between those times, so I cannot account for the rest. The limit is per IP address, so other software on this network may have used it. The window resets at 21:55:54 local time.
- Unauthenticated access allows 60 requests per hour. A fresh import of a small repository costs about 12 requests. A cached re-import costs 6.
- All claim evidence is still from synthetic records or from a bounded capture of one repository. No claim has been produced from real data.
- Authors are `null`. Decision records cannot support a maintainer rationale until a later milestone defines how authorship is established, and it will not be inferred from the last commit that touched a file.
- The 30-file and 100 KiB limits are for static analysis. Every collection is marked `suitable_for_repair = 0`, and the database refuses anything else.
- The CI workflow `.github/workflows/ci.yml` has not run on GitHub and its action versions are unverified.
- Prior-session records (Kiro CLI and Codex) are as recorded in the workspace, and no transcripts exist here. See `docs/build-log.md`.
- Docker Desktop is installed, but its daemon was not running. Needed for milestone 1.5.
- The Devpost rules page returned HTTP 403 to my fetch tool. Needed before submission.

## Using a GitHub token (only if you want one)

You do not need a token yet. Recorded fixtures cover the routine tests, and there is room for a few live imports per hour. If you want more live imports, create a fine-grained personal access token for **public repositories, read-only, with no extra permissions** (in GitHub: Settings, Developer settings, Personal access tokens, Fine-grained tokens; the exact menu names may differ). Do not paste it into chat.

The tools read it only from the `GITHUB_TOKEN` environment variable. They do not read `.env` files. In your own terminal window, not through Kiro:

```powershell
# PowerShell: prompts without echoing, valid only in this window
$env:GITHUB_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host -AsSecureString 'GitHub token')).Password
npm run revenant -- rate-limit      # should now show "token set" and 5000 as the limit
```

```sh
# Git Bash: valid only in this window. The token stays out of your shell history with the leading space.
 read -rs GITHUB_TOKEN && export GITHUB_TOKEN
```

The token is sent only to `api.github.com`, and tests prove it is not written to the database, logs or API responses. Close the window to discard it. Revoke the token in GitHub settings when you are done.

## Files changed this session

Milestone 1 (committed in the milestone checkpoint): `package.json`, `package-lock.json`, `tsconfig.json`, `.env.example`, `.github/workflows/ci.yml`, `packages/contracts/**`, `apps/api/**`, `fixtures/github-recorded/node-sass-middleware/**`, `.kiro/specs/ingestion-foundation/*`, `.kiro/steering/*`, `docs/*`, `README.md`. Full list: `.kiro/specs/ingestion-foundation/tasks.md`.
Unchanged: `packages/domain/**`.

## Next concrete task

**Deliverable B: supported diagnosis and recovery information.**
- Build deterministic readers over the stored records that issue evidence IDs.
- Produce findings only through `createClaimReport`.
- Show each finding with its status (STATED, INFERRED or NO EVIDENCE) and a link to its exact lines in the source view.
- Derive ordered recovery steps from the findings.

After that comes deliverable C: the controlled repair demo, `revival-sass-demo`, with real isolated before-and-after runs.

## Disk and disposable assets (owner asked on November 23; nothing deleted)

Free space on C: was 14 GB (95% used). Each candidate below can be recreated from the committed evidence and pinned digests.

| Item | Size | Needed to reproduce milestone 1.5? |
|---|---|---|
| Docker image `node@sha256:9d2667…` (Node 24.22.3) | 1.65 GB | Can be re-pulled by digest. **Likely reused by deliverable C.** |
| Docker image `node@sha256:8f693e…` (Node 20.20.2) | 1.59 GB | Can be re-pulled by digest. Not needed for A, B or C. |
| `experiments/node-sass-middleware/work/` (inputs and raw outputs) | 142 MB | No. The evidence is committed in `runs/`, and the inputs can be re-acquired, although the npm registry may resolve to different versions later. |
| `%TEMP%/revenant-probe` (Node 24 zip and scratch installs) | 204 MB | No |
| `%TEMP%/revenant-ms15-static`, `%TEMP%/revenant-shots`, `%TEMP%/rev-*.cjs` | under 1 MB | No |

## Pending owner actions

- Review milestone 1 and say whether to proceed to milestone 1.5.
- Start Docker Desktop before milestone 1.5.
- Decide whether to create a GitHub token (optional, see above).
- Request Kiro credits. The blueprint gives December 2, 2026, 2:00 a.m. Dhaka time as the deadline. I could not check this on Devpost.
