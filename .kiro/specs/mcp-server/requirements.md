# Milestone 6: local REVENANT MCP server

Approval: the owner's message of November 23, 2026 authorized local implementation, configuration and testing in Kiro. It does not authorize hosting costs, public publishing or deployment. The owner set these requirements directly, so they were implemented without a separate design review.

## Requirements

- **MCP-1 Local stdio server.** The server uses the official MCP TypeScript SDK and is configured in `.kiro/settings/mcp.json`. It talks only to the local REVENANT API on a loopback address. A non-loopback API URL is refused at startup.
- **MCP-2 One policy.** Every tool serializes what the API returns, after validating it against `@revenant/contracts`, the same schemas the web UI uses. No claim logic lives in the MCP server. A response that does not match the contract is refused, not repaired.
- **MCP-3 Honest capability.** Tools return working results only for what exists:
  - stored projects;
  - the evidence-gated report;
  - bounded literal search over stored source files;
  - recovery steps, with their availability;
  - existing verification results for the synthetic demo.

  Drift and last-known-good tools return explicit `unavailable` / `unknown` results until those analyses exist. They never return a guessed SHA or state.
- **MCP-4 `verify_repair` never executes.** It retrieves an existing verification and validates it on the client side:
  - the response contract;
  - the receipt SHA-256, recomputed;
  - each retained log fetched and re-hashed;
  - the verdict re-derived with the shared domain policy from the stored check results and identity comparison.

  It never starts a run and never executes repository code. For an imported repository it says repair verification is not available.
- **MCP-5 Safety.**
  - Every tool is read-only (`readOnlyHint: true`).
  - Inputs are validated with Zod: IDs by pattern, query length, page size.
  - Repository text in results is labelled untrusted.
  - Logs go to stderr, and stdout carries only the protocol.
  - No tokens are read or forwarded.
- **MCP-6 Demonstration.** Actual calls from Kiro retrieve a report, project evidence, recovery steps and the demo verification. The results and limitations are recorded in `docs/build-log.md`.
