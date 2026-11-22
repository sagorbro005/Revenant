// Owner condition 4 / FE-7: the patch may change test files only by swapping the compiler import line.
// Compares every file under test/ in the pristine and patched trees. Standard library only.
// Usage: node test-integrity.mjs <origDir> <patchedDir> <report.json>
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const [orig, patched, out] = process.argv.slice(2);
const ALLOWED_FROM = "    sass = require('node-sass'),";
const ALLOWED_TO = "    sass = require('sass'),";
const ALLOWED_FILES = new Set(['test/sassTests.js', 'test/scssTests.js']);
const TOKENS = {
  it: /^\s*it\(/gm,
  describe: /^\s*describe\(/gm,
  should: /\.should\b|\bshould\./g,
  expect: /\.expect\(/g,
  renderSync: /renderSync\(/g,
  done: /\bdone\(/g,
};

function walk(root, dir = root, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(root, p, acc);
    else acc.push(relative(root, p).split('\\').join('/'));
  }
  return acc;
}

const violations = [];
const files = {};
const origFiles = walk(orig, join(orig, 'test')).sort();
const patchedFiles = walk(patched, join(patched, 'test')).sort();
if (JSON.stringify(origFiles) !== JSON.stringify(patchedFiles)) violations.push({ kind: 'file_set_changed', orig: origFiles, patched: patchedFiles });

for (const f of origFiles) {
  if (!patchedFiles.includes(f)) continue;
  const a = readFileSync(join(orig, f), 'utf8');
  const b = readFileSync(join(patched, f), 'utf8');
  const la = a.split('\n');
  const lb = b.split('\n');
  const changed = [];
  if (la.length !== lb.length) violations.push({ kind: 'line_count_changed', file: f, orig: la.length, patched: lb.length });
  for (let i = 0; i < Math.max(la.length, lb.length); i += 1) {
    if (la[i] === lb[i]) continue;
    changed.push(i + 1);
    const allowed = ALLOWED_FILES.has(f) && la[i] === ALLOWED_FROM && lb[i] === ALLOWED_TO;
    if (!allowed) violations.push({ kind: 'line_changed', file: f, line: i + 1, orig: la[i] ?? null, patched: lb[i] ?? null });
  }
  const counts = {};
  for (const [name, re] of Object.entries(TOKENS)) {
    counts[name] = [(a.match(re) ?? []).length, (b.match(re) ?? []).length];
    if (counts[name][0] !== counts[name][1]) violations.push({ kind: 'token_count_changed', file: f, token: name, counts: counts[name] });
  }
  files[f] = { changedLines: changed, counts };
}

const totalIt = Object.values(files).reduce((n, x) => n + x.counts.it[1], 0);
const report = { ok: violations.length === 0, totalItPatched: totalIt, files, violations };
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ok: report.ok, totalIt, violations: violations.length }));
process.exit(report.ok ? 0 : 1);
