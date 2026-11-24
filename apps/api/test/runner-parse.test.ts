// Parser-level tests for the runner's artifact reader. Each case writes harness-shaped files to disk (no containers,
// no mocked runner) and checks that anything missing, malformed, duplicate or contradictory fails closed.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { EXPECTED_COMMANDS, HARNESS_DIR, LOG_CAP_BYTES, parseRunArtifacts, sha256 } from '../src/runner/runner.ts';
import type { CompletionFacts } from '../src/runner/runner.ts';
import { tempDir } from './support/replay.ts';

const CMD: Record<string, string> = { patch: 'git apply --whitespace=nowarn /inputs/repair.patch', install: 'npm ci --offline --no-audit --no-fund', build: 'npm run build', test: 'npm test', oracle: 'node /harness/css-oracle.mjs' };
type Step = { name: string; exit?: string | null; seconds?: string | null; bytes?: string | null; digest?: string | null; log?: Buffer | null };
type Run = { status?: string | null; reason?: string | null; steps?: Step[]; order?: string | null; limits?: string | null };

function write(r: Run): string {
  const out = join(tempDir('revenant-parse-'), 'out');
  const dir = join(out, 'steps');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(out, 'environment.txt'), 'node=v24.22.3\nnet=lo \n');
  if (r.status !== null) writeFileSync(join(out, 'status'), `${r.status ?? 'passed'}\n`);
  if (r.reason !== null) writeFileSync(join(out, 'reason'), `${r.reason ?? 'all required checks passed'}\n`);
  if (r.limits !== null) writeFileSync(join(out, 'limits.txt'), r.limits ?? 'oom_kill=0\npids_max=0\n');
  const steps = r.steps ?? [];
  for (const s of steps) {
    const log = s.log === undefined ? Buffer.from(`+ ${CMD[s.name] ?? s.name}\nok\n`) : s.log;
    const put = (file: string, v: string | null | undefined, dflt: string) => {
      if (v !== null) writeFileSync(join(dir, file), v === undefined ? `${dflt}\n` : v);
    };
    put(`${s.name}.exit`, s.exit, '0');
    put(`${s.name}.seconds`, s.seconds, '0.42');
    put(`${s.name}.bytes`, s.bytes, String(log?.length ?? 0));
    put(`${s.name}.log.sha256`, s.digest, log === null ? '' : sha256(log));
    if (log !== null) writeFileSync(join(dir, `${s.name}.log`), log);
  }
  if (r.order !== null) writeFileSync(join(dir, 'ORDER'), r.order ?? steps.map((s) => `${s.name}\n`).join(''));
  return out;
}

const OK: CompletionFacts = { containerExit: 0, timedOut: false, copied: true, expectPatch: false };
const PATCHED: CompletionFacts = { ...OK, expectPatch: true };
const passSteps = (): Step[] => ['install', 'build', 'test', 'oracle'].map((name) => ({ name }));
const failBuild = (over: Partial<Step> = {}): Run => ({ status: 'check_failed', reason: 'build', steps: [{ name: 'install' }, { name: 'build', exit: '1\n', ...over }] });
const parse = (r: Run, facts = OK) => parseRunArtifacts(write(r), 'verify', facts);
const rejected = (r: Run, facts = OK, pattern?: RegExp) => {
  const p = parse(r, facts);
  assert.equal(p.status, 'setup_failure', JSON.stringify(p.reason));
  assert.equal(p.failedStep, null);
  if (pattern !== undefined) assert.match(p.reason, pattern);
  return p;
};

