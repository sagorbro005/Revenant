# REVENANT

REVENANT helps maintainers investigate broken repositories and verify a repair. The first implemented component is the TypeScript evidence gate in `packages/domain`.

## Run the evidence tests

Use Node.js 22.23 or 24. From the repository root, run the following command. This milestone has no package dependencies to install.

```sh
npm test --prefix packages/domain
```

The public entry point is `createClaimReport(scope, store, request)`. The application supplies the repository, pinned revision and evidence store. The untrusted caller supplies a claim kind and evidence IDs. A successful report contains a sourced observation, a bounded inference or a scoped search result. Invalid proposals return a rejection that callers must keep out of published reports.

The suite uses synthetic records. For example, a compiler import supports an observation about the source file. Asking for the maintainer's reason requires a separately attributed decision record. Live GitHub ingestion, the browser interface and repair execution are planned in [the project blueprint](./REVENANT-Kiroween-2026-Plan.md).

## Kiro development

On November 22, 2026, Kiro CLI 3.5.0 generated the [feature spec](./.kiro/specs/evidence-gate/requirements.md), domain implementation and tests from the [feature request](./.kiro/prompts/evidence-gate.md). Codex prepared that request, configured the workspace agent, and ran the test suite independently. The [task record](./.kiro/specs/evidence-gate/tasks.md) tracks verification.

In Kiro CLI, open this repository and start the configured agent with `kiro-cli chat --v3 --agent evidence-engineer`. The agent's write permissions cover the evidence spec and domain package. Use the public test command above after a change.
