# REVENANT

> Bring dead software back to life. Never resurrect a lie.

REVENANT investigates abandoned public GitHub repositories and helps restore them with verifiable evidence. It is under construction for Kiroween 2026.

## Current status (November 22, 2026)

| Component | State |
|---|---|
| Evidence gate (`packages/domain`) | Implemented. Uses **synthetic** records only. |
| GitHub ingestion, persistence, API | Not implemented. Milestone 1 spec is drafted and awaiting review. |
| Browser interface | Not implemented. |
| Repair execution in an isolated runner | Not implemented. |
| MCP server | Not implemented. |

REVENANT has not analyzed a real repository yet. Details: [docs/STATUS.md](./docs/STATUS.md). Plan and changes from the blueprint: [docs/roadmap.md](./docs/roadmap.md). Original blueprint: [REVENANT-Kiroween-2026-Plan.md](./REVENANT-Kiroween-2026-Plan.md).

## Run the evidence tests

Use Node.js 22.18 or newer (tested on 22.23.2 and 24.22.3). From the repository root, run the following command. This milestone has no package dependencies to install.

```sh
npm test --prefix packages/domain
```

On November 22, 2026 this ran 38 tests with 38 passing on both Node versions above.

The public entry point is `createClaimReport(scope, store, request)`. The application supplies the repository, pinned revision and evidence store. The untrusted caller supplies a claim kind and evidence IDs. A successful report contains a sourced observation, a bounded inference or a scoped search result. Invalid proposals return a rejection that callers must keep out of published reports.

The suite uses synthetic records. For example, a compiler import supports an observation about the source file. Asking for the maintainer's reason requires a separately attributed decision record.

## Rules

The project rules are in [.kiro/steering/revenant-rules.md](./.kiro/steering/revenant-rules.md). In short: the application validates evidence itself, the model never supplies citations, repository contents are untrusted, imported code never runs on the developer's host, and nothing is published or paid for without the owner's approval.

## Kiro development

On November 22, 2026, Kiro CLI 3.5.0 generated the [feature spec](./.kiro/specs/evidence-gate/requirements.md), domain implementation and tests from the [feature request](./.kiro/prompts/evidence-gate.md). Codex prepared that request, configured the workspace agent, and ran the test suite independently. The [task record](./.kiro/specs/evidence-gate/tasks.md) tracks verification. These details come from the workspace records. See [docs/build-log.md](./docs/build-log.md) for what is and is not verified.

In Kiro CLI, open this repository and start the configured agent with `kiro-cli chat --v3 --agent evidence-engineer`. The agent's write permissions cover the evidence spec and domain package. Use the public test command above after a change.

The next milestone is specified in [.kiro/specs/ingestion-foundation/](./.kiro/specs/ingestion-foundation/requirements.md).
