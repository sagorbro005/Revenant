// Manual real-browser smoke test for the web UI (not part of npm test; no network, no new dependencies).
// 1. Seeds a scratch database from the two recorded captures (offline replay): the ingest/1 capture (no CI, PR or
//    issue responses) and the milestone 2 capture node-sass-middleware-m2.
// 2. Starts the real server on 127.0.0.1:4181 with that database.
// 3. Renders pages in a headless system browser (Edge or Chrome) and checks the DOM.
// Usage: npm run build:web && node scripts/smoke-web.mjs [--screenshots <dir>]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const PORT = '4181';
const BASE = `http://127.0.0.1:${PORT}`;
const shotsArg = process.argv.indexOf('--screenshots');
const shots = shotsArg === -1 ? null : resolve(process.argv[shotsArg + 1]);
const browsers = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
];
const browser = browsers.find((b) => existsSync(b));
if (browser === undefined) {
  console.error('No Edge or Chrome found. Smoke test not run.');
  process.exit(2);
}
if (!existsSync(join(ROOT, 'apps/web/dist/index.html'))) {
  console.error('Build the UI first: npm run build:web');
  process.exit(2);
}

const scratch = mkdtempSync(join(tmpdir(), 'revenant-smoke-'));
const db = join(scratch, 'smoke.db');
const node = ['--disable-warning=ExperimentalWarning'];
const seed = spawnSync(process.execPath, [...node, 'apps/api/src/cli.ts', 'import', '--recorded', 'node-sass-middleware', '--db', db], { cwd: ROOT, encoding: 'utf8' });
const collectionId = /Collection (col_[0-9a-f]{24})/.exec(seed.stdout)?.[1];
if (seed.status !== 0 || collectionId === undefined) {
  console.error('Seeding failed:', seed.stdout, seed.stderr);
  process.exit(1);
}
const seed2 = spawnSync(process.execPath, [...node, 'apps/api/src/cli.ts', 'import', '--recorded', 'node-sass-middleware-m2', '--db', db], { cwd: ROOT, encoding: 'utf8' });
const m2Id = /Collection (col_[0-9a-f]{24})/.exec(seed2.stdout)?.[1];
if (seed2.status !== 0 || m2Id === undefined) {
  console.error('Seeding the milestone 2 capture failed:', seed2.stdout, seed2.stderr);
  process.exit(1);
}

const env = { ...process.env, REVENANT_DB: db, REVENANT_PORT: PORT };
delete env.GITHUB_TOKEN;
const server = spawn(process.execPath, [...node, 'apps/api/src/server-main.ts'], { cwd: ROOT, env, stdio: ['ignore', 'ignore', 'pipe'] });
let serverLog = '';
server.stderr.on('data', (d) => { serverLog += d; });

async function waitForServer() {
  for (let i = 0; i < 50; i += 1) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start: ${serverLog.slice(0, 500)}`);
}

function render(path, shotName, size = '1280,1600') {
  const profile = mkdtempSync(join(scratch, 'profile-'));
  const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--virtual-time-budget=8000', `--window-size=${size}`];
  if (shots !== null && shotName !== undefined) {
    spawnSync(browser, [...args, `--screenshot=${join(shots, shotName)}`, `${BASE}${path}`], { encoding: 'utf8', timeout: 60000 });
  }
  const r = spawnSync(browser, [...args, '--dump-dom', `${BASE}${path}`], { encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  return r.stdout ?? '';
}

const results = [];
const check = (name, ok) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`); };

