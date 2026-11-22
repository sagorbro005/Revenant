// Import ownership and recovery. Includes real child processes sharing one SQLite file.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { runCli } from '../src/cli.ts';
import { loadEnv, DEFAULT_LIMITS } from '../src/config.ts';
import { openDatabase } from '../src/db/open.ts';
import { getCollection, getCollectionOwner, heartbeat, markInterruptedCollections, startCollection } from '../src/db/store.ts';
import { ImportService } from '../src/ingest/service.ts';
import { count, fixedSource, memoryDb } from './support/helpers.ts';
import { tempDir } from './support/replay.ts';
import { SyntheticGitHub } from './support/synthetic-github.ts';

const CHILD = join(import.meta.dirname, 'support', 'owner-process.ts');

interface Child {
  readonly proc: ChildProcessWithoutNullStreams;
  readonly info: { collectionId: string; pid: number; ownerId: string };
  readonly lines: string[];
}

function startChild(dbPath: string): Promise<Child> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CHILD, dbPath], { stdio: ['pipe', 'pipe', 'pipe'] });
    const lines: string[] = [];
    let buf = '';
    let err = '';
    proc.stderr.on('data', (d) => { err += d; });
    proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        lines.push(line);
        if (lines.length === 1) resolve({ proc, info: JSON.parse(line), lines });
      }
    });
    proc.on('exit', (code) => { if (lines.length === 0) reject(new Error(`child exited ${code}: ${err}`)); });
  });
}
const exited = (p: ChildProcessWithoutNullStreams): Promise<number | null> => new Promise((r) => (p.exitCode !== null ? r(p.exitCode) : p.on('exit', (c) => r(c))));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('Two processes sharing one database', () => {
  it('a second importer neither interrupts nor duplicates an import owned by a live process, and can wait for it', async () => {
    const dbPath = join(tempDir(), 'shared.db');
    openDatabase(dbPath).close(); // migrate once up front
    const child = await startChild(dbPath);
    try {
      const db = openDatabase(dbPath);
      const before = getCollectionOwner(db, child.info.collectionId)!;
      assert.equal(before.status, 'running');
      assert.equal(before.ownerPid, child.info.pid);
      assert.notEqual(before.ownerPid, process.pid);

      // Recovery in this process must leave the other process's work alone.
      const service = new ImportService({ db, transportSource: fixedSource(new SyntheticGitHub()), sleep: (ms) => sleep(Math.min(ms, 50)) });
      const recovery = service.recoverInterrupted();
      assert.deepEqual(recovery.interrupted, []);
      assert.ok(recovery.active.some((a) => a.id === child.info.collectionId));
      assert.equal(getCollectionOwner(db, child.info.collectionId)!.status, 'running');

      // Starting the same repository joins it instead of creating or mutating anything.
      const joined = service.start('synthetic-org', 'synthetic-app');
      assert.equal(joined.collectionId, child.info.collectionId);
      assert.equal(joined.shared, true);
      assert.equal(joined.ownedElsewhere, true);
      assert.equal(joined.ownerPid, child.info.pid);
      assert.equal(count(db, 'collections'), 1);

      // The CLI refuses clearly after a bounded wait, and changes nothing.
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(['import', 'https://github.com/synthetic-org/synthetic-app'], {
        env: loadEnv({}), fixturesDir: tempDir(), out: (l) => out.push(l), err: (l) => err.push(l), db,
        liveTransport: () => new SyntheticGitHub(), waitForOtherMs: 300,
      });
      assert.equal(code, 3);
      assert.match(out.join('\n'), new RegExp(`Another process \\(pid ${child.info.pid}\\) is already importing`));
      assert.match(err.join('\n'), /still running .* Nothing was changed/);
      assert.equal(count(db, 'collections'), 1);
      const during = getCollectionOwner(db, child.info.collectionId)!;
      assert.equal(during.status, 'running');
      assert.equal(during.ownerId, child.info.ownerId);

      // The owner is alive and heartbeating.
      await sleep(400);
      assert.notEqual(getCollectionOwner(db, child.info.collectionId)!.heartbeatAt, before.heartbeatAt, 'heartbeat advanced');

      // Let the owner finish; the waiter sees the final state.
      child.proc.stdin.write('go\n');
      assert.equal(await service.waitFor(child.info.collectionId, 10_000, 50), 'completed');
      assert.equal(await exited(child.proc), 0);
      const done = getCollection(db, child.info.collectionId)!;
      assert.equal(done.status, 'completed');
      assert.match(done.fingerprints?.content ?? '', /^[0-9a-f]{64}$/);
      db.close();
    } finally {
      if (child.proc.exitCode === null) child.proc.kill('SIGKILL');
    }
  });

  it('recovers an import whose owner process genuinely crashed', async () => {
    const dbPath = join(tempDir(), 'crash.db');
    openDatabase(dbPath).close();
    const child = await startChild(dbPath);
    child.proc.kill('SIGKILL');
    await exited(child.proc);

    const db = openDatabase(dbPath);
    assert.equal(getCollectionOwner(db, child.info.collectionId)!.status, 'running', 'the crash left it running');
    const service = new ImportService({ db, transportSource: fixedSource(new SyntheticGitHub()) });
    const recovery = service.recoverInterrupted();
    assert.deepEqual(recovery.interrupted.map((r) => r.id), [child.info.collectionId]);
    assert.match(recovery.interrupted[0]!.reason, new RegExp(`pid ${child.info.pid}\\) no longer exists`));
    const view = getCollection(db, child.info.collectionId)!;
    assert.equal(view.status, 'interrupted');
    assert.equal(view.error?.code, 'interrupted');

    // A fresh import then proceeds normally.
    const next = service.start('synthetic-org', 'synthetic-app');
    assert.equal(next.shared, false);
    await service.idle();
    assert.equal(getCollection(db, next.collectionId)!.status, 'completed');
    db.close();
  });
});

