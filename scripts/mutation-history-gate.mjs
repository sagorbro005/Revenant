// Mutation check for the milestone 2 gate rules (last_known_good, adapter_mismatch, first-parent chain)
// and the Python and declared-runtime rules (spec dossier-and-python-gate).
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
  ['src/evidence-gate.ts', '        if (other !== undefined) {', '        if (false) {', 'adapter: ambiguous docs allowed'],
  ['src/evidence-gate.ts', "  if (ADAPTER_NEGATION.test(line)) return null;", '', 'adapter: negation ignored'],
  ['src/evidence-gate.ts', "      if (TEST_PATH.test(record.path)) return fail(", '      if (false) return fail(', 'adapter: test files allowed'],
  // Session 24 review fixes.
  ['src/evidence-gate.ts', "const other = adapterNamesIn(line).find((n) => n !== a && adapterFamilyOf(n) === family);", 'const other = readDocumentedAdapter(line) !== null && readDocumentedAdapter(line) !== a ? readDocumentedAdapter(line)! : undefined;', 'bug 1: only affirmative mentions count'],
  ['src/evidence-gate.ts', "|or|if|when|whenever|", '|or|', 'bug 2: conditional wording accepted'],
  ['src/evidence-gate.ts', "const module = packageRoot(specifier);", 'const module = specifier;', 'bug 3: subpath loads ignored'],
  ['src/evidence-gate.ts', "require(?:\\s*\\.\\s*resolve)?\\s*\\(", 'require\\(', 'bug 3: require.resolve ignored'],
  ['src/evidence-gate.ts', "reason: r.reason ?? blocked }))", "reason: r.reason ?? ('contradictory_run' as const) }))", 'bug 4: blocked run blamed'],
  ['src/evidence-gate.ts', "if (history === undefined || chain === null || !history.runsCollected) return searchForLastKnownGood(ctx, scan);", "if (history === undefined || chain === null || !history.runsCollected) return rejected('last_known_good', [gateError('incomplete_coverage', 'x', id)]);", 'minor: not collected rejects'],
  ['src/evidence-gate.ts', "r.run.jobsState === 'fetched' || r.run.jobsState === 'truncated'", "r.run.jobsState === 'fetched'", 'minor: truncated not counted'],
  ['src/analysis.ts', "        last = { result: ask(module, 'adapter_mismatch', [d.id, c.id]), c };", "        last = { result: ask(module, 'adapter_mismatch', [d.id, c.id]), c: adapterImports.find((x) => x.module === module)! };", 'bug 5: pointer from another candidate'],
  // Python gate and declared runtimes (spec dossier-and-python-gate).
  ['src/python.ts', 'const IMPORT = new RegExp(`^import[', 'const IMPORT = new RegExp(`^\\\\s*import[', 'python: indented import accepted'],
  ['src/python.ts', '`^from[', '`^\\\\s*from[', 'python: indented from-import accepted'],
  ['src/python.ts', 'if (line.startsWith(ch.repeat(3), i)) {', 'if (false) {', 'python: docstrings not tracked'],
  ['src/python.ts', 'if (i === line.length - 1) continued = true;', 'if (i === line.length - 1) continued = false;', 'python: backslash continuation ignored'],
  ['src/python.ts', "if (ch === '(' || ch === '[' || ch === '{') depth += 1;", '', 'python: bracket nesting ignored'],
  ['src/python.ts', 'const DOTTED = `${IDENT}', 'const DOTTED = `\\\\.*${IDENT}', 'python: relative import accepted'],
  ['src/evidence-gate.ts', 'if (imported === null || normalizePythonName(imported.top) !== normalizePythonName(scope.subjectModule)) {', 'if (imported === null) {', 'python: module identity not checked'],
  ['src/evidence-gate.ts', "if (py[7] === undefined && py[6]!.endsWith('0')) return null;", '', 'python: unquoted YAML float accepted'],
  ['src/evidence-gate.ts', "? setupActionVersionProblem(record.path, lines, s - 1, 'python-version', SETUP_PYTHON, 'actions/setup-python')", '? null', 'python: setup-python step not checked'],
  ['src/evidence-gate.ts', 'if (header === -1 || !', 'if (false && !', 'pyproject: [project] table not checked'],
  ['src/evidence-gate.ts', 'const v = /^==\\s*([23])', 'const v = /([23])\\.(\\d{1,2})/.exec(spec) ?? /^==\\s*([23])', 'pyproject: range accepted'],
  ['src/evidence-gate.ts', 'const NODE_SINGLE_MAJOR = /^', 'const NODE_SINGLE_MAJOR = /', 'engines: range accepted'],
  ['src/evidence-gate.ts', '  if (cited !== node) return', '  if (false) return', 'engines: cited line not matched to parsed value'],
  ['src/evidence-gate.ts', '  if (used.length !== 1) return', '  if (false) return', 'nvmrc: multi-line pin accepted'],
  ['src/evidence-gate.ts', '  if (runtimeName(docs.value) !== runtimeName(ci.value)) {', '  if (false) {', 'runtime: Node compared with Python'],
];
let killed = 0;
for (const [file, from, to, name] of muts) {
  const target = path.join(cwd, file);
  const orig = fs.readFileSync(target, 'utf8');
  if (!orig.includes(from)) { console.log('NOT FOUND:', name); continue; }
  fs.writeFileSync(target, orig.replace(from, to));
  let out = '';
  try { out = execSync('node --disable-warning=ExperimentalWarning --test --test-reporter=tap test/history.test.ts test/last-known-good.test.ts test/adapter-mismatch.test.ts test/history-properties.test.ts test/python-and-runtimes.test.ts', { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { out = e.stdout ?? ''; }
  finally { fs.writeFileSync(target, orig); }
  const fail = /# fail (\d+)/.exec(out)?.[1] ?? '?';
  const k = fail !== '0';
  if (k) killed++;
  console.log(`${k ? 'KILLED  ' : 'SURVIVED'} ${name} (fail ${fail})`);
}
console.log(`${killed}/${muts.length} killed`);
if (killed !== muts.length) process.exitCode = 1;
