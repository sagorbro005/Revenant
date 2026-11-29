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
- [x] 9. **Calls from Kiro itself.** Done November 29, 2026, about 07:55 to 08:00 UTC, after the owner configured the `revenant` server in Kiro. The Kiro IDE agent called all 7 tools through Kiro's MCP tool interface (no shell, no curl, no script), against the API on 127.0.0.1:4180:
  - `list_projects`: 6 stored projects (5 completed, 1 failed); the SYNTHETIC demo `revival-sass-demo` named separately, latest verification `ver_1482e449cc33e2202fa76265`, verdict restored.
  - On `col_83de5217c20a41ee86ee021f` (sass/node-sass-middleware, recorded capture replayed, collected 2026-11-29T07:53:58Z, analyzer `analysis/2`, observation fingerprint `ef238214…` as in the `node-sass-middleware-m2` capture):
    - `get_revival_report`: STATED `module_import` at `middleware.js` line 3; NO EVIDENCE `selection_rationale`; 55 unlisted gate rejections, 5 skipped candidates.
    - `search_project_evidence` "node-sass": 25 literal matches in 6 files, 20 shown (search hits, not findings).
    - `check_project_drift`: no drift finding, no suppressed drift candidate.
    - `get_last_known_good_state`: NO EVIDENCE; 38 chain commits scanned to `abeb9fcd5c42…`, stop `window_boundary`, 0 runs collected.
    - `get_recovery_plan`: 3 steps, 1 proposed, 2 not available.
  - `verify_repair` (latest): `ver_1482e449cc33e2202fa76265`, SYNTHETIC fixture, status `validated`, verdict restored, 7/7 client-side checks.

  Details: `docs/build-log.md` session 22.

## Fix after review of `b1df148`: run records reconciled with the receipt

The review changed only `verification.after.imageId` in a restored version 3 record, leaving the receipt and logs unchanged. `verify_repair` still reported restored, 4/4. I reproduced it as a test (status `validated`) before fixing.

- [x] 10. `recheck` now:
  - reconciles every before and after record with the hashed receipt: run ID, status, failed check, times, image ID, digests, patch, tests flag, node, network, and each step's name, command, exit code, seconds and retained-log record. It also checks the verdict, and that the profile digests equal the receipt's fixture and cache digests;
  - checks each reported command against its retained log's `+ command` header;
  - recomputes `compareIdentity` from the returned runs (via the shared `runIdentityOf`) and the receipt's execution profile, and requires the result to equal the receipt's comparison;
  - re-derives the verdict from that recomputed comparison.

  Any mismatch gives `integrity_failed`. The result reports the recomputed comparison, not the receipt's copy.
- [x] 11. Regressions (9). Each one edits the record while leaving the receipt and logs unchanged: after and before image ID, before fixture digest, after cache digest, after build command, after run ID, before build exit code. One test shows that a changed image ID flips the recomputed comparison and the verdict. One covers a reported command that differs from its log header, where the records and receipt agree with each other.
  - Mutation checks: 6 of 6 caught.
  - On real data: a scratch copy of `ver_c5712f8db2ec05ef2bf800c0` with only `after.imageId` changed now gives `integrity_failed`. These checks fail: records_match_receipt (`after.imageId`), identity_recomputed, and verdict_rederived (the policy gives `setup_failure`). The unmodified record still gives 7/7.

## Real stdio results (November 23, 2026, Node 22.23.2, API at 127.0.0.1:4180)

- `list_projects`: 5 stored projects. The demo is named separately as SYNTHETIC.
- `get_revival_report` on `col_4cc22a15c31f4efdecce3016` (sass/node-sass-middleware, live GitHub read, pinned `f6c19edc966b73805c16755aabd201eef4fcc377`):
  - STATED `module_import` at `middleware.js` line 3 (https://github.com/sass/node-sass-middleware/blob/f6c19edc966b73805c16755aabd201eef4fcc377/middleware.js#L3);
  - NO EVIDENCE `selection_rationale`.
- `search_project_evidence` `require('node-sass')`: 1 match, `middleware.js:3  var sass = require('node-sass'),` (6 stored files searched).
- `get_recovery_plan`: 3 steps. 1 proposed (confirm the reason for the dependency); 2 not available (reproduce in an isolated runner; collect CI history).
- `check_project_drift`: `unavailable`. `get_last_known_good_state`: `unknown`.
- `verify_repair` with that project: `not_available`.
- `verify_repair` (latest): `ver_c5712f8db2ec05ef2bf800c0`, SYNTHETIC fixture, verdict restored. First run: 4/4 client-side checks. After task 10: 7/7. The receipt SHA-256 recomputes; the receipt is version 3; the records equal the receipt; 7/7 logs match; 7/7 command headers match; the identity comparison is recomputed and confirmed; the shared policy gives "restored".

## Automated checks

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| contracts / domain / api / mcp / web (after task 10) | 55 / 132 / 163 / 27 / 36 = 413 | same 413 |
| typecheck | 0 | not run |
| web build, smoke (Edge) | builds, 20/20 | not run |

## Limits

- The MCP server needs the local API running. It cannot start imports or verification runs, by design.
- Search is literal, case-insensitive substring search over at most the 30 stored files of a bounded collection. It reads each file through the API on every call.
- Drift and last-known-good analysis do not exist. Their tools say so.
- Hosting, a hosted API target and session credentials are out of scope; they need owner approval.
- Kiro can paraphrase tool output in chat. The evidence guarantee covers the tool outputs, and the steering file asks Kiro to keep the labels.