describe('parseRunArtifacts: well-formed artifacts', () => {
  it('reads a failed baseline: status, failed check, integer exit code, command and the exact retained bytes', () => {
    const log = Buffer.from('+ npm run build\n\nTypeError: util.isString is not a function\n    at buildTheme (/home/node/app/scripts/build-theme.js:9:13)\n');
    const p = parse(failBuild({ log }));
    assert.equal(p.status, 'check_failed');
    assert.equal(p.failedStep, 'build');
    assert.deepEqual(p.problems, []);
    assert.deepEqual(p.steps.map((s) => [s.name, s.exitCode, s.command]), [['install', 0, CMD['install']], ['build', 1, 'npm run build']]);
    const build = p.steps[1]!;
    assert.ok(build.log.equals(log));
    assert.equal(build.logSha256, sha256(log));
    assert.equal(build.originalLogBytes, log.length);
    assert.equal(build.logTruncated, false);
    assert.equal(build.seconds, 0.42);
  });

  it('reads a patched pass with exactly one exit code 0 per required check', () => {
    const p = parse({ steps: [{ name: 'patch' }, ...passSteps()] }, PATCHED);
    assert.equal(p.status, 'passed');
    assert.deepEqual(p.steps.map((s) => `${s.name}:${s.exitCode}`), ['patch:0', 'install:0', 'build:0', 'test:0', 'oracle:0']);
  });

  it('a capped log is marked truncated, keeps its original size, and the digest covers only the retained bytes', () => {
    const kept = Buffer.alloc(LOG_CAP_BYTES, 0x61);
    kept.write(`+ ${CMD['install']}\n`, 0, 'utf8');
    const p = parse({ steps: passSteps().map((s) => (s.name === 'install' ? { ...s, log: kept, bytes: '900000\n' } : s)) });
    assert.equal(p.status, 'passed');
    const install = p.steps[0]!;
    assert.equal(install.logTruncated, true);
    assert.equal(install.originalLogBytes, 900_000);
    assert.equal(install.log.length, LOG_CAP_BYTES);
    assert.equal(install.logSha256, sha256(kept));
  });

  it('passes through the harness setup failures it reports itself', () => {
    assert.equal(parse({ status: 'setup_failure', reason: 'npm cache digest does not match' }).status, 'setup_failure');
    const p = parse({ status: 'setup_failure', reason: 'patch does not apply to the fixture', steps: [{ name: 'patch', exit: '1\n' }] }, PATCHED);
    assert.equal(p.status, 'setup_failure');
    assert.equal(p.reason, 'patch does not apply to the fixture');
    assert.equal(parse({ status: 'test_integrity_violation', reason: 'the patch changed test files', steps: [{ name: 'patch' }] }, PATCHED).status, 'test_integrity_violation');
  });

  it('an offline install that missed the cache is a setup failure, not a project failure', () => {
    const log = Buffer.from('+ npm ci --offline\nnpm error code ENOTCACHED\n');
    rejected({ status: 'check_failed', reason: 'install', steps: [{ name: 'install', exit: '1\n', log }] }, OK, /not in the provisioned cache/);
  });

  it('acquisition modes accept only their own step and statuses', () => {
    const out = write({ status: 'completed', reason: 'cache filled', steps: [{ name: 'fill-cache' }] });
    assert.equal(parseRunArtifacts(out, 'cache', OK).status, 'completed');
    assert.equal(parseRunArtifacts(write({ status: 'completed', reason: 'cache filled', steps: [{ name: 'fill-cache', exit: '1\n' }] }), 'cache', OK).status, 'setup_failure');
    assert.equal(parseRunArtifacts(write({ status: 'passed', steps: passSteps() }), 'cache', OK).status, 'setup_failure');
  });

  it('LOG_CAP_BYTES matches LOG_CAP in the harness', () => {
    const m = /^LOG_CAP=(\d+)$/m.exec(readFileSync(join(HARNESS_DIR, 'demo.sh'), 'utf8'));
    assert.equal(Number(m?.[1]), LOG_CAP_BYTES);
  });
});

