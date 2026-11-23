# Milestone 6 design

## Shape

```
Kiro --stdio--> apps/mcp/src/main.ts --HTTP (loopback only)--> REVENANT API (npm start) --> domain gate, SQLite, demo service
```

This follows the blueprint: the MCP adapter calls the same REST service as the browser. Alternative considered: open the SQLite database and the demo service directly from the MCP process. That needs no running server, but it means a second writer process on the database and a second path to the verification data. It was rejected because the web app and MCP would no longer be guaranteed to see the same validated records.

## Packages

- `@modelcontextprotocol/server` 2.4.0 (stable v2 line; zod ^4.2, which matches the repository's zod 4.6.7). `serveStdio` serves 2025-era clients by default, so the Kiro client's protocol version does not need to be known in advance.
- `@modelcontextprotocol/client` 2.4.0, dev only, for the protocol tests.
- Both installed with `--ignore-scripts`. None of the 14 added packages declares an install script.

## Tools

| Tool | Input | Source | Result |
|---|---|---|---|
| `list_projects` | none | `GET /api/collections` | stored collections with data origin and pinned SHA; the synthetic demo is named separately |
| `get_revival_report` | `projectId` | collection + findings | pinned revision, coverage, gate findings verbatim, checked-but-unpublished counts, repair state (not available for imported repositories) |
| `search_project_evidence` | `projectId, query, kind?, limit?, cursor?` | records + record bytes | literal, case-insensitive line matches in integrity-verified stored files, with record ID, path, line, permalink; labelled search results, not findings |
| `get_recovery_plan` | `projectId` | findings `steps` | ordered steps with basis, expected outcome, verification and availability |
| `check_project_drift` | `projectId` | collection (existence and coverage) | `status: "unavailable"`, with reason and the coverage gaps that block it |
| `get_last_known_good_state` | `projectId` | collection (existence, CI coverage) | `status: "unknown"`, with reason; no SHA |
| `verify_repair` | `verificationId?`, `projectId?` | demo verification, receipt, logs | stored verdict plus client-side validation results; `not_available` for imported projects; never starts a run |

## Validation in `verify_repair`

1. Parse the verification with `VerificationSchema`, and the receipt's identity comparison with `IdentityComparisonSchema`.
2. Recompute `sha256(JSON.stringify(receipt))` and compare it with `receiptSha256`.
3. Fetch every retained log, hash the bytes, and compare the hash and size with the advertised values.
4. Re-derive the verdict with `verdictFor(summarizeRun(before), summarizeRun(after), identityComparison)` from `@revenant/domain`, and compare it with the stored verdict.

If any step fails, the result is `integrity_failed` with the failing checks listed, and the stored verdict is reported only as "claimed".

`summarizeRun` moves from `apps/api/src/runner/demo.ts` into the domain package, so the API and MCP use one mapping.

## Configuration

`.kiro/settings/mcp.json` has server `revenant`, command `node`, args pointing at `apps/mcp/src/main.ts`, and env `REVENANT_API_URL=http://127.0.0.1:4180`. The read-only tools are auto-approved. The steering file `.kiro/steering/revenant-mcp.md` tells Kiro to keep the STATED / INFERRED / NO EVIDENCE labels and the synthetic label when it paraphrases tool output.