describe('Recovery rules (single process, injected clock)', () => {
  const T0 = new Date('2026-11-23T10:00:00.000Z');
  const at = (ms: number) => new Date(T0.getTime() + ms);
  const owner = (id: string, host = 'other-host', pid = 4242) => ({ id, pid, host });
  const start = (db: ReturnType<typeof memoryDb>, repoKey: string, o = owner('own_a')) =>
    startCollection(db, { repoKey, origin: 'synthetic_fixture', limits: DEFAULT_LIMITS, replaySource: null, now: T0, owner: o });
  const recover = (db: ReturnType<typeof memoryDb>, now: Date, extra: Partial<Parameters<typeof markInterruptedCollections>[1]> = {}) =>
    markInterruptedCollections(db, { now, host: 'this-host', ownIds: new Set(), staleAfterMs: 60_000, isProcessAlive: () => null, ...extra });

  it('a remote owner is interrupted only after its heartbeat is stale, and heartbeats keep it alive', () => {
    const db = memoryDb();
    const c = start(db, 'a/b');
    assert.deepEqual(recover(db, at(30_000)).interrupted, []);
    assert.ok(heartbeat(db, c.id, 'own_a', at(50_000)));
    assert.deepEqual(recover(db, at(100_000)).interrupted, [], 'the heartbeat at +50 s keeps it fresh at +100 s');
    const r = recover(db, at(111_000));
    assert.deepEqual(r.interrupted.map((x) => x.id), [c.id]);
    assert.match(r.interrupted[0]!.reason, /No heartbeat from the owner for 61 s/);
  });

  it('a same-host owner whose process is alive is never interrupted while it heartbeats; a dead one is interrupted at once', () => {
    const db = memoryDb();
    const alive = start(db, 'a/alive', owner('own_live', 'this-host', 111));
    const dead = start(db, 'a/dead', owner('own_dead', 'this-host', 222));
    const r = recover(db, at(1_000), { isProcessAlive: (pid) => pid === 111 });
    assert.deepEqual(r.interrupted.map((x) => x.id), [dead.id]);
    assert.ok(r.active.some((x) => x.id === alive.id));
  });

  it('never interrupts the caller’s own collections, even if stale', () => {
    const db = memoryDb();
    const mine = start(db, 'a/mine', owner('own_me', 'this-host', process.pid));
    const r = recover(db, at(10 * 60_000), { ownIds: new Set(['own_me']), isProcessAlive: () => false });
    assert.deepEqual(r.interrupted, []);
    assert.equal(getCollectionOwner(db, mine.id)!.status, 'running');
  });

  it('a heartbeat after the recovery decision wins: the conditional update leaves the collection running', () => {
    const db = memoryDb();
    const c = start(db, 'a/b');
    // Recovery judges by the stored heartbeat. If the owner heartbeats in between, the update must not apply.
    const stmt = db.prepare("UPDATE collections SET status = 'interrupted' WHERE id = ? AND status = 'running' AND COALESCE(heartbeat_at, '') = ?");
    const judged = getCollectionOwner(db, c.id)!.heartbeatAt!;
    heartbeat(db, c.id, 'own_a', at(5_000));
    assert.equal(stmt.run(c.id, judged).changes, 0);
    assert.equal(getCollectionOwner(db, c.id)!.status, 'running');
  });

  it('a heartbeat from a different owner ID is rejected', () => {
    const db = memoryDb();
    const c = start(db, 'a/b');
    assert.equal(heartbeat(db, c.id, 'own_intruder', at(1_000)), false);
  });

  it('rows from before ownership existed are recovered only when old', () => {
    const db = memoryDb();
    db.prepare(
      "INSERT INTO collections (id, repo_key, status, data_origin, collector_version, limits_json, started_at) VALUES ('col_000000000000000000000001', 'x/y', 'running', 'live_github', 'ingest/1', '{}', ?)",
    ).run(T0.toISOString());
    assert.deepEqual(recover(db, at(30_000)).interrupted, []);
    const r = recover(db, at(120_000));
    assert.equal(r.interrupted.length, 1);
    assert.match(r.interrupted[0]!.reason, /No owner was recorded/);
  });

  it('the service heartbeats while its import runs and stops afterwards', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    let release!: () => void;
    github.hold = new Promise<void>((r) => { release = r; });
    const service = new ImportService({ db, transportSource: fixedSource(github), heartbeatMs: 20 });
    const s = service.start('synthetic-org', 'synthetic-app');
    const first = getCollectionOwner(db, s.collectionId)!.heartbeatAt;
    await sleep(120);
    const later = getCollectionOwner(db, s.collectionId)!.heartbeatAt;
    assert.notEqual(later, first);
    release();
    await service.idle();
    const finished = getCollectionOwner(db, s.collectionId)!.heartbeatAt;
    await sleep(100);
    assert.equal(getCollectionOwner(db, s.collectionId)!.heartbeatAt, finished, 'no heartbeats after completion');
  });
});
