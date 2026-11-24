// Ownership of one runner data directory. At most one live controller may run verifications in, or clean up, a
// data directory. The lock file is created exclusively; its content (token, pid, host) never changes, and its
// modification time is the heartbeat. A lock is taken over only when its owner is demonstrably gone:
//   - same host and the owning process no longer exists, or
//   - no heartbeat for staleMs (any host; also covers a reused process ID).
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

export const LOCK_FILE = 'controller.lock';
export const DEFAULT_STALE_MS = 60_000;

export interface LockOwner {
  readonly token: string;
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
}

export interface LockEnv {
  readonly now?: () => number;
  readonly staleMs?: number;
  readonly pid?: number;
  readonly host?: string;
  /** Whether a process with this ID exists on this host. */
  readonly isAlive?: (pid: number) => boolean;
}

export type Acquired =
  | { readonly ok: true; readonly lock: DataDirLock; readonly recovered: (LockOwner & { readonly why: string }) | null }
  | { readonly ok: false; readonly owner: LockOwner | null; readonly reason: string };

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readOwner(path: string): LockOwner | null {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8')) as Partial<LockOwner>;
    if (typeof v.token === 'string' && /^[0-9a-f]{32}$/.test(v.token) && Number.isInteger(v.pid) && typeof v.host === 'string' && typeof v.startedAt === 'string') {
      return { token: v.token, pid: v.pid!, host: v.host, startedAt: v.startedAt };
    }
  } catch {
    // missing or unreadable
  }
  return null;
}

/** Locks currently held by this process, released on exit so a clean shutdown never leaves a stale lock. */
const held = new Set<DataDirLock>();
let exitHook = false;

export class DataDirLock {
  readonly dir: string;
  readonly owner: LockOwner;
  readonly #path: string;
  readonly #timer: NodeJS.Timeout;
  #released = false;

  private constructor(dir: string, owner: LockOwner, heartbeatMs: number) {
    this.dir = dir;
    this.owner = owner;
    this.#path = join(dir, LOCK_FILE);
    this.#timer = setInterval(() => this.heartbeat(), heartbeatMs);
    this.#timer.unref();
    held.add(this);
    if (!exitHook) {
      exitHook = true;
      process.once('exit', () => {
        for (const l of held) l.release();
      });
    }
  }

  /** Tries to become the owner of `dir`. Never removes a lock whose owner may still be alive. */
  static acquire(dir: string, env: LockEnv = {}): Acquired {
    const now = env.now ?? Date.now;
    const staleMs = env.staleMs ?? DEFAULT_STALE_MS;
    const me = { pid: env.pid ?? process.pid, host: env.host ?? hostname() };
    const isAlive = env.isAlive ?? processAlive;
    mkdirSync(dir, { recursive: true });
    const path = join(dir, LOCK_FILE);
    let recovered: (LockOwner & { why: string }) | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const owner: LockOwner = { token: randomBytes(16).toString('hex'), pid: me.pid, host: me.host, startedAt: new Date(now()).toISOString() };
      try {
        const fd = openSync(path, 'wx', 0o644);
        try {
          writeSync(fd, `${JSON.stringify(owner)}\n`);
        } finally {
          closeSync(fd);
        }
        return { ok: true, lock: new DataDirLock(dir, owner, Math.max(1000, Math.floor(staleMs / 6))), recovered };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      // The lock exists. Decide whether its owner is demonstrably gone.
      let mtime: number;
      try {
        mtime = statSync(path).mtimeMs;
      } catch {
        continue; // released meanwhile: try again
      }
      const current = readOwner(path);
      const age = now() - mtime;
      let why: string | null = null;
      if (age > staleMs) why = `no heartbeat for ${Math.round(age / 1000)} s`;
      else if (current !== null && current.host === me.host && current.pid !== me.pid && !isAlive(current.pid)) why = `process ${current.pid} no longer exists`;
      if (why === null) {
        const reason = current === null
          ? 'The runner data directory has a lock that cannot be read yet and is not stale. Try again shortly.'
          : `The runner data directory is in use by process ${current.pid} on ${current.host} (since ${current.startedAt}).`;
        return { ok: false, owner: current, reason };
      }
      // Take over atomically: move the abandoned lock aside (only one taker can), then check that what was moved is
      // the lock that was judged abandoned. If a live owner replaced it in between, put that lock back.
      const aside = `${path}.abandoned-${randomBytes(6).toString('hex')}`;
      try {
        renameSync(path, aside);
      } catch {
        continue;
      }
      const moved = readOwner(aside);
      if (current !== null && moved?.token !== current.token) {
        try {
          linkSync(aside, path);
        } catch {
          // someone else already holds a new lock; theirs stays
        }
        rmSync(aside, { force: true });
        return { ok: false, owner: moved, reason: 'Another controller took over the runner data directory at the same time.' };
      }
      rmSync(aside, { force: true });
      recovered = current === null ? null : { ...current, why };
    }
    return { ok: false, owner: null, reason: 'Could not acquire the runner data directory lock after 3 attempts.' };
  }

  /** True while this lock file still carries this owner's token. */
  held(): boolean {
    return !this.#released && readOwner(this.#path)?.token === this.owner.token;
  }

  /** Refreshes the heartbeat (the lock file's modification time), only while this owner still holds it. */
  heartbeat(): boolean {
    if (!this.held()) return false;
    const t = new Date();
    try {
      utimesSync(this.#path, t, t);
      return true;
    } catch {
      return false;
    }
  }

  /** Removes the lock if this owner still holds it. Idempotent. */
  release(): void {
    if (this.#released) return;
    clearInterval(this.#timer);
    held.delete(this);
    if (existsSync(this.#path) && readOwner(this.#path)?.token === this.owner.token) {
      try {
        unlinkSync(this.#path);
      } catch {
        // already gone
      }
    }
    this.#released = true;
  }
}
