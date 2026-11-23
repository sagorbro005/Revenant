// SCRIPTED FAKE runner for the controlled repair demo (test-only; no containers). Real runs: scripts/verify-demo.ts.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ContainerRun } from '../../src/runner/runner.ts';
import { EXPECTED_COMMANDS, sha256, treeDigest } from '../../src/runner/runner.ts';

export const BEFORE_LOG = [
  '+ npm run build', '', '> revival-sass-demo@1.0.0 build', '> node scripts/build-theme.js', '',
  'TypeError: util.isString is not a function', '    at buildTheme (/home/node/app/scripts/build-theme.js:9:13)', '',
].join('\n');

export type Behaviour = {
  before: 'fail_build' | 'pass' | 'setup'; after: 'pass' | 'fail_test' | 'setup'; cache?: 'ok' | 'fail'; capInstall?: boolean;
  /** Image ID the patched container reports; null = docker inspect failed. */
  afterImage?: string | null;
  /** The patched run's fixture.digest file. */
  afterFixtureDigest?: 'missing' | 'malformed';
  /** The patched run's cache-input.digest file. */
  afterCacheDigest?: 'missing' | 'malformed';
  /** A step of the patched run whose log has no "+ command" header. */
  afterNoCommand?: string;
  /** A step of the patched run whose reported command is the expected one while its log header says "true". */
  afterCommandMismatch?: string;
  /** The profile image (pinned image ID); null = it could not be resolved. */
  expectedImage?: string | null;
};
export const IMAGE = 'sha256:' + '7'.repeat(64);
export const COMMANDS: Record<string, string> = { ...EXPECTED_COMMANDS, 'fill-cache': 'npm ci --ignore-scripts' };

export function fakeRunner(b: Behaviour, calls: string[], hold: { promise: Promise<void> | null }) {
  let n = 0;
  return async (work: string, mode: string, phase: 'acquire' | 'execute', mounts: ReadonlyArray<{ host: string; container: string }>, env: Record<string, string>): Promise<ContainerRun> => {
    if (hold.promise !== null) await hold.promise;
    n += 1;
    const runId = `run_${String(n).padStart(24, '0')}`;
    const out = join(work, runId, 'out');
    mkdirSync(join(out, 'steps'), { recursive: true });
    const after = mounts.some((m) => m.container === '/inputs') && env['EXPECT_PATCH_DIGEST'] !== undefined;
    calls.push(`${mode}:${phase}:${after ? 'after' : mode === 'verify' ? 'before' : 'cache'}`);
    const base = {
      runId, phase, mode, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), containerExit: 0, timedOut: false,
      imageId: after && b.afterImage !== undefined ? b.afterImage : IMAGE, environment: 'node=v24.22.3\nnet=lo \nuid=1000', outDir: out, argv: [],
    };
    const step = (name: string, exitCode: number, text = after && b.afterNoCommand === name ? `${name} output without a header\n` : `+ ${COMMANDS[name] ?? name}\n`) => {
      const mismatch = after && b.afterCommandMismatch === name;
      const log = Buffer.from(mismatch ? '+ true\n' : text, 'utf8');
      const capped = name === 'install' && b.capInstall === true;
      const command = text.startsWith('+ ') ? text.split('\n')[0]!.slice(2) : null;
      return { name, exitCode, seconds: 0.1, command, log, logSha256: sha256(log), originalLogBytes: capped ? log.length + 5000 : log.length, logTruncated: capped };
    };
    if (mode === 'cache') {
      if (b.cache === 'fail') return { ...base, status: 'infra_network', reason: 'npm ci (cache fill) failed', failedStep: null, steps: [step('fill-cache', 1)] };
      mkdirSync(join(out, 'npm-cache', '_cacache'), { recursive: true });
      writeFileSync(join(out, 'npm-cache', '_cacache', 'index'), 'fake cache');
      writeFileSync(join(out, 'cache.digest'), treeDigest(join(out, 'npm-cache')));
      return { ...base, status: 'completed', reason: 'cache filled', failedStep: null, steps: [step('fill-cache', 0)] };
    }
    const which = after ? b.after : b.before;
    if (which === 'setup') return { ...base, status: 'setup_failure', reason: 'npm cache digest does not match', failedStep: null, steps: [] };
    writeFileSync(join(out, 'input-tree.digest'), 'e'.repeat(64));
    const digestFile = (file: string, value: string, mode: 'missing' | 'malformed' | undefined) => {
      if (mode !== 'missing') writeFileSync(join(out, file), mode === 'malformed' ? value.slice(0, 20) + 'XYZ\n' : value + '\n');
    };
    digestFile('fixture.digest', env['EXPECT_FIXTURE_DIGEST']!, after ? b.afterFixtureDigest : undefined);
    digestFile('cache-input.digest', env['EXPECT_CACHE_DIGEST']!, after ? b.afterCacheDigest : undefined);
    writeFileSync(join(out, 'patch.sha256'), after ? env['EXPECT_PATCH_DIGEST']! : 'none');
    if (after) writeFileSync(join(out, 'tests-integrity.txt'), 'unchanged');
    if (which === 'fail_build') return { ...base, status: 'check_failed', reason: 'build', failedStep: 'build', steps: [step('install', 0), step('build', 1, BEFORE_LOG)] };
    if (which === 'fail_test') return { ...base, status: 'check_failed', reason: 'test', failedStep: 'test', steps: [step('install', 0), step('build', 0), step('test', 1)] };
    mkdirSync(join(out, 'css'), { recursive: true });
    writeFileSync(join(out, 'css', 'ember.css'), '.swatch {\n  background-color: #c2410c;\n}\n');
    writeFileSync(join(out, 'css', 'moss.css'), '.swatch {\n  background-color: #4d7c0f;\n}\n');
    writeFileSync(join(out, 'oracle.json'), JSON.stringify({ ok: true, distinct: true, themes: {} }));
    return { ...base, status: 'passed', reason: 'all required checks passed', failedStep: null, steps: [step('install', 0), step('build', 0), step('test', 0), step('oracle', 0)] };
  };
}
