// Evaluates one execution run against the historical reference (C-CSS, FE-14 probes, C-ARTIFACT).
// Usage: node compare.mjs <referenceRunId> <runId> [...]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [ref, ...runs] = process.argv.slice(2);
const load = (id) => JSON.parse(readFileSync(join('runs', id, 'checks', 'results.json'), 'utf8'));
const reference = load(ref);
const all = {};
for (const id of runs) {
  const r = load(id);
  const checks = [];
  const add = (name, pass, detail) => checks.push({ name, pass, ...(detail === undefined ? {} : { detail }) });
  for (const [key, want] of Object.entries(reference.fixtures)) {
    const got = r.fixtures[key];
    add(`C-CSS ${key}`, got !== undefined && got.status === 200 && got.normalized.ok && got.normalized.value === want.normalized.value,
      got === undefined ? 'missing' : { rawEqual: got.rawSha256 === want.rawSha256 });
  }
  const e = r.probes.error;
  const re = reference.probes.error;
  add('P-ERROR', e.nextCalled && e.nextErr !== null && e.nextErr.line === re.nextErr.line && e.nextErr.file === re.nextErr.file,
    { line: e.nextErr?.line ?? null, column: e.nextErr?.column ?? null, message: e.nextErr?.message ?? null, referenceColumn: re.nextErr.column, referenceMessage: re.nextErr.message });
  add('P-INCLUDE', r.probes.include.status === 200 && r.probes.include.normalized.value === reference.probes.include.normalized.value);
  add('P-DEPS', r.probes.deps.firstHasRed && r.probes.deps.secondHasBlue, r.probes.deps);
  const m = r.probes.sourcemap;
  add('P-SOURCEMAP', m.mapExists && m.version === 3 && Array.isArray(m.sources) && m.sources.some((s) => /index\.scss$/.test(s)), { sources: m.sources, renderLogValues: m.renderLogValues });
  const names = Object.keys(reference.themes);
  for (const n of names) add(`C-ARTIFACT ${n}`, r.themes[n]?.status === 200 && r.themes[n].containsExpected === true && r.themes[n].normalized.value === reference.themes[n].normalized.value);
  add('C-ARTIFACT themes differ', new Set(names.map((n) => r.themes[n]?.rawSha256)).size === names.length);
  add('no uncaught exceptions', r.uncaught.length === 0, r.uncaught);
  all[id] = { passed: checks.every((c) => c.pass), failed: checks.filter((c) => !c.pass).map((c) => c.name), checks };
}
writeFileSync(join('runs', `comparison-${runs.join('-')}.json`), JSON.stringify({ reference: ref, runs: all }, null, 2) + '\n');
for (const [id, v] of Object.entries(all)) console.log(id, v.passed ? 'ALL PASS' : `FAIL: ${v.failed.join(', ')}`, `(${v.checks.length} checks)`);
