# REVENANT status

Last updated: November 22, 2026. Update this file at the end of every milestone and every working session.

## Resume in a fresh chat

1. Read `.kiro/steering/*.md` (loaded automatically in Kiro), then this file, then `docs/roadmap.md`.
2. The active spec is `.kiro/specs/ingestion-foundation/`. It is waiting for the owner's review. **Do not implement it before the owner approves.**
3. The original blueprint is `REVENANT-Kiroween-2026-Plan.md`. `docs/roadmap.md` lists where the work departs from it.

## What works and how to try it

| Component | State | Try it |
|---|---|---|
| Evidence gate (`packages/domain`) | Works on synthetic data | `npm test --prefix packages/domain` |

Not implemented: GitHub ingestion, persistence, API, UI, MCP server, repair execution and runner, model-assisted proposals, deployment. Nothing runs against a real repository yet.

## Checks run (November 22, 2026)

| Check | Result |
|---|---|
| `npm test --prefix packages/domain`, Node 22.23.2 | 38 tests, 38 pass, 0 fail, 0 skipped |
| Same suite, Node 24.22.3 (official zip, SHA-256 matched `SHASUMS256.txt`, run from a scratch directory) | 38 tests, 38 pass, 0 fail, 0 skipped |
| Strict `tsc --noEmit`, TypeScript 7.0.2, on a copy of `src` and `test` in a scratch directory | 0 diagnostics. There is no tsconfig in the workspace yet. |
| Workspace import of a `.ts` package through npm symlinks with Node type stripping, scratch directory | works on Node 22.23.2 and 24.22.3 |
| better-sqlite3 13.2.0 loads and creates an FTS5 table, scratch directory | works on Node 22.23.2 and 24.22.3 |
| Public read of `sass/node-sass-middleware` metadata | archived, MIT as reported by GitHub, default branch `master`. Not evidence of breakage. |

I have not run: any live import, Docker, any build of a third-party repository.

## Known limitations and blockers

- All evidence data is synthetic.
- The prior Kiro CLI session details are recorded in the workspace docs only. No transcripts are available here.
- Docker Desktop is installed, but its daemon was not running. Needed from milestone 4.
- The Devpost rules page returned HTTP 403 to the fetch tool. Needed before submission.
- Unauthenticated GitHub API limit is 60 requests per hour.
- The workspace had no git history before this session. The first commit is `835baa7`.

## Files changed this session

Committed in `835baa7` (existing work, unchanged): `.gitignore`, `.gitattributes`, README, plan, `.kiro/agents`, `.kiro/prompts`, `.kiro/specs/evidence-gate/*`, `packages/domain/*`.
Added after that: `.kiro/steering/{revenant-rules,tech-and-structure,workflow}.md`, `.kiro/specs/ingestion-foundation/{requirements,design,tasks}.md`, `docs/{roadmap,STATUS,build-log}.md`, README (status section). No code changed.

## Next concrete task

Owner reviews `.kiro/specs/ingestion-foundation/requirements.md` and `design.md` and answers the five numbered decisions at the end of the requirements. Then start task 1 (workspace foundation).

## Pending owner actions

- Review and approve milestone 1 requirements and design.
- Decide on a read-only `GITHUB_TOKEN`.
- Start Docker Desktop before milestone 4.
- Request Kiro credits. The blueprint gives December 2, 2026, 2:00 a.m. Dhaka time as the deadline. I could not check this on Devpost.
