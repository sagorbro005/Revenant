# REVENANT status

Last updated: November 22, 2026, after milestone 1.5 (demo feasibility). Update this file at the end of every milestone and every working session.

## Resume in a fresh chat

1. Read `.kiro/steering/*.md` (loaded automatically in Kiro), then this file, then `docs/roadmap.md`.
2. Milestone 1 (`.kiro/specs/ingestion-foundation/`) is implemented and verified locally.
3. **Milestone 1.5 is complete: no-go for `sass/node-sass-middleware` as a repair demo.** On Node 24.22.3 with a full toolchain, the unmodified repository installs (node-sass builds from source), lints and passes all 33 tests in two fresh offline containers. See `docs/demo-feasibility.md`. **The owner must choose the demo subject next** (Node 26 retry of the same candidate, or the labelled synthetic fixture). Do not start the UI or milestone 2 before that decision.
4. The original blueprint is `REVENANT-Kiroween-2026-Plan.md`. `docs/roadmap.md` lists where the work departs from it.

## What works and how to try it

All commands run from the repository root. Node 22.18 or newer. Install once with `npm ci --ignore-scripts` (no dependency install scripts are needed or approved).

| Component | State | Try it |
|---|---|---|
| Evidence gate (`packages/domain`) | Works, unchanged since the baseline commit. Tested with synthetic records, and its types accept real stored files. | `npm test --prefix packages/domain` |
| Repository URL intake (`packages/contracts`) | Works | `npm test --workspace @revenant/contracts` |
| Read-only GitHub client, SQLite persistence, collections, CLI, local API (`apps/api`) | Works on synthetic data, one real recorded capture, and live GitHub within the rate limit | commands below |
| Recorded capture of `sass/node-sass-middleware` | Real third-party data, replayable offline | `npm run revenant -- import --recorded node-sass-middleware` |

```sh
npm test                                   # 198 tests: domain 38, contracts 55, api 105. No network.
npm run typecheck                          # strict TypeScript 7.0.2, 0 diagnostics

# Offline, no network. Creates ./data/revenant.db (git-ignored).
npm run revenant -- import --recorded node-sass-middleware
npm run revenant -- list
npm run revenant -- show <collection-id>

# Live, read-only GET requests. 60 requests per hour without a token.
npm run revenant -- rate-limit
npm run revenant -- import https://github.com/sass/node-sass-middleware

# Local HTTP API on 127.0.0.1:4180 (runs until you stop it)
npm run serve
curl -s -X POST -H "content-type: application/json" -d '{"url":"https://github.com/sass/node-sass-middleware"}' http://127.0.0.1:4180/api/imports
curl -s http://127.0.0.1:4180/api/collections
```

What a collection tells you: pinned SHA, repository facts as GitHub reported them, commit window with parents, tags and releases as timestamped observations, up to 30 selected files with digests, an explicit list of what was omitted and why, a coverage row for each of eight sources (three are `not_collected`), the data origin (`live_github`, `recorded_github` or `synthetic_fixture`), three fingerprints, and `repair input NO`.

Not implemented: reports, claims from real data, baseline selection, CI runs, issues and PRs, the browser UI, the MCP server, repair execution and the runner, model-assisted proposals, deployment.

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

Owner decision on the demo subject (see "Proposed alternative" in `docs/demo-feasibility.md`):
1. One bounded retry of the same candidate on Node 26 LTS (one image pull, two runs, the harness and lockfile reused), or
2. the blueprint's synthetic fixture `revival-sass-demo`, clearly labelled.

How to reproduce milestone 1.5 (Docker Desktop must be running; about 3.2 GB of images):
```sh
cd experiments/node-sass-middleware
node --test test/*.test.ts            # isolation flags and normalizer, 21 tests
node controller.ts preflight          # pulls both pinned images, checks the toolchain offline
node controller.ts acquire-before     # network on, scripts off
node controller.ts run h1x historical # run IDs are single-use; pick new ones
node controller.ts run b1x before
node compare.mjs h1 b1x
```

## Pending owner actions

- Review milestone 1 and say whether to proceed to milestone 1.5.
- Start Docker Desktop before milestone 1.5.
- Decide whether to create a GitHub token (optional, see above).
- Request Kiro credits. The blueprint gives December 2, 2026, 2:00 a.m. Dhaka time as the deadline. I could not check this on Devpost.