describe('parseRunArtifacts: fails closed', () => {
  it('an empty or missing .exit file never becomes exit code 0 (Number("") === 0)', () => {
    for (const exit of ['', '\n', null]) {
      const p = rejected({ steps: passSteps().map((s) => (s.name === 'build' ? { ...s, exit } : s)) }, OK, /exit code of "build" is missing or empty/);
      assert.ok(!p.steps.some((s) => s.name === 'build'), 'the step without an exit code is not returned as a result');
    }
    rejected(failBuild({ exit: '' }), OK, /exit code of "build" is missing or empty/);
  });

  it('rejects exit codes that are not plain integers 0..255', () => {
    for (const exit of ['1.0\n', 'abc\n', '-1\n', '256\n', ' 0\n', '0x0\n', '01\n', '1e0\n', '0\n0\n']) {
      rejected(failBuild({ exit }), OK, /exit code of "build" is (?:malformed|out of range)/);
    }
  });

  it('rejects missing or malformed duration, size and digest files, and a missing log', () => {
    rejected(failBuild({ seconds: null }), OK, /duration of "build" is missing/);
    rejected(failBuild({ seconds: 'NaN\n' }), OK, /duration of "build" is malformed/);
    rejected(failBuild({ bytes: '' }), OK, /log size of "build" is missing/);
    rejected(failBuild({ digest: 'f'.repeat(63) + '\n' }), OK, /log digest of "build" is malformed/);
    rejected(failBuild({ log: null }), OK, /log of "build" is missing/);
  });

  it('rejects log bytes that do not match their recorded digest or size', () => {
    rejected(failBuild({ digest: 'f'.repeat(64) + '\n' }), OK, /does not match its recorded digest/);
    rejected(failBuild({ bytes: '3\n' }), OK, /has \d+ bytes, expected 3/);
  });

  it('rejects duplicate, unknown and incompletely listed steps', () => {
    rejected({ steps: passSteps(), order: 'install\nbuild\nbuild\ntest\noracle\n' }, OK, /"build" is listed more than once/);
    rejected({ steps: passSteps(), order: 'install\nbuild\ntest\noracle\nlint\n' }, OK, /unexpected step "lint"/);
    rejected({ steps: passSteps(), order: 'install\nbuild\ntest\noracle' }, OK, /step list is empty or incomplete/);
    rejected({ steps: passSteps(), order: '' }, OK, /step list is empty or incomplete/);
    rejected({ steps: passSteps(), order: 'install\n\nbuild\ntest\noracle\n' }, OK, /unexpected step/);
  });

  it('rejects a missing, unknown or wrong-mode status and a missing reason', () => {
    rejected({ status: null, steps: passSteps() }, OK, /run status is missing/);
    rejected({ status: '', steps: passSteps() }, OK, /run status is missing/);
    rejected({ status: 'great', steps: passSteps() }, OK, /not one this mode can report/);
    rejected({ status: 'completed', steps: passSteps() }, OK, /not one this mode can report/);
    rejected({ reason: null, steps: passSteps() }, OK, /run reason is missing/);
    rejected({ reason: '   ', steps: passSteps() }, OK, /run reason is missing/);
  });

  it('rejects results that contradict their status', () => {
    rejected({ steps: passSteps().filter((s) => s.name !== 'oracle') }, OK, /exactly one exit code 0 for each required check/);
    rejected({ steps: passSteps().map((s) => (s.name === 'oracle' ? { ...s, exit: '1\n' } : s)) }, OK, /exactly one exit code 0/);
    rejected({ status: 'passed', order: null }, OK, /exactly one exit code 0/);
    rejected(failBuild({ exit: '0\n' }), OK, /failed check "build" recorded exit code 0/);
    rejected({ status: 'check_failed', reason: 'build', steps: [{ name: 'install' }] }, OK, /no recorded result for the failed check "build"/);
    rejected({ status: 'check_failed', reason: 'lint', steps: [{ name: 'install', exit: '1\n' }] }, OK, /"lint" is not a required check/);
    rejected({ status: 'check_failed', reason: 'build', steps: [{ name: 'install', exit: '1\n' }, { name: 'build', exit: '1\n' }] }, OK, /a step ran after "install" failed/);
    rejected({ steps: [{ name: 'build' }, { name: 'install' }, { name: 'test' }, { name: 'oracle' }] }, OK, /not in the harness order/);
    rejected({ steps: [{ name: 'install' }, { name: 'test' }, { name: 'oracle' }] }, OK, /required check is missing before a later one/);
    rejected({ status: 'test_integrity_violation', reason: 'the patch changed test files', order: null }, PATCHED, /must follow exactly one successful patch step/);
  });

  it('rejects a patched run without its patch step, and an unpatched run that applied one', () => {
    rejected({ steps: passSteps() }, PATCHED, /patched run has no patch step/);
    rejected({ steps: [{ name: 'patch' }, ...passSteps()] }, OK, /unpatched run applied a patch/);
  });

  it('an incomplete docker run or failed copy is a setup failure even when the artifacts say passed', () => {
    const good: Run = { steps: passSteps() };
    assert.equal(parse(good).status, 'passed', 'control: the artifacts themselves are well formed');
    rejected(good, { ...OK, timedOut: true }, /wall-time limit/);
    rejected(good, { ...OK, containerExit: 137 }, /killed \(exit 137\)/);
    rejected(good, { ...OK, containerExit: null }, /did not start or did not report/);
    rejected(good, { ...OK, containerExit: 1 }, /exited with code 1 before the harness/);
    rejected(good, { ...OK, copied: false }, /could not be copied/);
  });

  it('an empty output directory is a setup failure', () => {
    const out = write({ status: null, reason: null, order: null });
    rmSync(join(out, 'steps'), { recursive: true });
    const p = parseRunArtifacts(out, 'verify', OK);
    assert.equal(p.status, 'setup_failure');
    assert.deepEqual(p.steps, []);
  });
});

