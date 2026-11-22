# Build log: actual Kiro usage and contributions

Only what was actually done. Add an entry at the end of every session. Entries marked "recorded, not verified" come from workspace documents and not from session transcripts.

## Kiro features actually used so far

| Feature | Used | Where |
|---|---|---|
| Kiro CLI 3.5.0 chat with a custom agent | Yes, recorded, not verified | `.kiro/agents/evidence-engineer.json`, `.kiro/specs/evidence-gate/tasks.md`, README. `kiro-cli --version` printed 3.5.0 on this machine on November 22, 2026. |
| Kiro specs | Yes | `.kiro/specs/evidence-gate/` (CLI session), `.kiro/specs/ingestion-foundation/` (IDE session, draft) |
| Steering | Yes, created November 22, 2026 | `.kiro/steering/` |
| Hooks | Not yet | |
| MCP | Not yet | |
| Property-based tests | Not yet | |

## Sessions

### 1. Evidence gate (before the local git history), November 22, 2026
- Tool: Kiro CLI 3.5.0, `evidence-engineer` agent. Two sessions are recorded in `tasks.md`.
- Codex (recorded, not verified): prepared the request in `.kiro/prompts/evidence-gate.md`, configured the agent, reviewed the output and ran the tests independently. First run: 29 tests on Node 22.23.2 and 24.22.3.
- Kiro CLI (recorded, not verified): generated the spec, `packages/domain` and the first tests. A second session implemented review follow-ups and added nine regression tests. Recorded result: 38/38 on both runtimes.
- Human: the product brief, the blueprint, and direction to Codex.
- Imported unchanged into git as commit `835baa7`.

### 2. Inspection, baseline, roadmap and milestone 1 spec, November 22, 2026
- Tool: Kiro IDE agent. Model as reported by the session: Claude Sonnet 5.5.
- Done by the agent: read the workspace, ran the domain suite on Node 22.23.2 and 24.22.3, ran a strict type check with TypeScript 7.0.2 in a scratch directory, probed package versions and SQLite options, read public metadata of `sass/node-sass-middleware`, created the local git repository and the two commits, wrote the steering files, `docs/roadmap.md`, `docs/STATUS.md`, this log, the milestone 1 spec and the README status section.
- Done by the human: set the product direction, the ten rules, the scope and the workflow. Review of the milestone 1 spec is pending.
- Not done: no application code, no installs in the workspace, no live import, no hook, no MCP call, no push, no spending.
