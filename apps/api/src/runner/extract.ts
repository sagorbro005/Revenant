// Bounded extraction of a container's /home/node/out. `docker cp <container>:/home/node/out -` streams a tar archive
// to stdout. The stream is counted while it is spooled: once it would exceed the budget, the copy is stopped and
// nothing more is written. The spooled archive is then extracted with strict entry checks. So the bytes this side
// writes never exceed the budget for the archive plus the budget for the extracted files.
import { spawn } from 'node:child_process';
import { closeSync, createWriteStream, mkdirSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';

export type Spooled = { readonly ok: true; readonly bytes: number } | { readonly ok: false; readonly bytes: number; readonly problem: string };

/**
 * Copies `source` into `file`, writing at most `budget` bytes. When the next chunk would pass the budget, the
 * source is destroyed and the partial file removed. A source that errors is a failed copy.
 */
export function spoolBounded(source: Readable, file: string, budget: number): Promise<Spooled> {
  return new Promise((done) => {
    const out = createWriteStream(file, { flags: 'wx', mode: 0o600 });
    let bytes = 0;
    let settled = false;
    const finish = (r: Spooled): void => {
      if (settled) return;
      settled = true;
      source.removeAllListeners('data');
      if (!r.ok) {
        source.destroy();
        out.destroy();
        out.once('close', () => {
          rmSync(file, { force: true });
          done(r);
        });
        if (out.closed) {
          rmSync(file, { force: true });
          done(r);
        }
      } else {
        out.end(() => done(r));
      }
    };
    source.on('data', (chunk: Buffer) => {
      if (settled) return;
      if (bytes + chunk.length > budget) {
        finish({ ok: false, bytes, problem: `The run outputs exceed the ${budget}-byte extraction budget; the copy was stopped at ${bytes} bytes and discarded.` });
        return;
      }
      bytes += chunk.length;
      if (!out.write(chunk)) {
        source.pause();
        out.once('drain', () => source.resume());
      }
    });
    source.once('end', () => finish({ ok: true, bytes }));
    source.once('error', (e) => finish({ ok: false, bytes, problem: `The output stream failed: ${e.message.slice(0, 120)}` }));
    out.once('error', (e) => finish({ ok: false, bytes, problem: `The output could not be written: ${e.message.slice(0, 120)}` }));
  });
}

export type Extracted = { readonly ok: true; readonly files: number; readonly bytes: number } | { readonly ok: false; readonly problem: string };

const SEGMENT = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_DEPTH = 8;
const MAX_ENTRIES = 10_000;

/** A safe relative path under `out/`, or null. Rejects absolute paths, `..`, `.`, empty and odd characters. */
export function safeEntryPath(name: string): string | null {
  const trimmed = name.endsWith('/') ? name.slice(0, -1) : name;
  const parts = trimmed.split('/');
  if (parts.length === 0 || parts.length > MAX_DEPTH || parts[0] !== 'out') return null;
  for (const p of parts) if (!SEGMENT.test(p) || p === '.' || p === '..') return null;
  return parts.join('/');
}

const octal = (b: Buffer, start: number, len: number): number | null => {
  const s = b.subarray(start, start + len).toString('ascii').replace(/\0.*$/s, '').trim();
  return /^[0-7]{1,12}$/.test(s) ? parseInt(s, 8) : null;
};
const str = (b: Buffer, start: number, len: number): string => b.subarray(start, start + len).toString('utf8').replace(/\0.*$/s, '');

/**
 * Extracts a spooled tar into `destDir`. Only directories and regular files under `out/` are accepted; links,
 * devices, unsafe paths, duplicate files, a bad checksum or a truncated archive reject the whole extraction, and
 * anything already extracted is removed. Extracted file bytes never exceed `budget`.
 */
export function extractTar(tarFile: string, destDir: string, budget: number): Extracted {
  const root = resolve(destDir);
  const outRoot = join(root, 'out');
  const fail = (problem: string): Extracted => {
    rmSync(outRoot, { recursive: true, force: true });
    return { ok: false, problem };
  };
  const fd = openSync(tarFile, 'r');
  try {
    const header = Buffer.alloc(512);
    let pos = 0;
    let files = 0;
    let bytes = 0;
    let entries = 0;
    let longName: string | null = null;
    let paxPath: string | null = null;
    let paxSize: number | null = null;
    const seen = new Set<string>();
    const read = (buf: Buffer, at: number): number => readSync(fd, buf, 0, buf.length, at);
    for (;;) {
      if (read(header, pos) !== 512) return fail('The run output archive is truncated (no end-of-archive marker).');
      pos += 512;
      if (header.every((x) => x === 0)) {
        const second = Buffer.alloc(512);
        if (read(second, pos) !== 512 || !second.every((x) => x === 0)) return fail('The run output archive has an incomplete end-of-archive marker.');
        break;
      }
      if ((entries += 1) > MAX_ENTRIES) return fail(`The run output archive has more than ${MAX_ENTRIES} entries.`);
      const sum = octal(header, 148, 8);
      let computed = 0;
      for (let i = 0; i < 512; i += 1) computed += i >= 148 && i < 156 ? 32 : header[i]!;
      if (sum === null || sum !== computed) return fail('The run output archive has a header with a bad checksum.');
      const type = String.fromCharCode(header[156]!);
      const size = paxSize ?? octal(header, 124, 12);
      if (size === null || size < 0) return fail('The run output archive has an entry with an unreadable size.');
      const padded = Math.ceil(size / 512) * 512;
      if (type === 'x' || type === 'g' || type === 'L') {
        if (size > 64 * 1024) return fail('The run output archive has an oversized extended header.');
        const data = Buffer.alloc(size);
        if (read(data, pos) !== size) return fail('The run output archive is truncated inside an extended header.');
        pos += padded;
        if (type === 'L') longName = data.toString('utf8').replace(/\0.*$/s, '');
        if (type === 'x') {
          for (const rec of data.toString('utf8').split('\n').filter(Boolean)) {
            const m = /^\d+ ([^=]+)=(.*)$/s.exec(rec);
            if (m?.[1] === 'path') paxPath = m[2]!;
            if (m?.[1] === 'size') paxSize = /^\d{1,15}$/.test(m[2]!) ? Number(m[2]) : -1;
          }
          if (paxSize === -1) return fail('The run output archive has an unreadable extended size.');
        }
        continue;
      }
      // The 155-byte prefix field exists only in POSIX ustar headers ("ustar\0"); GNU headers use those bytes otherwise.
      const prefix = header.subarray(257, 263).toString('latin1') === 'ustar\0' ? str(header, 345, 155) : '';
      const rawName = paxPath ?? longName ?? (prefix === '' ? str(header, 0, 100) : `${prefix}/${str(header, 0, 100)}`);
      longName = null;
      paxPath = null;
      paxSize = null;
      const rel = safeEntryPath(rawName);
      if (rel === null) return fail(`The run output archive has an unsafe entry path (${JSON.stringify(rawName.slice(0, 80))}).`);
      const target = resolve(root, ...rel.split('/'));
      if (target !== outRoot && !target.startsWith(outRoot + sep)) return fail('The run output archive has an entry outside the output directory.');
      if (type === '5') {
        mkdirSync(target, { recursive: true });
        pos += padded;
        continue;
      }
      if (type !== '0' && type !== '\0' && type !== '7') return fail(`The run output archive has a ${type === '1' ? 'hard link' : type === '2' ? 'symbolic link' : `type "${type}"`} entry, which is not accepted.`);
      if (seen.has(rel)) return fail(`The run output archive lists ${rel} more than once.`);
      seen.add(rel);
      if (bytes + size > budget) return fail(`The run outputs exceed the ${budget}-byte extraction budget.`);
      const data = Buffer.alloc(size);
      if (size > 0 && read(data, pos) !== size) return fail('The run output archive is truncated inside a file.');
      mkdirSync(resolve(target, '..'), { recursive: true });
      writeFileSync(target, data, { flag: 'wx', mode: 0o644 });
      bytes += size;
      files += 1;
      pos += padded;
    }
    return { ok: true, files, bytes };
  } catch (e) {
    return fail(`The run output archive could not be extracted: ${(e as Error).message.slice(0, 120)}`);
  } finally {
    closeSync(fd);
  }
}

/** The copy process: tests replace it; production runs `docker cp <container>:/home/node/out -`. */
export type CopySource = () => { readonly stdout: Readable; readonly exit: Promise<number | null>; kill(): void };

export const dockerCpSource = (container: string, timeoutMs = 120_000): CopySource => () => {
  const child = spawn('docker', ['cp', `${container}:/home/node/out`, '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const timer = setTimeout(() => child.kill(), timeoutMs);
  const exit = new Promise<number | null>((r) => {
    child.once('close', (code) => {
      clearTimeout(timer);
      r(code);
    });
    child.once('error', () => {
      clearTimeout(timer);
      r(null);
    });
  });
  return { stdout: child.stdout!, exit, kill: () => child.kill() };
};

/**
 * Copies a container's outputs into `<destDir>/out` within `budget` bytes. Stops the copy as soon as the archive
 * would pass the budget, and rejects a failed, interrupted or malformed copy. Leaves no partial output behind.
 */
export async function copyOutBounded(source: CopySource, destDir: string, budget: number): Promise<{ readonly ok: true; readonly files: number; readonly bytes: number } | { readonly ok: false; readonly problem: string }> {
  mkdirSync(destDir, { recursive: true });
  const tar = join(destDir, 'out.tar.partial');
  rmSync(tar, { force: true });
  const proc = source();
  const spooled = await spoolBounded(proc.stdout, tar, budget);
  if (!spooled.ok) {
    proc.kill();
    await proc.exit;
    rmSync(tar, { force: true });
    return { ok: false, problem: spooled.problem };
  }
  const code = await proc.exit;
  if (code !== 0) {
    rmSync(tar, { force: true });
    return { ok: false, problem: `docker cp ${code === null ? 'did not complete' : `exited with code ${code}`}; the outputs were not used.` };
  }
  const extracted = extractTar(tar, destDir, budget);
  rmSync(tar, { force: true });
  return extracted;
}
