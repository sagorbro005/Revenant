// REVENANT MCP server over stdio. stdout carries only the protocol; everything else goes to stderr.
// Usage (Kiro starts it from .kiro/settings/mcp.json): node apps/mcp/src/main.ts
// Environment: REVENANT_API_URL (default http://127.0.0.1:4180, loopback only).
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { RevenantApi, parseApiBase } from './api.ts';
import { createRevenantServer } from './tools.ts';

let base: URL;
try {
  base = parseApiBase(process.env['REVENANT_API_URL']);
} catch (e) {
  process.stderr.write(`revenant-mcp: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(2);
}
const api = new RevenantApi(base);
serveStdio(() => createRevenantServer(api));
process.stderr.write(`revenant-mcp: serving on stdio; REVENANT API ${api.origin} (read-only)\n`);
