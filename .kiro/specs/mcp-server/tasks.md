# Milestone 6: tasks and results

Status: **implemented and tested locally, November 23, 2026. Kiro connection pending one owner step (below).** Not pushed or published.

## Tasks

- [x] 1. Choose the SDK. `@modelcontextprotocol/server` 2.4.0 is the stable v2 line, and its `serveStdio` serves 2025-era clients. 14 packages were added with `--ignore-scripts`, none with an install script. zod stays at a single 4.6.7.
- [x] 2. Read-only API client (`apps/mcp/src/api.ts`).
  - Loopback-only base URL.
  - GET only, 20 s timeout, 8 MiB response cap, redirects refused.
  - Every JSON response is validated with `@revenant/contracts`. A mismatch is refused (`contract_mismatch`), never reported.
- [x] 3. Seven tools (`apps/mcp/src/tools.ts`), all `readOnlyHint: true`, with Zod-validated inputs:
  - `list_projects`, `get_revival_report`, `search_project_evidence`, `get_recovery_plan`;
  - `check_project_drift` (`unavailable`), `get_last_known_good_state` (`unknown`, `lastKnownGood: null`);
  - `verify_repair` (retrieve and re-check only).
- [x] 4. Shared policy reuse. `summarizeRun` moved into `@revenant/domain`, and the API now uses it too. `verify_repair` re-derives the verdict with `verdictFor` from the stored check results and the receipt's identity comparison. Receipt contract schemas were added to `@revenant/contracts`.
- [x] 5. Tests (`apps/mcp/test/mcp.test.ts`, 18). A real MCP client, connected in memory, talks to the server, which talks to the **real API app** (Fastify inject, no network) seeded from the recorded capture. The demo uses the scripted fake runner, moved unchanged to `apps/api/test/support/fake-runner.ts`. The tests cover:
  - tool discovery, read-only annotations, names valid for Kiro;
  - findings identical to the web API's;
  - citations and permalinks;
  - ID validation before any request;
  - search paging, kind filter and input limits;
  - recovery steps identical to the API's;
  - unavailable/unknown tools;
  - `verify_repair`: none, validated, tampered log, tampered receipt, edited verdict, imported project;
  - contract mismatch;
  - loopback-only startup;
  - a real stdio child process.
- [x] 6. Mutation checks: 10 of 10 caught. The first run left a receipt-hash mutation alive; a tampered-receipt test was added.
- [x] 7. Configuration.
  - `apps/mcp/kiro-mcp.json` is the Kiro server entry.
  - `.kiro/steering/revenant-mcp.md` covers how to paraphrase tool output.
  - Root script: `npm run mcp`.
  - **Not done by the agent:** the agent's write to `.kiro/settings/mcp.json` was blocked by a Kiro permission rule. The owner must copy `apps/mcp/kiro-mcp.json` to `.kiro/settings/mcp.json` or add it through Kiro's MCP settings.
- [x] 8. Real stdio calls (`node scripts/mcp-demo.ts`) against the running API with the workspace database. The server was started with the same command and args as the Kiro entry. Results are below.
- [ ] 9. **Calls from Kiro itself.** Pending task 7's owner step. Kiro's docs say config changes apply between turns.

## Real stdio results (November 23, 2026, Node 22.23.2, API at 127.0.0.1:4180)

- `list_projects`: 5 stored projects. The demo is named separately as SYNTHETIC.
- `get_revival_report` on `col_4cc22a15c31f4efdecce3016` (sass/node-sass-middleware, live GitHub read, pinned `f6c19edc966b73805c16755aabd201eef4fcc377`):
  - STATED `module_import` at `middleware.js` line 3 (https://github.com/sass/node-sass-middleware/blob/f6c19edc966b73805c16755aabd201eef4fcc377/middleware.js#L3);
  - NO EVIDENCE `selection_rationale`.
- `search_project_evidence` `require('node-sass')`: 1 match, `middleware.js:3  var sass = require('node-sass'),` (6 stored files searched).
- `get_recovery_plan`: 3 steps. 1 proposed (confirm the reason for the dependency); 2 not available (reproduce in an isolated runner; collect CI history).
- `check_project_drift`: `unavailable`. `get_last_known_good_state`: `unknown`.
- `verify_repair` with that project: `not_available`.
- `verify_repair` (latest): `ver_c5712f8db2ec05ef2bf800c0`, SYNTHETIC fixture, verdict restored, 4/4 client-side checks:
  - the receipt SHA-256 recomputes;
  - the receipt is version 3;
  - all 7 retained logs match;
  - the shared policy gives "restored".

## Automated checks

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| contracts / domain / api / mcp / web | 55 / 132 / 163 / 18 / 36 = 404 | same 404 |
| typecheck | 0 | not run |
| web build, smoke (Edge) | builds, 20/20 | not run |

## Limits

- The MCP server needs the local API running. It cannot start imports or verification runs, by design.
- Search is literal, case-insensitive substring search over at most the 30 stored files of a bounded collection. It reads each file through the API on every call.
- Drift and last-known-good analysis do not exist. Their tools say so.
- Hosting, a hosted API target and session credentials are out of scope; they need owner approval.
- Kiro can paraphrase tool output in chat. The evidence guarantee covers the tool outputs, and the steering file asks Kiro to keep the labels.
