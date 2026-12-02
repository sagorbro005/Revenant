# REVENANT

> Bring dead software back to life. Never resurrect a lie.

REVENANT investigates abandoned public GitHub repositories and helps restore them with verifiable evidence. Every claim it shows comes from a shared evidence gate that re-reads the cited bytes and labels the result **STATED** (the cited record says this), **INFERRED** (an interpretation with stated limits) or **NO EVIDENCE** (the question was asked and the searched records do not answer it). It was built for Kiroween 2026 (category: Resurrection).

## What works (November 29, 2026)

| Component | State |
|---|---|
| Evidence gate (`packages/domain`) | The only place claim logic lives. API, web UI and MCP serialize its output. Fails closed: wrong repository or revision, digest mismatch, wrong span, wrong source kind or unestablished context are rejected, never published. |
| Read-only GitHub ingestion, SQLite, CLI and local API (`apps/api`) | GET-only requests to `api.github.com`, Zod-validated, with a 45-request budget. A collection pins the default-branch head and stores up to 100 commits, tags, releases and at most 30 selected files of up to 100 KiB, each with its digest. Immutable records. |
| History archaeology (milestone 2) | One page of push workflow runs on the default branch, job details of up to 8 candidate runs, one page of pull requests and one page of issues. A first-parent commit timeline (`GET /api/collections/:id/history`). Pull requests link to commits only through GitHub metadata: "merged" when their merge commit is in the window, "PR head" when their head commit is. An unmerged pull request's test-merge SHA is never used. |
| Findings | Imports of declared dependencies, Node.js and root Python (STATED; a Python import counts only as a column-0 statement outside strings, docstrings, brackets and continuations, and distribution names are not guessed, so `python-dotenv` is not matched to `import dotenv`); the reason for an imported dependency (STATED from an accepted decision record, else NO EVIDENCE); a declared runtime versus the CI runtime (INFERRED): documentation, `package.json` `engines.node`, `.nvmrc` or `.node-version` against `actions/setup-node`, and documentation or `pyproject.toml` `requires-python` against `actions/setup-python`, single pinned versions only; documented versus imported adapter, for Sass compilers and SQL drivers (INFERRED); **last known good** (STATED only "within the scanned history": the nearest first-parent commit whose push run and every job of it succeeded, as GitHub recorded it; otherwise NO EVIDENCE with the scanned range and rejected runs). Recovery steps are proposals and are never executed. |
| Browser interface (`apps/web`) | Import a public repository (marked "Static investigation only": imported code is never executed or automatically repaired); collection page with coverage, an explicit "Not known" list, findings led by Last known good and Drift, a keyboard-accessible project history timeline, a **Gate audit trail** of every listed request the gate refused (kind, subject, rejection code, cited line, reason), a source view that opens each citation at its exact lines, and three exports built in the browser from the validated API responses: **Export Evidence Dossier (Markdown)**, **Export Audit JSON** and **Copy Kiro Repair Brief**. |
| Controlled repair demo (`/demo`, labelled **Try a sample repair** in the UI) | For the labelled **SYNTHETIC fixture** `revival-sass-demo` only. **Run sample repair** runs the before and after checks in offline, non-root containers on a pinned Node 24.22.3 image, shows the measured failure, the patch and its digest, the verdict, and a receipt. The fixture is broken on purpose; it is not a discovered failure. |
| MCP server (`apps/mcp`) | Seven read-only tools over stdio, against the running API: `list_projects`, `get_revival_report`, `search_project_evidence`, `get_recovery_plan`, `check_project_drift`, `get_last_known_good_state`, `verify_repair`. `verify_repair` retrieves and re-checks an existing demo verification and never starts a run. Called from Kiro itself on November 29 ([build log, session 22](./docs/build-log.md)). |

## What it does not do

- **Imported repositories get static analysis only.** No imported code is installed, built or run. REVENANT never says an imported project is broken or fixed.
- **The only verified repair is the SYNTHETIC fixture's.** The real candidate `sass/node-sass-middleware` passed unmodified on Node 24, so no real failure was demonstrated ([docs/demo-feasibility.md](./docs/demo-feasibility.md)).
- Collections are bounded and marked `suitable_for_repair = 0`; they are never repair inputs.
- Last known good reports what GitHub recorded for a run. REVENANT does not run historical revisions. Coverage is bounded, so a result holds only within the scanned history.
- Drift compares records at the pinned commit only. Changes across history are not analysed.
- Authors are `null`: file contents do not establish who wrote them.
- Unauthenticated GitHub access allows 60 requests per hour; a fresh small import used 15 on `sass/node-sass-middleware`.

