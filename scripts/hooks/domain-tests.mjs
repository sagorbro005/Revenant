// Kiro hook action (.kiro/hooks/domain-tests-on-save.json): runs `npm test --prefix packages/domain` after the agent
// saves or creates a file under packages/domain/, and appends one line per run to data/hooks/domain-tests.log
// (git-ignored) so each real hook run can be checked afterwards. Kiro passes the event as JSON on stdin.
// Exit code: the test run's exit code (non-zero is reported by Kiro as a failed hook; it never blocks the edit).
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
let event = {};
try {
  const raw = readFileSync(0, 'utf8');
  event = raw.trim() === '' ? {} : JSON.parse(raw);
} catch {
  event = { unreadable: true };
}
// Only the event name and file path are logged; nothing else from the event.
const file = typeof event.file_path === 'string' ? event.file_path : typeof event.path === 'string' ? event.path : JSON.stringify(Object.keys(event));
const hookEvent = typeof event.hook_event_name === 'string' ? event.hook_event_name : 'unknown';
const started = new Date();
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const r = spawnSync(npm, ['test', '--prefix', 'packages/domain'], { cwd: ROOT, encoding: 'utf8', shell: process.platform === 'win32', timeout: 170_000 });
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
// node:test prints "# tests N" (Node 22) or "ℹ tests N" (Node 24).
const count = (k) => new RegExp(`(?:#|ℹ) ${k} (\\d+)`).exec(out)?.[1] ?? '?';
const line = JSON.stringify({
  at: started.toISOString(),
  seconds: ((Date.now() - started.getTime()) / 1000).toFixed(1),
  event: hookEvent,
  // Key names of the stdin event only (no values), to show what the caller sent.
  eventKeys: Object.keys(event).sort(),
  file,
  node: process.version,
  exit: r.status,
  tests: count('tests'),
  pass: count('pass'),
  fail: count('fail'),
});
mkdirSync(join(ROOT, 'data', 'hooks'), { recursive: true });
appendFileSync(join(ROOT, 'data', 'hooks', 'domain-tests.log'), `${line}\n`);
process.stdout.write(`${line}\n`);
if (r.status !== 0) process.stderr.write(out.slice(-2000));
process.exit(r.status ?? 1);
