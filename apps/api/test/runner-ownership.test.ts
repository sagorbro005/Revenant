// Ownership of a runner data directory: a second controller must refuse before any cleanup, and only demonstrably
// abandoned work is recovered. Includes a real second PROCESS. Uses the SCRIPTED FAKE runner (no containers).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DemoService } from '../src/runner/demo.ts';
import { DataDirLock, LOCK_FILE } from '../src/runner/ownership.ts';
import { IMAGE, fakeRunner } from './support/fake-runner.ts';
import { tempDir } from './support/replay.ts';

const CHILD = join(dirname(fileURLToPath(import.meta.url)), 'support', 'controller-child.ts');

describe('DataDirLock', () => {
  it('one owner at a time; release frees it; a released lock cannot be released twice by someone else', () => {
    const dir = tempDir('revenant-lock-');
    const a = DataDirLock.acquire(dir);
    assert.ok(a.ok);
    const b = DataDirLock.acquire(dir);
    assert.ok(!b.ok);
    assert.match(b.reason, new RegExp(`in use by process ${process.pid}`));
    a.lock.release();
    const c = DataDirLock.acquire(dir);
    assert.ok(c.ok);
    a.lock.release();
    assert.ok(c.lock.held(), 'an old owner releasing again does not remove the new lock');
    c.lock.release();
  });

  it('takes over only when the owner is demonstrably gone: dead process on this host, or no heartbeat', () => {
    const dir = tempDir('revenant-lock-');
    let now = Date.now();
    const a = DataDirLock.acquire(dir, { pid: 999_001, now: () => now });
    assert.ok(a.ok);
    assert.ok(!DataDirLock.acquire(dir, { isAlive: () => true, now: () => now }).ok, 'alive owner: refused');
    const dead = DataDirLock.acquire(dir, { isAlive: (pid) => pid !== 999_001, now: () => now });
    assert.ok(dead.ok);
    assert.equal(dead.recovered?.pid, 999_001);
    assert.match(dead.recovered!.why, /process 999001 no longer exists/);
    assert.equal(a.lock.held(), false, 'the old owner can tell it lost the lock');
    assert.equal(a.lock.heartbeat(), false);
    a.lock.release();
    assert.equal(dead.lock.held(), true, 'an owner that lost the lock cannot remove the new owner\'s lock');
    dead.lock.release();

    const other = DataDirLock.acquire(dir, { host: 'other-host', pid: 5 });
    assert.ok(other.ok);
    assert.ok(!DataDirLock.acquire(dir, { isAlive: () => false }).ok, 'another host: a pid check proves nothing, so refused');
    const old = new Date(Date.now() - 120_000);
    utimesSync(join(dir, LOCK_FILE), old, old);
    now = Date.now();
    const stale = DataDirLock.acquire(dir, { isAlive: () => true, now: () => now });
    assert.ok(stale.ok);
    assert.match(stale.recovered!.why, /no heartbeat for 1[12]\d s/);
    stale.lock.release();
    other.lock.release();
  });

  it('a lock file that cannot be read is not taken over until it is stale', () => {
    const dir = tempDir('revenant-lock-');
    writeFileSync(join(dir, LOCK_FILE), 'not json');
    const r = DataDirLock.acquire(dir);
    assert.ok(!r.ok);
    assert.match(r.reason, /cannot be read yet and is not stale/);
    const old = new Date(Date.now() - 120_000);
    utimesSync(join(dir, LOCK_FILE), old, old);
    const s = DataDirLock.acquire(dir);
    assert.ok(s.ok);
    s.lock.release();
  });

  it('the heartbeat keeps a live owner fresh', () => {
    const dir = tempDir('revenant-lock-');
    const a = DataDirLock.acquire(dir);
    assert.ok(a.ok);
    const old = new Date(Date.now() - 120_000);
    utimesSync(join(dir, LOCK_FILE), old, old);
    assert.equal(a.lock.heartbeat(), true);
    assert.ok(!DataDirLock.acquire(dir).ok, 'fresh again after the heartbeat');
    a.lock.release();
  });
});

