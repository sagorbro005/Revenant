// Mutation check for the milestone 2 gate rules (last_known_good, adapter_mismatch, first-parent chain).
// Applies one mutation at a time to packages/domain/src, runs the milestone 2 domain tests, and restores the file.
// Usage: node scripts/mutation-history-gate.mjs   (exit 1 if any mutation survives)
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
const cwd = path.resolve(import.meta.dirname, '../packages/domain');
const muts = [
  ['src/history.ts', "if (run.jobs.some((j) => j.status !== 'completed' || j.conclusion !== 'success')) return 'job_not_success';", '', 'job success rule removed'],
  ['src/history.ts', "if (run.event !== 'push' || run.headBranch !== defaultBranch) return 'not_push_on_default_branch';", '', 'push/default-branch rule removed'],
  ['src/history.ts', "if (run.jobs.length === 0) return 'no_jobs';", '', 'no-jobs rule removed'],
  ['src/history.ts', "if (run.jobsState !== 'fetched' || run.jobsTotal === null || run.jobsTotal !== run.jobs.length) return 'jobs_incomplete';", '', 'job count rule removed'],
  ['src/history.ts', "o.conclusion !== 'success'", "o.conclusion === 'failure' && false", 'contradiction disabled'],
  ['src/history.ts', "if (!bySha.has(first)) return { chain, stop: 'window_boundary' };", "if (!bySha.has(first)) return { chain, stop: 'root' };", 'window boundary as root'],
  ['src/evidence-gate.ts', "const nearer = scan.runs.filter((r) => r.reason === null && r.position! < position);", 'const nearer: ScannedRun[] = [];', 'nearest rule removed'],
  ['src/evidence-gate.ts', "let reason: ScannedRun['reason'] = position === null ? 'off_chain' : runRejection(run, history!.defaultBranch);", "let reason: ScannedRun['reason'] = runRejection(run, history!.defaultBranch);", 'chain check removed'],
  ['src/evidence-gate.ts', "  if (scan.unreadable.length > 0) {\n    return rejected('last_known_good', [", "  if (false) {\n    return rejected('last_known_good', [", 'integrity block removed'],
  ['src/evidence-gate.ts', "  if (qualifying.length > 0) {", '  if (false) {', 'empty request hides evidence'],
  ['src/evidence-gate.ts', "  if (manifest.declared.includes(a)) return", '  if (false) return', 'adapter: both declared allowed'],
  ['src/evidence-gate.ts', "        if (module === a) {", '        if (false) {', 'adapter: both imported allowed'],
  ['src/evidence-gate.ts', "        if (other !== null && other !== a && adapterFamilyOf(other) === family) {", '        if (false) {', 'adapter: ambiguous docs allowed'],
  ['src/evidence-gate.ts', "  if (ADAPTER_NEGATION.test(line)) return null;", '', 'adapter: negation ignored'],
  ['src/evidence-gate.ts', "      if (TEST_PATH.test(record.path)) return fail(", '      if (false) return fail(', 'adapter: test files allowed'],
];
let killed = 0;
for (const [file, from, to, name] of muts) {
  const target = path.join(cwd, file);
  const orig = fs.readFileSync(target, 'utf8');
  if (!orig.includes(from)) { console.log('NOT FOUND:', name); continue; }
  fs.writeFileSync(target, orig.replace(from, to));
  let out = '';
  try { out = execSync('node --disable-warning=ExperimentalWarning --test --test-reporter=tap test/history.test.ts test/last-known-good.test.ts test/adapter-mismatch.test.ts test/history-properties.test.ts', { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { out = e.stdout ?? ''; }
  finally { fs.writeFileSync(target, orig); }
  const fail = /# fail (\d+)/.exec(out)?.[1] ?? '?';
  const k = fail !== '0';
  if (k) killed++;
  console.log(`${k ? 'KILLED  ' : 'SURVIVED'} ${name} (fail ${fail})`);
}
console.log(`${killed}/${muts.length} killed`);
if (killed !== muts.length) process.exitCode = 1;
