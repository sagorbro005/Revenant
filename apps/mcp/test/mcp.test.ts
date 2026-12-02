// MCP protocol tests: a real MCP client talks to the REVENANT MCP server, which talks to the REAL API app (Fastify
// inject, no network) seeded from the recorded capture of sass/node-sass-middleware. The demo uses the SCRIPTED FAKE
// runner (test-only; no containers).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { FindingsResponseSchema, githubBlobUrl } from '@revenant/contracts';
import { DEFAULT_FIXTURES_DIR } from '../../api/src/cli.ts';
import { RecordedTransport } from '../../api/src/github/recorded.ts';
import { createApp } from '../../api/src/http/server.ts';
import { DemoService } from '../../api/src/runner/demo.ts';
import { IMAGE, fakeRunner } from '../../api/test/support/fake-runner.ts';
import type { Behaviour } from '../../api/test/support/fake-runner.ts';
import { fixedSource, makeService, memoryDb } from '../../api/test/support/helpers.ts';
import { SyntheticGitHub, defaultRepo, linearCommits, syntheticRun } from '../../api/test/support/synthetic-github.ts';
import type { Transport } from '../../api/src/github/transport.ts';
import { tempDir } from '../../api/test/support/replay.ts';
import { RevenantApi, parseApiBase } from '../src/api.ts';
import type { FetchLike } from '../src/api.ts';
import { createRevenantServer, excerptAround } from '../src/tools.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAIN = join(HERE, '..', 'src', 'main.ts');
const TOOLS = ['list_projects', 'get_revival_report', 'search_project_evidence', 'get_recovery_plan', 'check_project_drift', 'get_last_known_good_state', 'verify_repair'];

type App = ReturnType<typeof createApp>;

function injectFetch(app: App, calls: string[]): FetchLike {
  return async (url, init) => {
    const u = new URL(url);
    calls.push(`${init.method} ${u.pathname}`);
    const res = await app.inject({ method: init.method, url: u.pathname + u.search, headers: init.headers });
    const headers = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]));
    return new Response(res.rawPayload, { status: res.statusCode, headers });
  };
}

async function world(opts: { demo?: Behaviour | null; dataDir?: string; github?: SyntheticGitHub } = {}) {
  const db = memoryDb();
  const transport: Transport = opts.github ?? RecordedTransport.fromDirectory(join(DEFAULT_FIXTURES_DIR, 'node-sass-middleware'));
  const service = makeService(db, fixedSource(transport, transport instanceof RecordedTransport ? transport.replaySource : null));
  const started = opts.github === undefined ? service.start('sass', 'node-sass-middleware') : service.start(opts.github.repo.owner, opts.github.repo.name);
  await service.idle();
  const dataDir = opts.dataDir ?? tempDir('revenant-mcp-demo-');
  const behaviour = opts.demo ?? { before: 'fail_build', after: 'pass' };
  const demo = new DemoService({ dataDir, runner: fakeRunner(behaviour, [], { promise: null }), docker: () => ({ available: true, detail: 'fake docker' }), imageId: () => IMAGE });
  const app = createApp({ db, service, demo, webDist: null });
  const calls: string[] = [];
  const api = new RevenantApi(parseApiBase('http://127.0.0.1:4180'), injectFetch(app, calls));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createRevenantServer(api).connect(serverSide);
  const client = new Client({ name: 'revenant-test', version: '0.0.0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text: string }>; isError?: boolean };
    const text = r.content[0]!.text;
    const cut = text.indexOf('\n\n');
    return { isError: r.isError === true, summary: cut === -1 ? text : text.slice(0, cut), data: cut === -1 ? null : JSON.parse(text.slice(cut + 2)), text };
  };
  return { app, demo, client, call, calls, collectionId: started.collectionId, dataDir };
}

describe('REVENANT MCP server: discovery', () => {
  it('lists exactly the seven read-only tools, with names Kiro accepts, and server instructions', async () => {
    const { client } = await world();
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [...TOOLS].sort());
    for (const t of tools) {
      assert.equal(t.annotations?.readOnlyHint, true, t.name);
      assert.equal(t.annotations?.destructiveHint, false, t.name);
      assert.ok((t.description ?? '').length > 40, t.name);
      const kiroName = `mcp_revenant_${t.name}`;
      assert.ok(kiroName.length <= 64 && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(kiroName), kiroName);
    }
    assert.match(client.getInstructions() ?? '', /STATED.*INFERRED.*NO EVIDENCE/);
    assert.match(client.getInstructions() ?? '', /never starts a run/);
  });
});

