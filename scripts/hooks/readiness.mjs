// Demo/acceptance readiness check (read-only; starts nothing, runs no containers, sends nothing).
// Used by the Kiro hook .kiro/hooks/readiness-before-task.json (PreTaskExec) and runnable on demand:
//   node scripts/hooks/readiness.mjs
// Kiro's IDE has no new manual hook type, so the on-demand form is this command (and `npm run readiness`).
// Always exits 0: it reports, it never blocks a task. One line per run is appended to data/hooks/readiness.log.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
let hookEvent = 'manual';
try {
  if (!process.stdin.isTTY) {
    const raw = readFileSync(0, 'utf8');
    if (raw.trim() !== '') hookEvent = JSON.parse(raw).hook_event_name ?? 'unknown';
  }
} catch {
  hookEvent = 'unreadable';
}
const checks = [];
const add = (name, ok, detail) => checks.push({ name, ok, detail });

const [major, minor] = process.versions.node.split('.').map(Number);
add('node >=22.18', major > 22 || (major === 22 && minor >= 18), process.version);
add('dependencies installed', existsSync(join(ROOT, 'node_modules', 'fastify')) && existsSync(join(ROOT, 'node_modules', 'fast-check')), 'node_modules');
add('web build present', existsSync(join(ROOT, 'apps', 'web', 'dist', 'index.html')), 'apps/web/dist/index.html');
add('LICENSE present', existsSync(join(ROOT, 'LICENSE')), 'LICENSE');
const docker = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 15_000 });
add('docker engine reachable', docker.status === 0, docker.status === 0 ? `Docker ${docker.stdout.trim()}` : 'not reachable');
const image = 'node@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496';
const img = docker.status === 0 ? spawnSync('docker', ['image', 'inspect', '--format', '{{.Id}}', image], { encoding: 'utf8', timeout: 15_000 }) : { status: 1 };
add('pinned runner image present', img.status === 0, 'node:24.22.3-bookworm@sha256:9d2667…');
let api = null;
try {
  const res = await fetch('http://127.0.0.1:4180/api/health', { signal: AbortSignal.timeout(3000) });
  api = res.ok ? (await res.json()).status : `HTTP ${res.status}`;
} catch {
  api = 'not running';
}
add('local API answering', api === 'ok', `http://127.0.0.1:4180: ${api}`);
const lock = join(ROOT, 'data', 'runner', 'controller.lock');
let lockDetail = 'no lock file';
if (existsSync(lock)) {
  let pid = null;
  try {
    pid = JSON.parse(readFileSync(lock, 'utf8')).pid;
  } catch {
    pid = null;
  }
  let alive = false;
  try {
    if (Number.isInteger(pid)) {
      process.kill(pid, 0);
      alive = true;
    }
  } catch (e) {
    alive = e.code === 'EPERM';
  }
  lockDetail = `lock file names process ${pid}, which is ${alive ? 'running' : 'gone (the next controller recovers it)'}`;
}
add('runner data directory owner', true, lockDetail);

const ready = checks.filter((c) => !c.ok).map((c) => c.name);
const line = JSON.stringify({ at: new Date().toISOString(), event: hookEvent, ready: ready.length === 0, notReady: ready });
mkdirSync(join(ROOT, 'data', 'hooks'), { recursive: true });
appendFileSync(join(ROOT, 'data', 'hooks', 'readiness.log'), `${line}\n`);
for (const c of checks) process.stdout.write(`${c.ok ? 'ok  ' : 'MISS'} ${c.name} (${c.detail})\n`);
process.stdout.write(ready.length === 0 ? 'REVENANT demo readiness: ready.\n' : `REVENANT demo readiness: not ready (${ready.join(', ')}). This is a report only.\n`);
process.exit(0);
