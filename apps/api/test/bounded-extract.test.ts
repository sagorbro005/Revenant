// Bounded extraction of run outputs: the copy is stopped at the budget, entries are validated, and failed or
// interrupted copies leave nothing behind. Archives are built in the test (no containers).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import { copyOutBounded, extractTar, safeEntryPath, spoolBounded } from '../src/runner/extract.ts';
import type { CopySource } from '../src/runner/extract.ts';
import { treeBytes } from '../src/safeguards.ts';
import { tempDir } from './support/replay.ts';

const MiB = 1024 * 1024;

/** One ustar header (+ data, padded). type '0' file, '5' directory, '2' symlink, '1' hard link, 'x' pax. */
function entry(name: string, data: Buffer | string | null, type = '0', opts: { size?: number; linkname?: string; gnu?: boolean } = {}): Buffer {
  const body = data === null ? Buffer.alloc(0) : Buffer.from(data);
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0, 'utf8');
  h.write('0000644\0', 100, 'ascii');
  h.write('0001750\0', 108, 'ascii');
  h.write('0001750\0', 116, 'ascii');
  h.write(`${(opts.size ?? body.length).toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  h.write('00000000000\0', 136, 'ascii');
  h.write('        ', 148, 'ascii');
  h.write(type, 156, 'ascii');
  if (opts.linkname) h.write(opts.linkname, 157, 'utf8');
  if (opts.gnu) h.write('ustar  \0', 257, 'latin1');
  else h.write('ustar\u000000', 257, 'latin1');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}
const END = Buffer.alloc(1024);
const tar = (...parts: Buffer[]) => Buffer.concat([...parts, END]);
const pax = (records: Record<string, string>) => {
  const body = Object.entries(records).map(([k, v]) => {
    const rec = ` ${k}=${v}\n`;
    let len = rec.length + 2;
    if (String(len).length + rec.length !== len) len = String(len + 1).length + rec.length;
    return `${len}${rec}`;
  }).join('');
  return entry('PaxHeader', body, 'x');
};
const extractBuf = (buf: Buffer, budget = MiB) => {
  const dir = tempDir('revenant-extract-');
  const file = join(dir, 'in.tar');
  writeFileSync(file, buf);
  return { dir, r: extractTar(file, dir, budget) };
};

describe('safeEntryPath', () => {
  it('accepts only plain relative paths under out/', () => {
    assert.equal(safeEntryPath('out/'), 'out');
    assert.equal(safeEntryPath('out/steps/build.log'), 'out/steps/build.log');
    for (const bad of ['/etc/passwd', '../out/x', 'out/../x', 'out/./x', 'outside/x', 'out//x', 'out/a b', 'out\\x', 'C:/x', `out/${'a/'.repeat(9)}x`]) assert.equal(safeEntryPath(bad), null, bad);
  });
});

describe('extractTar', () => {
  it('extracts directories and regular files under out/, including long names via pax', () => {
    const long = `out/steps/${'n'.repeat(120)}.log`;
    const { dir, r } = extractBuf(tar(entry('out/', null, '5'), entry('out/steps/', null, '5'), entry('out/status', 'passed\n'), pax({ path: long }), entry('ignored-short-name', 'x')));
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok) assert.deepEqual([r.files, r.bytes], [2, 8]);
    assert.equal(readFileSync(join(dir, 'out', 'status'), 'utf8'), 'passed\n');
    assert.ok(existsSync(join(dir, ...long.split('/'))));
  });

  it('rejects traversal, absolute paths, links, devices, duplicates and bad checksums, leaving no output', () => {
    const cases: Array<[string, Buffer, RegExp]> = [
      ['traversal', tar(entry('out/../evil', 'x')), /unsafe entry path/],
      ['absolute', tar(entry('/tmp/evil', 'x')), /unsafe entry path/],
      ['outside out/', tar(entry('other/x', 'x')), /unsafe entry path/],
      ['pax traversal', tar(pax({ path: '../../evil' }), entry('out/fine', 'x')), /unsafe entry path/],
      ['symlink', tar(entry('out/link', null, '2', { linkname: '/etc/passwd' })), /symbolic link/],
      ['hard link', tar(entry('out/a', 'x'), entry('out/b', null, '1', { linkname: 'out/a' })), /hard link/],
      ['device', tar(entry('out/dev', null, '3')), /type "3"/],
      ['duplicate', tar(entry('out/a', 'x'), entry('out/a', 'y')), /more than once/],
    ];
    for (const [label, buf, re] of cases) {
      const { dir, r } = extractBuf(buf);
      assert.ok(!r.ok && re.test(r.problem), `${label}: ${JSON.stringify(r)}`);
      assert.equal(existsSync(join(dir, 'out')), false, `${label}: nothing left under out/`);
      assert.equal(existsSync(join(dir, '..', 'evil')) || existsSync(join(dir, 'evil')), false, label);
    }
    const bad = entry('out/a', 'x');
    bad[0x95] = bad[0x95]! ^ 1;
    const { r } = extractBuf(tar(bad));
    assert.ok(!r.ok && /bad checksum/.test(r.problem));
  });

  it('rejects a truncated archive (a failed or interrupted copy) and removes what was extracted', () => {
    const full = tar(entry('out/', null, '5'), entry('out/a', 'x'.repeat(2000)), entry('out/b', 'y'));
    for (const cut of [full.length - 1024, 512 + 512 + 700, 600]) {
      const { dir, r } = extractBuf(full.subarray(0, cut));
      assert.ok(!r.ok && /truncated|incomplete/.test(r.problem), `cut ${cut}: ${JSON.stringify(r)}`);
      assert.equal(existsSync(join(dir, 'out')), false);
    }
  });

  it('never writes file bytes beyond the budget, even when headers declare more', () => {
    const { dir, r } = extractBuf(tar(entry('out/a', 'x'.repeat(600)), entry('out/b', 'y'.repeat(600))), 1000);
    assert.ok(!r.ok && /extraction budget/.test(r.problem));
    assert.equal(existsSync(join(dir, 'out')), false);
  });
});

describe('spoolBounded and copyOutBounded', () => {
  /** An endless stream of 1 MiB chunks, counting how many were produced. */
  const endless = () => {
    const state = { produced: 0, destroyed: false };
    const stream = new Readable({
      read() {
        state.produced += 1;
        this.push(Buffer.alloc(MiB, 0x61));
      },
      destroy(err, cb) {
        state.destroyed = true;
        cb(err);
      },
    });
    return { stream, state };
  };

  it('regression: oversized output is stopped at the budget, never written past it, and the source is destroyed', async () => {
    const dir = tempDir('revenant-spool-');
    const { stream, state } = endless();
    const file = join(dir, 'out.tar.partial');
    let peak = 0;
    const watch = setInterval(() => { peak = Math.max(peak, treeBytes(dir)); }, 1);
    const r = await spoolBounded(stream, file, 4 * MiB + 100);
    clearInterval(watch);
    assert.equal(r.ok, false);
    assert.ok(r.bytes <= 4 * MiB + 100, `wrote ${r.bytes}`);
    assert.equal(r.bytes, 4 * MiB, 'stops before the chunk that would cross the budget');
    assert.ok(peak <= 4 * MiB + 100, `peak on disk ${peak}`);
    assert.equal(state.destroyed, true);
    assert.ok(state.produced < 12, `the source was not drained: ${state.produced} chunks produced`);
    assert.equal(existsSync(file), false, 'the partial archive is removed');
  });

  const source = (bytes: Readable, code: number | null, killed: { n: number }): CopySource => () => ({
    stdout: bytes,
    exit: new Promise((r) => {
      bytes.once('close', () => r(code));
      bytes.once('end', () => r(code));
    }),
    kill: () => { killed.n += 1; },
  });

  it('regression: copyOutBounded stops an endless copy, kills it, and leaves no output and no archive', async () => {
    const dir = tempDir('revenant-copy-');
    const { stream } = endless();
    const killed = { n: 0 };
    const r = await copyOutBounded(source(stream, null, killed), dir, 3 * MiB);
    assert.ok(!r.ok && /exceed the 3145728-byte extraction budget/.test(r.problem), JSON.stringify(r));
    assert.equal(killed.n, 1);
    assert.deepEqual(readdirSync(dir), []);
  });

  it('copyOutBounded extracts a good archive, and rejects a copy that exited nonzero or was cut short', async () => {
    const good = tar(entry('out/', null, '5'), entry('out/status', 'passed\n'));
    const ok = tempDir('revenant-copy-');
    const r = await copyOutBounded(source(Readable.from([good]), 0, { n: 0 }), ok, MiB);
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(readdirSync(ok), ['out']);
    assert.equal(readFileSync(join(ok, 'out', 'status'), 'utf8'), 'passed\n');

    const failed = tempDir('revenant-copy-');
    const f = await copyOutBounded(source(Readable.from([good]), 1, { n: 0 }), failed, MiB);
    assert.ok(!f.ok && /docker cp exited with code 1/.test(f.problem));
    assert.deepEqual(readdirSync(failed), []);

    const cut = tempDir('revenant-copy-');
    const c = await copyOutBounded(source(Readable.from([good.subarray(0, 700)]), 0, { n: 0 }), cut, MiB);
    assert.ok(!c.ok && /truncated/.test(c.problem));
    assert.deepEqual(readdirSync(cut), []);

    const broken = tempDir('revenant-copy-');
    const err = new Readable({ read() { this.destroy(new Error('pipe broke')); } });
    const e = await copyOutBounded(source(err, null, { n: 0 }), broken, MiB);
    assert.ok(!e.ok && /output stream failed: pipe broke/.test(e.problem));
    assert.deepEqual(readdirSync(broken), []);
  });
});
