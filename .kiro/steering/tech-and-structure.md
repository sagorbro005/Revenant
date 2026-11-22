# REVENANT stack, structure and commands

## Verified environment (November 22, 2026, owner's Windows machine)

- Node 22.23.2 is installed. Node 24.22.3 was used from a scratch directory for checks. Supported range: `>=22.18` (native TypeScript type stripping), CI target Node 22 and 24.
- npm 12.0.1 blocks dependency install scripts unless approved. Do not approve scripts for dependencies without recording why in `docs/roadmap.md`.
- Docker Desktop is installed. Its daemon was not running during the last check. Docker is not needed before the repair milestone.
- Git Bash on Windows. Use forward slashes. Never use `cd`; pass `cwd`.

## Stack

TypeScript (strict, no emit; Node strips types at runtime, so use erasable syntax only: no `enum`, no parameter properties, no namespaces). npm workspaces. Fastify 5 and Zod 4 for the API. better-sqlite3 for persistence. React and Vite for the UI (later). Official MCP TypeScript SDK (later). Details and rationale: `docs/roadmap.md`.

Use `node:test` and `node:assert/strict` for non-UI tests unless a spec says otherwise. Relative imports include the `.ts` extension.

## Layout

```
packages/domain/      evidence gate (existing, public API frozen unless a spec changes it)
packages/contracts/   Zod schemas shared by API and clients (planned, milestone 1)
apps/api/             Fastify API, SQLite, read-only GitHub ingestion, CLI (planned, milestone 1)
apps/web/, apps/mcp/, apps/worker/   later milestones
fixtures/             labelled synthetic and recorded data only
docs/                 roadmap, status, build log, decisions
.kiro/specs/<name>/   requirements.md, design.md, tasks.md, one spec per milestone
```

## Commands that exist today

```sh
npm test --prefix packages/domain     # 38 tests, no install step
```

Commands for later milestones are listed in `docs/STATUS.md` only after they exist and have been run.

## Conventions

- Parameterized SQL only. Validate every external input with Zod at the boundary. Derive API URLs from values returned by GitHub, never from user text.
- Secrets come from the environment (`GITHUB_TOKEN`, later others). Never log, persist, echo or commit them. Provide `.env.example` with names only.
- Tests that touch GitHub use recorded or synthetic transports. Live-network tests are opt-in and never part of `npm test`.
- Every claim-affecting change needs tests for missing, conflicting and unrelated evidence.
- Dependencies: check the registry for the current version and `engines` before adding. Prefer the standard library when it is enough.
