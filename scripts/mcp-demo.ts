// Real MCP calls against the local REVENANT MCP server over stdio, started the way the Kiro config starts it
// (command "node", args from apps/mcp/kiro-mcp.json, cwd = repository root). Needs the API running (npm start).
// This is an MCP client script, not Kiro itself. Usage: node scripts/mcp-demo.ts [--out transcript.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const ROOT = resolve(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(resolve(ROOT, 'apps/mcp/kiro-mcp.json'), 'utf8')).mcpServers.revenant as { command: string; args: string[]; env: Record<string, string> };
const outArg = process.argv.indexOf('--out');
const out = outArg === -1 ? null : resolve(process.argv[outArg + 1]!);

const transport = new StdioClientTransport({
  command: config.command === 'node' ? process.execPath : config.command,
  args: config.args,
  // REVENANT_API_URL from the caller's environment overrides the config's value (for checks against another local API).
  env: { ...(process.env as Record<string, string>), ...config.env, ...(process.env['REVENANT_API_URL'] ? { REVENANT_API_URL: process.env['REVENANT_API_URL'] } : {}) },
  cwd: ROOT,
  stderr: 'pipe',
});
const client = new Client({ name: 'revenant-mcp-demo', version: '0.1.0' });
await client.connect(transport);
const transcript: Array<{ tool: string; arguments: Record<string, unknown>; isError: boolean; text: string }> = [];
const call = async (tool: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name: tool, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  const text = r.content.map((c) => c.text).join('\n');
  transcript.push({ tool, arguments: args, isError: r.isError === true, text });
  const cut = text.indexOf('\n\n');
  console.log(`\n=== ${tool} ${JSON.stringify(args)}${r.isError ? '  [isError]' : ''}\n${cut === -1 ? text : text.slice(0, cut)}`);
  return cut === -1 ? null : JSON.parse(text.slice(cut + 2));
};

try {
  const server = client.getServerVersion();
  const { tools } = await client.listTools();
  console.log(`server ${server?.name} ${server?.version}; ${tools.length} tools: ${tools.map((t) => t.name).join(', ')}`);
  const list = await call('list_projects');
  const projects = (list?.projects ?? []) as Array<{ projectId: string; repository: string; dataOrigin: string; status: string }>;
  const target = projects.find((p) => p.status === 'completed' && p.dataOrigin === 'live_github') ?? projects.find((p) => p.status === 'completed');
  if (target !== undefined) {
    const report = await call('get_revival_report', { projectId: target.projectId });
    for (const f of report?.findings ?? []) {
      const c = f.citations?.[0];
      console.log(`  ${f.status} ${f.kind}: ${c ? `${c.path} line ${c.startLine} ${c.url ?? ''}` : '(no citation: see searched records)'}`);
    }
    const search = await call('search_project_evidence', { projectId: target.projectId, query: "require('node-sass')", limit: 5 });
    for (const m of search?.results ?? []) console.log(`  ${m.path}:${m.line}  ${m.text}`);
    const plan = await call('get_recovery_plan', { projectId: target.projectId });
    for (const s of plan?.steps ?? []) console.log(`  ${s.order}. [${s.availability}] ${s.title}`);
    await call('check_project_drift', { projectId: target.projectId });
    await call('get_last_known_good_state', { projectId: target.projectId });
    await call('verify_repair', { projectId: target.projectId });
  }
  const v = await call('verify_repair');
  for (const c of v?.validation ?? []) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.check}: ${c.detail}`);
} finally {
  await client.close();
}
if (out !== null) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), transcript }, null, 2) + '\n');