function child(dataDir: string) {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CHILD, dataDir], { stdio: ['pipe', 'pipe', 'pipe'] }) as ChildProcessWithoutNullStreams;
  let buf = '';
  const events: Array<Record<string, unknown>> = [];
  const waiters: Array<() => void> = [];
  p.stdout.on('data', (d) => {
    buf += String(d);
    let nl: number;
    while ((nl = buf.indexOf('\n')) !== -1) {
      events.push(JSON.parse(buf.slice(0, nl)));
      buf = buf.slice(nl + 1);
      for (const w of waiters.splice(0)) w();
    }
  });
  let stderr = '';
  p.stderr.on('data', (d) => { stderr += String(d); });
  const exited = new Promise<number | null>((r) => p.once('exit', (code) => r(code)));
  // A failing assertion must not leave the child waiting for "go" and keep the test runner alive.
  const timer = setTimeout(() => p.kill('SIGKILL'), 60_000);
  timer.unref();
  void exited.then(() => clearTimeout(timer));
  const next = async (event: string, ms = 20_000): Promise<Record<string, unknown>> => {
    const end = Date.now() + ms;
    for (;;) {
      const e = events.find((x) => x['event'] === event);
      if (e !== undefined) return e;
      if (Date.now() > end) throw new Error(`no "${event}" from the child: ${JSON.stringify(events)} ${stderr.slice(0, 500)}`);
      await new Promise<void>((r) => { waiters.push(r); setTimeout(r, 200); });
    }
  };
  return { p, next, exited };
}

describe('Two controllers on one runner data directory (real second process)', () => {
  const second = (dataDir: string) =>
    new DemoService({ dataDir, runner: fakeRunner({ before: 'fail_build', after: 'pass' }, [], { promise: null }), docker: () => ({ available: true, detail: 'fake' }), imageId: () => IMAGE });

  it('active work in another process survives a second controller, which refuses before cleanup and cannot start', async (t) => {
    const dataDir = tempDir('revenant-two-');
    const c = child(dataDir);
    t.after(() => { c.p.kill('SIGKILL'); });
    const running = await c.next('running');
    const work = String(running['work']);
    assert.ok(existsSync(work), 'the child is mid-run');

    const s = second(dataDir);
    const claim = s.claim();
    assert.equal(claim.ok, false);
    if (!claim.ok) assert.match(claim.reason, new RegExp(`in use by process ${running['pid']}`));
    assert.ok(existsSync(work), 'a refused claim removed nothing');
    assert.equal(s.sweptWorkDirs, 0);
    const start = s.start();
    assert.match(start.unavailable ?? '', /in use by process/);
    assert.ok(existsSync(work), 'a refused start removed nothing');

    c.p.stdin.write('go\n');
    const done = await c.next('done');
    assert.equal(done['verdict'], 'restored', 'the child finished its own run normally');
    assert.equal(done['workLeft'], false, 'and cleaned up after itself');
    assert.equal(await c.exited, 0);

    const after = s.claim();
    assert.equal(after.ok, true, 'free once the child released the lock');
    assert.equal(s.recoveredFrom, null, 'nothing to recover after a clean release');
    assert.equal(s.sweptWorkDirs, 0);
    assert.equal(s.get(String(done['id']))?.verdict?.verdict, 'restored', "the child's record is intact");
    s.close();
  });

  it('recovers only demonstrably abandoned work: a killed controller\'s lock and work directory', async (t) => {
    const dataDir = tempDir('revenant-killed-');
    const c = child(dataDir);
    t.after(() => { c.p.kill('SIGKILL'); });
    const running = await c.next('running');
    const work = String(running['work']);
    c.p.kill('SIGKILL');
    await c.exited;
    assert.ok(existsSync(work), 'the killed run left its work directory');
    assert.ok(existsSync(join(dataDir, LOCK_FILE)), 'and its lock');
    assert.equal(JSON.parse(readFileSync(join(dataDir, LOCK_FILE), 'utf8')).pid, running['pid']);

    const s = second(dataDir);
    assert.equal(s.claim().ok, true);
    assert.equal(s.recoveredFrom?.pid, running['pid']);
    assert.match(s.recoveredFrom!.why, /no longer exists/);
    assert.equal(s.sweptWorkDirs, 1);
    assert.deepEqual(readdirSync(join(dataDir, 'work')), []);
    s.close();
  });

  it('the Docker sweep runs only with the lock held, and only for this directory and other owners', async () => {
    const dataDir = tempDir('revenant-sweep-');
    const seen: Array<{ dataDirId: string; owner: string }> = [];
    const mk = () => new DemoService({ dataDir, runner: fakeRunner({ before: 'fail_build', after: 'pass' }, [], { promise: null }), docker: () => ({ available: true, detail: 'fake' }), imageId: () => IMAGE, sweepDocker: (l) => { seen.push(l); return { containers: 0, volumes: 0, docker: true }; } });
    const a = mk();
    assert.equal(a.claim().ok, true);
    const b = mk();
    assert.equal(b.claim().ok, false);
    assert.equal(seen.length, 1, 'a refused claim does not sweep Docker');
    const owner = JSON.parse(readFileSync(join(dataDir, LOCK_FILE), 'utf8')).token;
    assert.equal(seen[0]!.owner, owner, 'the sweep excludes the current owner');
    assert.match(seen[0]!.dataDirId, /^[0-9a-f]{16}$/);
    a.close();
  });
});
