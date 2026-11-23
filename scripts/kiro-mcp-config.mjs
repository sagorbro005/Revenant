// Prints the Kiro MCP entry for this checkout with absolute paths (node executable and apps/mcp/src/main.ts), so the
// server does not depend on the working directory Kiro uses. Paste the output into .kiro/settings/mcp.json (workspace)
// or ~/.kiro/settings/mcp.json (user). Nothing is written: Kiro's settings are edited by the owner.
// Usage: node scripts/kiro-mcp-config.mjs [--check]   (--check starts the server from another directory and lists tools)
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const main = resolve(ROOT, 'apps', 'mcp', 'src', 'main.ts');
const base = JSON.parse(await (await import('node:fs/promises')).readFile(resolve(ROOT, 'apps', 'mcp', 'kiro-mcp.json'), 'utf8')).mcpServers.revenant;
const entry = { ...base, command: process.execPath, args: ['--disable-warning=ExperimentalWarning', main] };
console.log(JSON.stringify({ mcpServers: { revenant: entry } }, null, 2));

if (process.argv.includes('--check')) {
  const { Client } = await import('@modelcontextprotocol/client');
  const { StdioClientTransport } = await import('@modelcontextprotocol/client/stdio');
  const cwd = tmpdir();
  const client = new Client({ name: 'kiro-config-check', version: '0' });
  await client.connect(new StdioClientTransport({ command: entry.command, args: entry.args, env: { ...process.env, ...entry.env }, cwd, stderr: 'pipe' }));
  const { tools } = await client.listTools();
  console.error(`check: started from cwd ${cwd}; server ${client.getServerVersion()?.name}; ${tools.length} tools`);
  await client.close();
}