try {
  await waitForServer();
  const records = (await (await fetch(`${BASE}/api/collections/${collectionId}/records`)).json()).records;
  const license = records.find((r) => r.path === 'LICENSE');

  const home = render('/', 'home.png');
  check('home: import form label', home.includes('Public GitHub repository URL'));
  check('home: sample repair entry labelled synthetic, with the plain explanation', home.includes('SYNTHETIC FIXTURE') && home.includes('Try a sample repair') && home.includes('This example was intentionally broken.'));
  check('home: imports marked static investigation only', home.includes('imported repository code is never executed or automatically repaired'));
  check('home: stored collection listed with origin', home.includes('sass/node-sass-middleware') && home.includes('Recorded capture (replayed)'));

  const col = render(`/collections/${collectionId}`, 'collection.png');
  check('collection: repository name', col.includes('sass/node-sass-middleware'));
  check('collection: full pinned SHA', col.includes('f6c19edc966b73805c16755aabd201eef4fcc377'));
  check('collection: Not known section with CI unknown', col.includes('Not known') && col.includes('last known good revision is unknown'));
  check('collection: four not-collected sources in a capture made before CI collection', (col.match(/>Not collected</g) ?? []).length === 4 && col.includes('Not in this capture'));
  check('collection: link to LICENSE source', col.includes(`/records/${license.recordId}?collection=${collectionId}`));
  const middleware = records.find((r) => r.path === 'middleware.js');
  check('findings: STATED import of node-sass from the gate', col.includes('STATED') && col.includes('imports "node-sass"'));
  check('findings: citation opens middleware.js line 3', col.includes(`/records/${middleware.recordId}?collection=${collectionId}&amp;lines=3`));
  check('findings: NO EVIDENCE for the reason node-sass was chosen', col.includes('NO EVIDENCE'));
  check('findings: reproduction step marked not available', col.includes('Reproduce the current state in an isolated runner') && col.includes('NOT AVAILABLE YET'));

  const src = render(`/records/${license.recordId}?collection=${collectionId}&lines=3-5`, 'source.png');
  check('source: integrity verified', src.includes('Verified'));
  check('source: MIT text shown', src.includes('Permission is hereby granted'));
  check('source: shared range selected', src.includes('Selected lines 3–5.') && (src.match(/class="selected"/g) ?? []).length === 3);
  check('source: permalink anchored at the pinned SHA', src.includes('blob/f6c19edc966b73805c16755aabd201eef4fcc377/LICENSE#L3-L5'));

  // Milestone 2: lead sections and the project history timeline.
  const order = ['>Last known good<', '>Drift<', '>Other findings<', '>Project history<'].map((t) => col.indexOf(t));
  check('collection: findings lead with Last known good, then Drift, then Other findings, then Project history', order.every((i, k) => i > 0 && (k === 0 || i > order[k - 1])));
  check('last known good: bounded NO EVIDENCE when runs were not collected', col.includes('No last known good revision was established') && col.includes('CI runs were not collected'));
  check('drift: no drift finding, and says that is not proof', col.includes('The gate published no drift finding.') && col.includes('not proof that no drift exists'));
  const m2 = render(`/collections/${m2Id}`, 'collection-m2.png', '1280,4000');
  const history = await (await fetch(`${BASE}/api/collections/${m2Id}/history`)).json();
  check('history API: chain starts at the pinned head and stops at the window boundary', history.chain[0]?.sha === 'f6c19edc966b73805c16755aabd201eef4fcc377' && history.stop === 'window_boundary');
  check('timeline: ordered list with one item per chain commit', m2.includes('aria-label="First-parent chain, newest first"') && history.chain.every((c) => m2.includes(`id="commit-${c.sha}"`)));
  check('timeline: skip link before the list, target after it', m2.indexOf('href="#after-history"') > 0 && m2.indexOf('href="#after-history"') < m2.indexOf('First-parent chain, newest first') && m2.indexOf('id="after-history"') > m2.indexOf('First-parent chain, newest first'));
  const parentLinks = (m2.match(/aria-label="parent \d, [0-9a-f]{12}"/g) ?? []).length;
  check('timeline: in-window parents are in-page links with descriptive names', parentLinks > 0);
  check('timeline: the oldest chain commit says its parent is outside the window', m2.includes('(outside the collected window)'));
  const merged = history.chain.flatMap((c) => c.pullRequests).concat(history.otherCommits.flatMap((c) => c.pullRequests));
  check('timeline: merged pull requests shown as links where GitHub reports their merge commit in the window', merged.every((p) => m2.includes(`href="${p.url}"`)), );
  check('timeline: tags as milestones, not evidence', m2.includes('tag v0.') && m2.includes('not evidence of a working build'));
  check('last known good (m2 capture): NO EVIDENCE with 0 runs collected', m2.includes('0 collected, 0 on the chain, 0 with job details'));

  render(`/collections/${collectionId}`, 'collection-500.png', '500,1400');
  const demo = render('/demo', 'demo.png');
  check('demo: synthetic label, plain explanation and disclaimer', demo.includes('SYNTHETIC FIXTURE') && demo.includes('>Try a sample repair</h1>') && demo.includes('runs it before and after a prepared fix') && demo.includes('did not discover this failure'));
  check('demo: gate finding for the runtime mismatch', demo.includes('INFERRED') && demo.includes('declares Node 20'));
  check('demo: patch preview with its digest', demo.includes('Minimal patch (preview)') && /[0-9a-f]{64}/.test(demo));
  check('demo: run control present', demo.includes('Run sample repair'));
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 300));
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} smoke checks passed using ${browser.split('/').pop()}${shots === null ? '' : `; screenshots in ${shots}`}`);
process.exit(failed === 0 ? 0 : 1);