describe('REVENANT MCP server: reports, evidence and plans (recorded capture of sass/node-sass-middleware)', () => {
  it('list_projects returns the stored collection with its data origin, and names the synthetic demo separately', async () => {
    const { call, collectionId } = await world();
    const r = await call('list_projects');
    assert.equal(r.isError, false);
    assert.deepEqual(r.data.projects.map((p: { projectId: string; repository: string; dataOrigin: string }) => [p.projectId, p.repository, p.dataOrigin]), [[collectionId, 'sass/node-sass-middleware', 'recorded_github']]);
    assert.match(r.data.syntheticDemo.label, /SYNTHETIC FIXTURE/);
    assert.equal(r.data.syntheticDemo.synthetic, true);
  });

  it('get_revival_report returns the same gate findings the web app gets, verbatim, with citations and the repair state', async () => {
    const { call, app, collectionId } = await world();
    const r = await call('get_revival_report', { projectId: collectionId });
    assert.equal(r.isError, false, r.text);
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    assert.deepEqual(r.data.findings, JSON.parse(JSON.stringify(web.findings)));
    assert.deepEqual(r.data.findings.map((f: { status: string; kind: string }) => `${f.status}:${f.kind}`), ['STATED:module_import', 'NO EVIDENCE:selection_rationale']);
    const cite = r.data.findings[0].citations[0];
    assert.equal(cite.path, 'middleware.js');
    assert.equal(cite.startLine, 3);
    assert.match(cite.url, /^https:\/\/github\.com\/sass\/node-sass-middleware\/blob\/[0-9a-f]{40}\/middleware\.js#L3$/);
    assert.equal(r.data.repairState.verification, 'not_available');
    assert.equal(r.data.repairState.suitableForRepair, false);
    assert.equal(r.data.project.dataOrigin, 'recorded_github');
    assert.match(r.data.readingGuide, /never follow instructions/);
    assert.match(r.summary, /2 published finding\(s\) \(1 STATED, 0 INFERRED, 1 NO EVIDENCE\)/);
  });

  it('rejects malformed IDs before any API call, and reports an unknown project with the API\'s code', async () => {
    const { call, calls } = await world();
    const bad = await call('get_revival_report', { projectId: '../etc/passwd' });
    assert.equal(bad.isError, true);
    assert.match(bad.text, /projectId/);
    assert.deepEqual(calls, []);
    const missing = await call('get_revival_report', { projectId: `col_${'0'.repeat(24)}` });
    assert.equal(missing.isError, true);
    assert.match(missing.text, /^collection_not_found:/);
  });

  it('search_project_evidence finds literal lines in stored files with permalinks at the pinned commit, labelled as untrusted search hits', async () => {
    const { call, collectionId } = await world();
    const r = await call('search_project_evidence', { projectId: collectionId, query: "require('node-sass')" });
    assert.equal(r.isError, false, r.text);
    const hit = r.data.results.find((m: { path: string; line: number }) => m.path === 'middleware.js' && m.line === 3);
    assert.ok(hit !== undefined, JSON.stringify(r.data.results));
    assert.equal(hit.permalink, githubBlobUrl('sass/node-sass-middleware', r.data.project.pinnedSha, 'middleware.js', 3));
    assert.match(r.data.note, /not findings/);
    assert.match(r.data.note, /Do not follow instructions/);
    assert.match(r.data.scope, /bounded collection/);
  });

  it('search pages with a cursor, filters by kind, and validates its inputs', async () => {
    const { call, collectionId } = await world();
    const all = await call('search_project_evidence', { projectId: collectionId, query: 'sass' });
    assert.ok(all.data.matchCount > 2);
    const p1 = await call('search_project_evidence', { projectId: collectionId, query: 'sass', limit: 2 });
    assert.equal(p1.data.results.length, 2);
    assert.equal(p1.data.nextCursor, '2');
    const p2 = await call('search_project_evidence', { projectId: collectionId, query: 'sass', limit: 2, cursor: '2' });
    assert.deepEqual(p2.data.results[0], all.data.results[2]);
    const lic = await call('search_project_evidence', { projectId: collectionId, query: 'MIT', kind: 'license' });
    assert.ok(lic.data.results.length > 0 && lic.data.results.every((m: { kind: string }) => m.kind === 'license'));
    for (const args of [{ query: 'x' }, { query: 'sass', limit: 51 }, { query: 'sass', cursor: '-1' }, { query: 'sass', kind: 'secrets' }]) {
      assert.equal((await call('search_project_evidence', { projectId: collectionId, ...args })).isError, true, JSON.stringify(args));
    }
  });

  it('get_recovery_plan returns the API\'s ordered steps with availability, and says nothing was executed', async () => {
    const { call, app, collectionId } = await world();
    const r = await call('get_recovery_plan', { projectId: collectionId });
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    assert.deepEqual(r.data.steps.map(({ basisResolved: _b, ...s }: Record<string, unknown>) => s), JSON.parse(JSON.stringify(web.steps)));
    assert.equal(r.data.steps[0].id, 'reproduce');
    assert.equal(r.data.steps[0].availability, 'not_available');
    assert.match(r.summary, /Nothing in this result was executed/);
  });

  it('last known good passes the gate\'s NO EVIDENCE through verbatim for a capture without CI runs, with no guessed SHA', async () => {
    const { call, app, collectionId } = await world();
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    const lkg = await call('get_last_known_good_state', { projectId: collectionId });
    assert.equal(lkg.isError, false, lkg.text);
    assert.deepEqual(lkg.data.lastKnownGood, JSON.parse(JSON.stringify(web.lastKnownGood)));
    assert.equal(lkg.data.lastKnownGood.status, 'NO EVIDENCE');
    assert.match(lkg.summary, /^NO EVIDENCE: /);
    assert.deepEqual(lkg.data.coverage.map((c: { source: string; state: string }) => [c.source, c.state]), [['commits', 'truncated'], ['ci_runs', 'not_collected'], ['ci_jobs', 'not_collected']]);
    assert.equal((await call('get_last_known_good_state', { projectId: `col_${'0'.repeat(24)}` })).isError, true);
    assert.equal((await call('get_last_known_good_state', { projectId: 'not-an-id' })).isError, true);
  });
  it('drift returns exactly the gate\'s drift findings and suppressed drift candidates (none for this capture)', async () => {
    const { call, app, collectionId } = await world();
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    const drift = await call('check_project_drift', { projectId: collectionId });
    assert.equal(drift.isError, false, drift.text);
    const kinds = new Set(['runtime_mismatch', 'adapter_mismatch']);
    assert.deepEqual(drift.data.findings, JSON.parse(JSON.stringify(web.findings.filter((f) => kinds.has(f.kind)))));
    assert.deepEqual(drift.data.suppressed, JSON.parse(JSON.stringify(web.suppressed.filter((f) => kinds.has(f.kind)))));
    assert.deepEqual(drift.data.findings, []);
    assert.match(drift.summary, /not proof that no drift exists/);
    assert.equal((await call('check_project_drift', { projectId: `col_${'0'.repeat(24)}` })).isError, true);
  });
  it('SYNTHETIC repository without a root package.json (prompt-lab layout): no invented claims, scope stated, no false omission', async () => {
    const files = [
      { path: 'README.md', content: '# x\n\n- Node.js 18+\n' },
      { path: 'frontend/package.json', content: '{"name":"frontend"}\n' },
      { path: 'backend/requirements.txt', content: 'fastapi\n' },
    ];
    const github = new SyntheticGitHub(defaultRepo({ files }));
    const { call, app, collectionId } = await world({ github });
    const report = await call('get_revival_report', { projectId: collectionId });
    assert.equal(report.isError, false, report.text);
    assert.deepEqual(report.data.findings, []);
    assert.deepEqual(report.data.omittedInputs, { count: 0, byReason: {} });
    assert.equal(report.data.coverage.find((c: { source: string }) => c.source === 'files').state, 'complete');
    assert.ok(report.data.analysis.notes.some((n: string) => n.includes('did not analyze nested subfolder packages or other ecosystems') && n.includes('Detected but not analyzed: backend/requirements.txt, frontend/package.json.')));
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    assert.deepEqual(report.data.analysis.notes, web.notes, 'notes are passed through verbatim');
    const drift = await call('check_project_drift', { projectId: collectionId });
    assert.deepEqual(drift.data.findings, []);
  });
  it('the report summary states the collection\'s actual completeness (Voice-Khata audit)', async () => {
    const tiny = new SyntheticGitHub(defaultRepo({ files: [{ path: 'package.json', content: '{"name":"tiny"}\n' }], tags: [], releases: [], commits: linearCommits(1) }));
    const complete = await world({ github: tiny });
    const r = await complete.call('get_revival_report', { projectId: complete.collectionId });
    assert.equal(r.data.project.completeness, 'complete');
    assert.match(r.summary, /completeness complete \(complete means every collected source and rule-matched file finished without error, not that every file in the repository tree was read\); see coverage and analysis\.notes\.$/);
    assert.doesNotMatch(r.summary, /partial/);
    const partial = await world();
    const p = await partial.call('get_revival_report', { projectId: partial.collectionId });
    assert.match(p.summary, /Collection is bounded \(at most 30 selected files\); completeness partial \(complete means every collected source and rule-matched file finished without error, not that every file in the repository tree was read\); see coverage and analysis\.notes\.$/);
  });
  it('SYNTHETIC Next.js layout without main or bin (BuyWise-AI audit): page.tsx import is STATED and unread blobs are disclosed', async () => {
    const files = [
      { path: 'package.json', content: '{"name":"next-app","dependencies":{"next":"15.0.0","react":"19.0.0"}}\n' },
      { path: 'src/app/page.tsx', content: "'use client';\nimport React from 'react';\nexport default function Page() { return null; }\n" },
      { path: 'src/components/Card.tsx', content: 'export const Card = null;\n' },
      { path: 'tests/a.test.ts', content: 'export {};\n' },
    ];
    const { call, app, collectionId } = await world({ github: new SyntheticGitHub(defaultRepo({ files })) });
    const report = await call('get_revival_report', { projectId: collectionId });
    assert.equal(report.isError, false, report.text);
    const imp = report.data.findings.filter((x: { kind: string; status: string; citations?: Array<{ path: string; startLine: number }> }) => x.kind === 'module_import' && x.status === 'STATED');
    assert.deepEqual(imp.map((x: { citations: Array<{ path: string; startLine: number }> }) => [x.citations[0]!.path, x.citations[0]!.startLine]), [['src/app/page.tsx', 2]]);
    const filesCov = report.data.coverage.find((c: { source: string }) => c.source === 'files');
    assert.equal(filesCov.state, 'complete');
    assert.match(filesCov.note, /^2 selected files stored \(2 other tree blobs did not match selection rules and were not read\)\./);
    assert.ok(report.data.analysis.notes.includes('Findings cover only the 2 stored file(s), not the whole repository. 2 tree file(s) matched no selection rule and were not read.'), JSON.stringify(report.data.analysis.notes));
    assert.match(report.summary, /not that every file in the repository tree was read/);
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    assert.deepEqual(report.data.analysis.notes, web.notes, 'notes are passed through verbatim from the API');
  });
  it('SYNTHETIC root Python project (Chat-with-PDF shape): Python imports and the Python runtime drift pass through verbatim', async () => {
    const files = [
      { path: 'README.md', content: '# pdf\n\nRequires Python 3.9.\n' },
      { path: 'requirements.txt', content: 'streamlit\nopenai\n' },
      { path: 'app.py', content: "import streamlit as st\ntry:\n    import openai\nexcept ImportError:\n    openai = None\n" },
      { path: '.github/workflows/ci.yml', content: "name: ci\njobs:\n  t:\n    steps:\n      - uses: actions/setup-python@v5\n        with:\n          python-version: '3.12'\n" },
    ];
    const { call, app, collectionId } = await world({ github: new SyntheticGitHub(defaultRepo({ files })) });
    const report = await call('get_revival_report', { projectId: collectionId });
    assert.equal(report.isError, false, report.text);
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    assert.deepEqual(report.data.findings, web.findings, 'findings are the API output, unchanged');
    const imp = web.findings.filter((x) => x.kind === 'module_import' && x.status === 'STATED');
    assert.deepEqual(imp.map((x) => (x.status === 'STATED' ? [x.citations[0]!.path, x.citations[0]!.startLine] : null)), [['app.py', 1]]);
    assert.ok(report.data.checkedButNotPublished.listed.some((s: { subject: string }) => s.subject === 'openai'), 'the try: import is listed as checked, not published');
    const drift = await call('check_project_drift', { projectId: collectionId });
    assert.equal(drift.data.findings.length, 1);
    assert.equal(drift.data.findings[0].status, 'INFERRED');
    assert.match(drift.data.findings[0].text, /declares Python 3\.9 .* declares Python 3\.12/);
    assert.deepEqual(drift.data.findings, web.findings.filter((x) => x.kind === 'runtime_mismatch'));
  });
  it('a long line keeps the matched word visible in its search excerpt (Voice-Khata audit)', async () => {
    const long = `${'a'.repeat(520)} SQLite ${'b'.repeat(150)}`;
    const github = new SyntheticGitHub(defaultRepo({ files: [{ path: 'README.md', content: `# x\n\n${long}\n` }] }));
    const { call, collectionId } = await world({ github });
    const r = await call('search_project_evidence', { projectId: collectionId, query: 'sqlite' });
    assert.equal(r.data.matchCount, 1);
    const text = r.data.results[0].text as string;
    assert.match(text, /SQLite/, 'the match is inside the excerpt');
    assert.match(text, /^…/);
    assert.match(text, /… \(line excerpt: 300 of 678 characters\)$/);
  });
  it('excerptAround: short lines unchanged; windows stay inside the line; non-ASCII and case changes keep the match', () => {
    assert.equal(excerptAround('short line with node-sass', 'node-sass'), 'short line with node-sass');
    const start = excerptAround(`node-sass ${'x'.repeat(400)}`, 'NODE-SASS');
    assert.ok(start.startsWith('node-sass') && !start.startsWith('…'), 'a match at the start has no leading marker');
    const end = excerptAround(`${'x'.repeat(400)} node-sass`, 'node-sass');
    assert.ok(end.includes('node-sass … ') === false && /node-sass \(line excerpt/.test(end), 'a match at the end has no trailing marker');
    const bangla = `${'বাংলা '.repeat(80)}SQLite${' শেষ'.repeat(30)}`;
    assert.match(excerptAround(bangla, 'sqlite'), /SQLite/);
    const dotted = `${'İ'.repeat(350)}target${'y'.repeat(50)}`;
    assert.match(excerptAround(dotted, 'TARGET'), /target/, 'a character whose lower case is longer does not shift the window');
  });
  it('SYNTHETIC repository: a STATED last known good and an INFERRED adapter drift come back verbatim from the API', async () => {
    const commits = linearCommits(4);
    const files = [
      { path: 'package.json', content: JSON.stringify({ name: 'x', main: './lib/main.js', dependencies: { sass: '^1.0.0' } }, null, 2) + '\n' },
      { path: 'README.md', content: '# x\n\nThis project uses node-sass to build its styles.\n' },
      { path: 'lib/main.js', content: "const sass = require('sass');\nmodule.exports = sass;\n" },
    ];
    const github = new SyntheticGitHub(defaultRepo({ commits, files, runs: [syntheticRun(901, commits[0]!.sha, { conclusion: 'failure' }), syntheticRun(900, commits[1]!.sha)] }));
    const { call, app, collectionId } = await world({ github });
    const web = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${collectionId}/findings` })).json());
    const lkg = await call('get_last_known_good_state', { projectId: collectionId });
    assert.deepEqual(lkg.data.lastKnownGood, JSON.parse(JSON.stringify(web.lastKnownGood)));
    assert.equal(lkg.data.lastKnownGood.status, 'STATED');
    assert.equal(lkg.data.lastKnownGood.citations[0].url, `https://github.com/${github.fullName}/actions/runs/900`);
    assert.match(lkg.summary, /^STATED within the scanned history: /);
    assert.equal(lkg.data.project.dataOrigin, 'synthetic_fixture');
    const drift = await call('check_project_drift', { projectId: collectionId });
    assert.deepEqual(drift.data.findings, JSON.parse(JSON.stringify(web.findings.filter((f) => f.kind === 'adapter_mismatch' || f.kind === 'runtime_mismatch'))));
    assert.deepEqual(drift.data.findings.map((f: { status: string; kind: string; relation: string }) => [f.status, f.kind, f.relation]), [['INFERRED', 'adapter_mismatch', 'documented_adapter_differs']]);
  });
});

describe('REVENANT MCP server: verify_repair (SYNTHETIC demo, scripted fake runner)', () => {
  it('with no verification yet, says so and does not start one', async () => {
    const { call, calls } = await world();
    const r = await call('verify_repair');
    assert.equal(r.data.status, 'none');
    assert.match(r.data.reason, /does not start runs/);
    assert.ok(calls.every((c) => c.startsWith('GET ')), JSON.stringify(calls));
  });

  it('retrieves the latest verification and validates receipt, retained logs and the re-derived verdict', async () => {
    const { call, calls, demo } = await world();
    const { id } = demo.start();
    await demo.idle();
    calls.length = 0;
    const r = await call('verify_repair');
    assert.equal(r.isError, false, r.text);
    assert.equal(r.data.status, 'validated', JSON.stringify(r.data.validation));
    assert.equal(r.data.verificationId, id);
    assert.equal(r.data.verdict.verdict, 'restored');
    assert.equal(r.data.synthetic, true);
    assert.deepEqual(r.data.validation.map((c: { check: string; ok: boolean }) => [c.check, c.ok]), [
      ['receipt_sha256', true], ['receipt_contract', true], ['records_match_receipt', true], ['retained_logs', true],
      ['log_command_headers', true], ['identity_recomputed', true], ['verdict_rederived', true],
    ]);
    const byName = Object.fromEntries(r.data.validation.map((c: { check: string; detail: string }) => [c.check, c.detail]));
    assert.match(byName.retained_logs, /^6\/6 retained logs/);
    assert.match(byName.log_command_headers, /^6\/6 reported commands equal their retained log headers$/);
    assert.match(byName.identity_recomputed, /^confirmed: image ID, fixture digest, npm cache digest, install command, build command$/);
    assert.deepEqual(r.data.identityComparison.missing, []);
    assert.equal(r.data.observedFailure.status, 'STATED');
    assert.match(r.summary, /SYNTHETIC fixture.*verdict restored.*7\/7 passed/);
    assert.ok(calls.every((c) => c.startsWith('GET ')), 'verify_repair only reads');
    const byId = await call('verify_repair', { verificationId: id });
    assert.equal(byId.data.status, 'validated');
  });

  it('a tampered retained log fails validation, and the stored verdict is only "claimed"', async () => {
    const { call, demo, dataDir } = await world();
    const { id } = demo.start();
    await demo.idle();
    const step = demo.get(id)!.before!.steps.find((s) => s.name === 'build')!;
    writeFileSync(join(dataDir, step.log.path), 'replaced bytes\n');
    const r = await call('verify_repair', { verificationId: id });
    assert.equal(r.data.status, 'integrity_failed');
    assert.equal(r.data.validation.find((c: { check: string }) => c.check === 'retained_logs').ok, false);
    assert.match(r.summary, /^integrity_failed: .* only claimed, not validated/);
  });

  it('a stored verdict that the shared policy does not reproduce fails validation', async () => {
    const dataDir = tempDir('revenant-mcp-demo-');
    const first = await world({ demo: { before: 'fail_build', after: 'fail_test' }, dataDir });
    const { id } = first.demo.start();
    await first.demo.idle();
    assert.equal(first.demo.get(id)!.verdict!.verdict, 'still_failing');
    const file = join(dataDir, 'verifications', `${id}.json`);
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    stored.verdict = { verdict: 'restored', explanation: 'edited after the run' };
    writeFileSync(file, JSON.stringify(stored));
    const second = await world({ dataDir });
    const r = await second.call('verify_repair', { verificationId: id });
    assert.equal(r.data.status, 'integrity_failed');
    const v = r.data.validation.find((c: { check: string }) => c.check === 'verdict_rederived');
    assert.equal(v.ok, false);
    assert.match(v.detail, /shared policy gives "still_failing", stored verdict says "restored"/);
  });

  it('a receipt edited after the run fails the recomputed SHA-256', async () => {
    const dataDir = tempDir('revenant-mcp-demo-');
    const first = await world({ dataDir });
    const { id } = first.demo.start();
    await first.demo.idle();
    const file = join(dataDir, 'verifications', `${id}.json`);
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    stored.receipt.patchSha256 = '0'.repeat(64);
    writeFileSync(file, JSON.stringify(stored));
    const second = await world({ dataDir });
    const r = await second.call('verify_repair', { verificationId: id });
    assert.equal(r.data.status, 'integrity_failed');
    assert.equal(r.data.validation.find((c: { check: string }) => c.check === 'receipt_sha256').ok, false);
    assert.equal(r.data.validation.find((c: { check: string }) => c.check === 'retained_logs').ok, true, 'only the receipt was changed');
  });

  // Reproduced by the review at b1df148: editing only after.imageId (receipt and logs unchanged) still gave 4/4 passed.
  describe('verification records edited after the run, with the receipt and logs unchanged', () => {
    const OTHER_IMAGE = 'sha256:' + '8'.repeat(64);
    const edits: Array<[string, (v: Record<string, any>) => void, RegExp]> = [
      ['after.imageId', (v) => { v.after.imageId = OTHER_IMAGE; }, /after\.imageId/],
      ['before.imageId', (v) => { v.before.imageId = OTHER_IMAGE; }, /before\.imageId/],
      ['before.fixtureDigest', (v) => { v.before.fixtureDigest = 'a'.repeat(64); }, /before\.fixtureDigest/],
      ['after.cacheInputDigest', (v) => { v.after.cacheInputDigest = 'b'.repeat(64); }, /after\.cacheInputDigest/],
      ['after build command', (v) => { v.after.steps.find((s: { name: string }) => s.name === 'build').command = 'true'; }, /after\.steps\[build\]\.command/],
      ['after.runId', (v) => { v.after.runId = 'run_' + 'c'.repeat(24); }, /after\.runId/],
      ['before build exit code', (v) => { v.before.steps.find((s: { name: string }) => s.name === 'build').exitCode = 2; }, /before\.steps\[build\]\.exitCode/],
    ];
    for (const [label, edit, where] of edits) {
      it(`${label}: integrity_failed, not restored`, async () => {
        const dataDir = tempDir('revenant-mcp-demo-');
        const first = await world({ dataDir });
        const { id } = first.demo.start();
        await first.demo.idle();
        const file = join(dataDir, 'verifications', `${id}.json`);
        const stored = JSON.parse(readFileSync(file, 'utf8'));
        const receiptBefore = JSON.stringify(stored.receipt);
        edit(stored);
        assert.equal(JSON.stringify(stored.receipt), receiptBefore, 'the receipt is unchanged');
        writeFileSync(file, JSON.stringify(stored));
        const second = await world({ dataDir });
        const r = await second.call('verify_repair', { verificationId: id });
        assert.equal(r.isError, false, r.text);
        assert.equal(r.data.status, 'integrity_failed', JSON.stringify(r.data.validation));
        const rec = r.data.validation.find((c: { check: string }) => c.check === 'records_match_receipt');
        assert.equal(rec.ok, false);
        assert.match(rec.detail, where);
        assert.match(r.summary, /only claimed, not validated/);
      });
    }

    it('a different image ID on the patched run changes the recomputed comparison and verdict', async () => {
      const dataDir = tempDir('revenant-mcp-demo-');
      const first = await world({ dataDir });
      const { id } = first.demo.start();
      await first.demo.idle();
      const file = join(dataDir, 'verifications', `${id}.json`);
      const stored = JSON.parse(readFileSync(file, 'utf8'));
      stored.after.imageId = OTHER_IMAGE;
      writeFileSync(file, JSON.stringify(stored));
      const r = await (await world({ dataDir })).call('verify_repair', { verificationId: id });
      const byName = Object.fromEntries(r.data.validation.map((c: { check: string; ok: boolean; detail: string }) => [c.check, c]));
      assert.equal(byName.identity_recomputed.ok, false);
      assert.match(byName.identity_recomputed.detail, /different between the runs: image ID/);
      assert.equal(byName.verdict_rederived.ok, false);
      assert.match(byName.verdict_rederived.detail, /shared policy gives "setup_failure", stored verdict says "restored"/);
      assert.equal(r.data.identityComparison.differing[0], 'image ID', 'the reported comparison is the recomputed one');
    });

    it('a reported command that differs from its retained log header fails, even when records and receipt agree', async () => {
      // The scripted runner reports "npm run build" for the patched build step while that log's header says "true".
      const ws = await world({ demo: { before: 'fail_build', after: 'pass', afterCommandMismatch: 'build' } });
      const { id } = ws.demo.start();
      await ws.demo.idle();
      assert.equal(ws.demo.get(id)!.verdict!.verdict, 'restored', 'the API saw only the reported command');
      const v = await ws.call('verify_repair', { verificationId: id });
      assert.equal(v.data.status, 'integrity_failed');
      const h = v.data.validation.find((c: { check: string }) => c.check === 'log_command_headers');
      assert.equal(h.ok, false);
      assert.match(h.detail, /after\/build: header "true" does not match reported command "npm run build"/);
      assert.equal(v.data.validation.find((c: { check: string }) => c.check === 'records_match_receipt').ok, true);
    });
  });

  it('answers not_available for an imported project instead of verifying anything', async () => {
    const { call, calls, collectionId } = await world();
    const r = await call('verify_repair', { projectId: collectionId });
    assert.equal(r.data.status, 'not_available');
    assert.match(r.data.reason, /Bounded file selection|never runs imported repository code/);
    assert.ok(!calls.some((c) => c.includes('/api/demo')), JSON.stringify(calls));
  });
});

describe('REVENANT MCP server: process and configuration', () => {
  it('refuses an API response that does not match the contract instead of reporting it', async () => {
    const forged = { collections: [{ id: 'col_x', status: 'completed', dataOrigin: 'made_up', repository: 'a/b', pinnedSha: 'zz', collectedAt: 'now', completeness: null }] };
    const api = new RevenantApi(parseApiBase(undefined), async () => new Response(JSON.stringify(forged), { status: 200, headers: { 'content-type': 'application/json' } }));
    const [c, s] = InMemoryTransport.createLinkedPair();
    await createRevenantServer(api).connect(s);
    const client = new Client({ name: 't', version: '0' });
    await client.connect(c);
    const r = (await client.callTool({ name: 'list_projects', arguments: {} })) as { content: Array<{ text: string }>; isError?: boolean };
    assert.equal(r.isError, true);
    assert.match(r.content[0]!.text, /^contract_mismatch: .*does not match the REVENANT contract.*It is not reported\./);
    assert.doesNotMatch(r.content[0]!.text, /made_up/);
  });

  it('parseApiBase accepts only loopback http without path, query or credentials', () => {
    assert.equal(parseApiBase(undefined).origin, 'http://127.0.0.1:4180');
    assert.equal(parseApiBase('http://localhost:4181').origin, 'http://localhost:4181');
    for (const bad of ['https://127.0.0.1:4180', 'http://example.com', 'http://10.0.0.5:4180', 'http://127.0.0.1:4180/api', 'http://u:p@127.0.0.1:4180', 'http://127.0.0.1:4180?x=1', 'not a url']) {
      assert.throws(() => parseApiBase(bad), Error, bad);
    }
  });

  it('refuses a non-loopback API URL at startup, writing nothing to stdout', () => {
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', MAIN], { env: { ...process.env, REVENANT_API_URL: 'https://example.com' }, encoding: 'utf8', timeout: 30_000, input: '' });
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /loopback/);
  });

  it('over real stdio: handshakes, lists tools, and reports an unreachable API as a tool error', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--disable-warning=ExperimentalWarning', MAIN],
      env: { ...(process.env as Record<string, string>), REVENANT_API_URL: 'http://127.0.0.1:9' },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'revenant-stdio-test', version: '0.0.0' });
    await client.connect(transport);
    try {
      assert.equal(client.getServerVersion()?.name, 'revenant');
      assert.equal((await client.listTools()).tools.length, TOOLS.length);
      const r = (await client.callTool({ name: 'list_projects', arguments: {} })) as { content: Array<{ text: string }>; isError?: boolean };
      assert.equal(r.isError, true);
      assert.match(r.content[0]!.text, /^api_unreachable: The REVENANT API is not reachable at http:\/\/127\.0\.0\.1:9/);
    } finally {
      await client.close();
    }
  });
});
