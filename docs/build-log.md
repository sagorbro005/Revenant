# Build log: actual Kiro usage and contributions

Only what was actually done. Add an entry at the end of every session.

Each claim carries one of three labels:

- **Recorded**: stated in a workspace document. I read the document.
- **Inspected**: I opened the artifact and saw it. For example, a file exists and has the described content.
- **Reproduced**: I ran the action myself and observed the result.

The repository has no session transcripts. That neither confirms nor refutes earlier work. Records from earlier sessions are preserved as written, and the labels below only say how much I could check.

## Kiro features actually used so far

| Feature | Used | Basis |
|---|---|---|
| Kiro CLI 3.5.0 chat with a custom agent | Yes | Recorded in `.kiro/specs/evidence-gate/tasks.md` and README. Inspected: `.kiro/agents/evidence-engineer.json`, `.kiro/prompts/evidence-gate.md` and the generated files exist. Reproduced: `kiro-cli --version` prints 3.5.0. |
| Kiro specs | Yes | `.kiro/specs/evidence-gate/` (CLI session, recorded), `.kiro/specs/ingestion-foundation/` (IDE session, this log) |
| Steering | Yes, created November 22, 2026 | `.kiro/steering/` (IDE session) |
| Hooks | Not yet | |
| MCP | Not yet | |
| Property-based tests | Not yet | |

## Sessions

### 1. Evidence gate, before the local git history, November 22, 2026 (prior-session record)

Who and what, as recorded in `.kiro/specs/evidence-gate/tasks.md` and the README:

- **Codex** (recorded): prepared the request in `.kiro/prompts/evidence-gate.md`, configured the `evidence-engineer` agent, reviewed the output and ran the test suite independently. Its first independent run was 29 tests on Node 22.23.2 and 24.22.3.
- **Kiro CLI 3.5.0** (recorded): generated the spec, the domain implementation and tests. A second CLI session implemented review follow-ups and added nine regression tests. Recorded result: 38 of 38 on both runtimes.
- **Human**: the product brief and blueprint, and direction to Codex.

What I could check afterwards:

| Claim | Label |
|---|---|
| The CLI sessions and Codex's work happened as described | Recorded only. No transcripts to inspect. |
| The spec, code, tests, agent file and prompt exist with the described content | Inspected |
| The Kiro CLI version in the record is installed here | Reproduced (`kiro-cli --version`: 3.5.0) |
| 38 of 38 tests pass on Node 22.23.2 | Reproduced |
| 38 of 38 tests pass on Node 24.22.3 | Reproduced (official zip, SHA-256 checked) |
| Strict type check, zero diagnostics | Reproduced (TypeScript 7.0.2, on a copy, since the workspace had no tsconfig then) |

The work was imported unchanged into git as commit `835baa7`.

### 2. Inspection, baseline, roadmap and milestone 1 spec, November 22, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Sonnet 5.5.
- Agent did: read the workspace, ran the baseline (above), probed package versions and SQLite options, read public metadata of `sass/node-sass-middleware`, created the local git repository and its first two commits, wrote the steering files, `docs/roadmap.md`, `docs/STATUS.md`, this log, the first draft of the milestone 1 spec and the README status section.
- Human did: set the product direction, the ten rules, the scope and the workflow.
- Commits: `835baa7` (baseline import), `580c355` (docs and draft spec).

### 3. Milestone 1 implementation, November 22, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Sonnet 5.5. No sub-agent was used.
- **Human did**: reviewed the draft spec and gave decisions (accepted D1 to D6 subject to checks, no GitHub token for now, approved the read-only capture of `sass/node-sass-middleware` with attribution, kept the 30 file and 100 KiB defaults, kept authors null). Required six design corrections (content versus collection identity, tags and releases as observations, derived parent-in-window, precise idempotency, two-stage selection, replay must not use captured rate limits). Moved the demo feasibility experiment to follow milestone 1.
- **Agent did**: updated the requirements, design and tasks; installed fastify 5.12.8, zod 4.6.7, better-sqlite3 13.2.0, typescript 7.0.2, @types/node 22.20.5, @types/better-sqlite3 9.6.0 (exact versions, registry checked, no install scripts); wrote `packages/contracts` and `apps/api` and 198 tests of which 160 are new; ran six mutation checks; ran the bounded live capture; wrote the fixture attribution; smoke-tested the running server; updated the docs.
- **Reproduced by the agent in this session**: all test and type-check results in `docs/STATUS.md`, the live capture, the offline replay, the live re-import and the HTTP smoke test, which failed with `rate_limited` as described there.
- **Not done**: no push, no publish, no spend, no hook, no MCP call, no property-based tests, no Docker, no run of imported repository code. The CI workflow was written but never run.
- Kiro features used this session: steering files (loaded in the IDE), spec files. I did not verify that the steering files were included in my own context beyond their presence on disk.
- Where the agent made mistakes and fixed them: a wrong expectation in the URL test (`//a/b` is `extra_path`), a wrong assertion about a clean repository's coverage, a case-sensitivity bug in a test double, a guard that threw synchronously instead of rejecting, and a Fastify default parser that accepted `text/plain`. All were found by running tests.

### 4. Milestone 1.5 specification, November 22, 2026

- Tool: Kiro IDE agent. Model as reported by the session: Claude Opus 5.5.
- Human did: asked for the feasibility experiment, with its ten requirements and the decision rules.
- Agent did (reproduced): checked Docker (client 29.9.2, engine stopped); read the recorded capture; read 12 test and config files from `raw.githubusercontent.com` as text, verifying each blob SHA against the pinned tree; read npm metadata for `node-sass` and `sass`; listed the node-sass v9.0.0 release assets (1 API request); read the Node.js release status. Retried the milestone 1 HTTP live-import smoke test once, and it completed. Wrote `.kiro/specs/demo-feasibility/`.
- Not done: no container run, no imported code executed, no repair written.
