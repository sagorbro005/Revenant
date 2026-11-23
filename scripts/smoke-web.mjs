// Manual real-browser smoke test for the web UI (not part of npm test; no network, no new dependencies).
// 1. Seeds a scratch database from the recorded capture (offline replay).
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
  check('home: demo entry labelled synthetic', home.includes('SYNTHETIC FIXTURE') && home.includes('Controlled repair demo'));
  check('home: stored collection listed with origin', home.includes('sass/node-sass-middleware') && home.includes('Recorded capture (replayed)'));

  const col = render(`/collections/${collectionId}`, 'collection.png');
  check('collection: repository name', col.includes('sass/node-sass-middleware'));
  check('collection: full pinned SHA', col.includes('f6c19edc966b73805c16755aabd201eef4fcc377'));
  check('collection: Not known section with CI unknown', col.includes('Not known') && col.includes('last known good revision is unknown'));
  check('collection: three not-collected sources', (col.match(/>Not collected</g) ?? []).length === 3);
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

  render(`/collections/${collectionId}`, 'collection-500.png', '500,1400');
  const demo = render('/demo', 'demo.png');
  check('demo: synthetic label and disclaimer', demo.includes('SYNTHETIC FIXTURE') && demo.includes('did not discover this failure'));
  check('demo: gate finding for the runtime mismatch', demo.includes('INFERRED') && demo.includes('declares Node 20'));
  check('demo: patch preview with its digest', demo.includes('Minimal patch (preview)') && /[0-9a-f]{64}/.test(demo));
  check('demo: run control present', demo.includes('Run verification'));
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 300));
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} smoke checks passed using ${browser.split('/').pop()}${shots === null ? '' : `; screenshots in ${shots}`}`);
process.exit(failed === 0 ? 0 : 1);
