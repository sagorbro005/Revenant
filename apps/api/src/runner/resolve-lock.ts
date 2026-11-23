// One-time maintenance command: resolve the SYNTHETIC fixture's lockfile in an acquisition container
// (network on, scripts off) and write it into fixtures/revival-sass-demo/package-lock.json.
// Usage: node apps/api/src/runner/resolve-lock.ts
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURE_DIR, HARNESS_DIR, REPO_ROOT, dockerStatus, runContainer, sha256 } from './runner.ts';

const status = dockerStatus();
if (!status.available) {
  console.error(status.detail);
  process.exit(2);
}
if (existsSync(join(FIXTURE_DIR, 'package-lock.json'))) {
  console.error('The fixture already has a lockfile. Delete it deliberately before resolving again.');
  process.exit(2);
}
const work = join(REPO_ROOT, 'data', 'runner', 'maintenance');
mkdirSync(work, { recursive: true });
const run = await runContainer(work, 'lock', 'acquire', [{ host: HARNESS_DIR, container: '/harness' }, { host: FIXTURE_DIR, container: '/fixture' }], {});
console.log(JSON.stringify({ runId: run.runId, status: run.status, reason: run.reason, steps: run.steps.map((s) => [s.name, s.exitCode, s.seconds]) }));
if (run.status !== 'completed') process.exit(1);
copyFileSync(join(run.outDir, 'package-lock.json'), join(FIXTURE_DIR, 'package-lock.json'));
const resolution = readFileSync(join(run.outDir, 'resolution.txt'), 'utf8');
writeFileSync(join(FIXTURE_DIR, '..', 'revival-sass-demo.lock-resolution.txt'), `${resolution.trim()}\nlockfile_sha256=${sha256(readFileSync(join(FIXTURE_DIR, 'package-lock.json')))}\nrun_id=${run.runId}\n`);
console.log(resolution);