describe('parseRunArtifacts: command headers and the execution profile', () => {
  it('rejects a step log without its "+ command" header (the command is unknown)', () => {
    rejected(failBuild({ log: Buffer.from('TypeError: x\n') }), OK, /the log of "build" has no command header/);
    rejected({ steps: passSteps().map((s) => (s.name === 'oracle' ? { ...s, log: Buffer.from('\n+ node x\n') } : s)) }, OK, /the log of "oracle" has no command header/);
    rejected({ steps: passSteps().map((s) => (s.name === 'install' ? { ...s, log: Buffer.from('+ \n') } : s)) }, OK, /the log of "install" has no command header/);
  });

  it('EXPECTED_COMMANDS is exactly what demo.sh logs for each required check', () => {
    const sh = readFileSync(join(HARNESS_DIR, 'demo.sh'), 'utf8');
    for (const [check, cmd] of Object.entries(EXPECTED_COMMANDS)) {
      const line = new RegExp(`^\\s*step ${check} \\d+ (.+?) \\|\\| finish`, 'm').exec(sh);
      assert.ok(line !== null, check);
      assert.equal(line[1]!.replace(/"\$OUT/g, '/home/node/out').replace(/"/g, ''), cmd, check);
    }
  });
});

describe('parseRunArtifacts: resource limits reached are setup failures, never results', () => {
  const good = (): Run => ({ steps: [{ name: 'install' }, { name: 'build' }, { name: 'test' }, { name: 'oracle' }] });
  it('control: zero limit events and Docker OOMKilled=false give the recorded result', () => {
    assert.equal(parseRunArtifacts(write(good()), 'verify', { ...OK, oomKilled: false }).status, 'passed');
  });
  it('a process killed at the memory limit fails the run, even when the container exited 0', () => {
    rejected({ ...good(), limits: 'oom_kill=1\npids_max=0\n' }, OK, /killed 1 process\(es\) at the memory limit/);
    rejected(good(), { ...OK, oomKilled: true }, /Docker OOMKilled/);
    rejected(good(), { ...OK, oomKilled: null }, /did not report whether the container hit its memory limit/);
  });
  it('a fork refused at the process limit fails the run', () => {
    rejected({ ...good(), limits: 'oom_kill=0\npids_max=3\n' }, OK, /refused 3 time\(s\) at the process limit/);
  });
  it('missing or malformed limit counters fail closed', () => {
    for (const limits of [null, '', 'oom_kill=\npids_max=0\n', 'oom_kill=0\n', 'oom_kill=x\npids_max=0\n']) {
      rejected({ ...good(), limits }, OK, /did not record its memory and process limit counters/);
    }
  });
});