## Try it

Node.js 22.18 or newer (tested on 22.23.2 and 24.22.3). The controlled repair demo also needs Docker Desktop running and the pinned runner image:

```sh
docker pull node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496
```

```sh
npm ci --ignore-scripts
npm test                    # 749 tests (including fast-check property tests), no network
npm run typecheck           # strict TypeScript, 0 diagnostics
npm run readiness           # read-only report: Node, dependencies, web build, LICENSE, Docker, image, API, runner lock

# Offline replay of real recorded captures. Creates ./data/revenant.db (git-ignored).
npm run revenant -- import --recorded node-sass-middleware
npm run revenant -- import --recorded node-sass-middleware-m2   # also has CI runs, pull requests and issues
npm run revenant -- list

# Browser interface and API together on http://127.0.0.1:4180
npm run start

# Live, read-only requests. 60 per hour without a GITHUB_TOKEN.
npm run revenant -- rate-limit
npm run revenant -- import https://github.com/sass/node-sass-middleware
```

Manual browser checks (need Edge or Chrome): `node scripts/smoke-web.mjs` (after `npm run build:web`) and `node scripts/accept-web.mjs [--skip-import] [--skip-demo]` against a running server. Without `--skip-demo` it runs real containers.

The recorded captures in [fixtures/github-recorded/node-sass-middleware](./fixtures/github-recorded/node-sass-middleware/ATTRIBUTION.md) (November 22) and [fixtures/github-recorded/node-sass-middleware-m2](./fixtures/github-recorded/node-sass-middleware-m2/ATTRIBUTION.md) (November 29) are real third-party data, redistributed under sass/node-sass-middleware's own MIT license (reproduced in each ATTRIBUTION.md), with their capture times. They are not evidence that the project is broken. GitHub listed no push workflow runs for it, so its last known good is NO EVIDENCE.

## Use it from Kiro (MCP)

1. Start the API: `npm run start`.
2. Add the `revenant` server to Kiro. `apps/mcp/kiro-mcp.json` has the entry with relative paths; `node scripts/kiro-mcp-config.mjs` prints it with absolute paths for this machine. Put it in `.kiro/settings/mcp.json` (machine-specific, not tracked) or in Kiro's MCP settings.
3. Ask Kiro to call `list_projects`, then the other tools with a `projectId`. `.kiro/steering/revenant-mcp.md` tells the agent how to report the results: keep the labels, cite paths and lines as given, and call the demo a SYNTHETIC fixture.

## Run the evidence tests

```sh
npm test --prefix packages/domain
```

On November 30, 2026 this ran 264 tests, all passing, on Node 22.23.2 and 24.22.3 (38 on November 22). The public entry point is `createClaimReport(scope, store, request)`. The application supplies the repository, pinned revision and evidence store. The untrusted caller supplies only a claim kind and evidence IDs; it can never supply quotes, URLs, SHAs or line numbers.

## Rules

The project rules are in [.kiro/steering/revenant-rules.md](./.kiro/steering/revenant-rules.md). In short: the application validates evidence itself, the model never supplies citations, repository contents are untrusted, imported code never runs on the developer's host, and nothing is published or paid for without the owner's approval.

## How it was built

Kiro specs for each milestone are in [.kiro/specs/](./.kiro/specs/) (requirements, design, tasks with test results), the steering rules in [.kiro/steering/](./.kiro/steering/), hooks in [.kiro/hooks/](./.kiro/hooks/), and a custom agent in [.kiro/agents/evidence-engineer.json](./.kiro/agents/evidence-engineer.json). [docs/build-log.md](./docs/build-log.md) records what Kiro, Codex and the owner actually did, session by session. Status and limits: [docs/STATUS.md](./docs/STATUS.md). Submission text: [docs/devpost-submission.md](./docs/devpost-submission.md). Plan: [docs/roadmap.md](./docs/roadmap.md) and the original blueprint [REVENANT-Kiroween-2026-Plan.md](./REVENANT-Kiroween-2026-Plan.md).

License: MIT ([LICENSE](./LICENSE)). The CI workflow in `.github/workflows/ci.yml` has not run on GitHub.
