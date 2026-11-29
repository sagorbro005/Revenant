# REVENANT

> Bring dead software back to life. Never resurrect a lie.

REVENANT investigates abandoned public GitHub repositories and helps restore them with verifiable evidence. It is under construction for Kiroween 2026.

## Current status (November 29, 2026)

| Component | State |
|---|---|
| Evidence gate (`packages/domain`) | Implemented. Tested with **synthetic** records. Unchanged since the baseline commit. |
| Read-only GitHub ingestion, SQLite persistence, local API and CLI (`apps/api`) | Implemented (milestone 1). Verified on synthetic data, one **real recorded capture** of `sass/node-sass-middleware`, and a live import within the rate limit. |
| Findings and recovery steps | Implemented (deliverable B): STATED, INFERRED and NO EVIDENCE results from the evidence gate, and proposed, never executed, recovery steps. |
| CI history, last known good, drift (milestone 2) | Implemented within fixed bounds. Imports also read one page of push workflow runs on the default branch, job details of up to 8 candidate runs, one page of pull requests and one page of issues. The evidence gate publishes **last known good** only as "within the scanned history": the nearest commit on the first-parent chain whose push run and every job of it succeeded, as GitHub recorded it. Otherwise it is NO EVIDENCE with the scanned range and the rejected runs. A second drift rule compares the documented adapter with the imported one (Sass compilers, SQL drivers). REVENANT does not run historical revisions. |
| Browser interface (`apps/web`) | Implemented (deliverable A). You can import a public repository, see its real metadata, coverage and an explicit "Not known" list, and open each stored source file at exact lines. Collection pages show evidence-gate findings (deliverable B) with exact cited lines, led by Last known good and Drift, and a keyboard-accessible project history timeline. |
| Controlled repair demo (`/demo`) | Implemented (deliverable C) for the **synthetic fixture** `revival-sass-demo` only. **Run verification** runs the real before and after checks in offline, non-root containers on Node 24.22.3, shows the measured failure, the patch and its digest, and the verdict, and offers a receipt. Each step's retained log bytes (capped at 256 KiB, labelled when capped) can be downloaded and match the digest in the receipt. The fixture is broken on purpose. It is not a discovered failure. The real candidate `sass/node-sass-middleware` passed unmodified on Node 24 ([docs/demo-feasibility.md](./docs/demo-feasibility.md)). |
| MCP server (`apps/mcp`) | Implemented locally (stdio, read-only, needs `npm start`). Tools: `list_projects`, `get_revival_report`, `search_project_evidence`, `get_recovery_plan`, `verify_repair` (retrieves and re-checks an existing demo verification; never runs anything), plus `check_project_drift` and `get_last_known_good_state`, which return the evidence gate's drift findings and last-known-good result verbatim. To use it in Kiro, copy `apps/mcp/kiro-mcp.json` to `.kiro/settings/mcp.json`. |

Imported repositories get static, evidence-gated findings only. The only verified repair is the synthetic demo fixture's. Collections are bounded static-analysis inputs and are never repair inputs. Details: [docs/STATUS.md](./docs/STATUS.md). Plan and changes from the blueprint: [docs/roadmap.md](./docs/roadmap.md). Original blueprint: [REVENANT-Kiroween-2026-Plan.md](./REVENANT-Kiroween-2026-Plan.md).

## Try it

Node.js 22.18 or newer (tested on 22.23.2 and 24.22.3).

```sh
npm ci --ignore-scripts
npm test                    # 614 tests (including fast-check property tests), no network
npm run typecheck           # strict TypeScript, 0 diagnostics

# Offline replay of a real recorded capture. Creates ./data/revenant.db (git-ignored).
npm run revenant -- import --recorded node-sass-middleware
npm run revenant -- import --recorded node-sass-middleware-m2   # also has CI runs, pull requests and issues
npm run revenant -- list

# Browser interface and API together on http://127.0.0.1:4180
npm run start

# Live, read-only requests. 60 per hour without a GITHUB_TOKEN.
npm run revenant -- rate-limit
npm run revenant -- import https://github.com/sass/node-sass-middleware

```

The recorded captures in [fixtures/github-recorded/node-sass-middleware](./fixtures/github-recorded/node-sass-middleware/ATTRIBUTION.md) (November 22) and [fixtures/github-recorded/node-sass-middleware-m2](./fixtures/github-recorded/node-sass-middleware-m2/ATTRIBUTION.md) (November 29, with workflow runs, pull requests and issues) are real third-party data with their license text and capture times. They are not evidence that the project is broken. GitHub listed no push workflow runs for it, so its last known good is NO EVIDENCE.

## Run the evidence tests

From the repository root, run the following command. It needs no install step.

```sh
npm test --prefix packages/domain
```

On November 22, 2026 this ran 38 tests with 38 passing on Node 22.23.2 and 24.22.3. On November 29, after milestone 2, it ran 251 tests with 251 passing on both versions.

The public entry point is `createClaimReport(scope, store, request)`. The application supplies the repository, pinned revision and evidence store. The untrusted caller supplies a claim kind and evidence IDs. A successful report contains a sourced observation, a bounded inference or a scoped search result. Invalid proposals return a rejection that callers must keep out of published reports.

The suite uses synthetic records. For example, a compiler import supports an observation about the source file. Asking for the maintainer's reason requires a separately attributed decision record.

## Rules

The project rules are in [.kiro/steering/revenant-rules.md](./.kiro/steering/revenant-rules.md). In short: the application validates evidence itself, the model never supplies citations, repository contents are untrusted, imported code never runs on the developer's host, and nothing is published or paid for without the owner's approval.

## Kiro development

On November 22, 2026, Kiro CLI 3.5.0 generated the [feature spec](./.kiro/specs/evidence-gate/requirements.md), domain implementation and tests from the [feature request](./.kiro/prompts/evidence-gate.md). Codex prepared that request, configured the workspace agent, and ran the test suite independently. The [task record](./.kiro/specs/evidence-gate/tasks.md) tracks verification. These details come from the workspace records. See [docs/build-log.md](./docs/build-log.md) for what is recorded, inspected and reproduced.

In Kiro CLI, open this repository and start the configured agent with `kiro-cli chat --v3 --agent evidence-engineer`. The agent's write permissions cover the evidence spec and domain package. Use the public test command above after a change.

Milestone 1 is specified in [.kiro/specs/ingestion-foundation/](./.kiro/specs/ingestion-foundation/requirements.md) and milestone 2 in [.kiro/specs/history-and-baseline/](./.kiro/specs/history-and-baseline/requirements.md), with test results in their `tasks.md`. The CI workflow in `.github/workflows/ci.yml` has not run on GitHub.
