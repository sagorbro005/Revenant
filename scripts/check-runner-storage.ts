// Real Docker checks for two storage safeguards (manual; needs Docker and the pinned image; no network in containers).
// 1. Bounded extraction: a container writes 96 MiB into /home/node/out. With a 64 MiB budget the copy is stopped and
//    nothing is kept; with a 128 MiB budget it is extracted. A symbolic link in the output is refused.
// 2. Labelled sweep: only containers and volumes labelled for the given data directory and ANOTHER owner are removed;
//    the current owner's, another directory's and unlabelled ones are left alone.
// Usage: node scripts/check-runner-storage.ts
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { copyOutBounded, dockerCpSource } from '../apps/api/src/runner/extract.ts';
import { LABEL_DATADIR, LABEL_OWNER, RUNNER_IMAGE, sweepRunnerLeftovers } from '../apps/api/src/runner/runner.ts';
import { treeBytes } from '../apps/api/src/safeguards.ts';
import { tempDir } from '../apps/api/test/support/replay.ts';

const MiB = 1024 * 1024;
const d = (...a: string[]) => spawnSync('docker', a, { encoding: 'utf8', timeout: 180_000 });
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail: string) => {
  results.push([name, ok, detail]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} (${detail})`);
};
if (d('info').status !== 0) {
  console.error('Docker engine not reachable.');
  process.exit(2);
}

// 1. Bounded extraction
const name = `rev-run-${'e'.repeat(24)}`;
d('rm', '-f', name);
d('volume', 'rm', '-f', name);
d('volume', 'create', name);
const made = d('run', '--name', name, '--network', 'none', '--user', '1000:1000', '--mount', `type=volume,src=${name},dst=/home/node`, RUNNER_IMAGE,
  'bash', '-c', 'mkdir -p /home/node/out/steps && head -c 100663296 /dev/zero > /home/node/out/big.bin && echo passed > /home/node/out/status');
check('setup: container wrote 96 MiB into /home/node/out', made.status === 0, `exit ${made.status}`);

const small = tempDir('revenant-check-small-');
let peak = 0;
const watch = setInterval(() => { peak = Math.max(peak, treeBytes(small)); }, 5);
const refused = await copyOutBounded(dockerCpSource(name), small, 64 * MiB);
clearInterval(watch);
peak = Math.max(peak, treeBytes(small));
check('64 MiB budget: the copy is stopped and refused', !refused.ok, refused.ok ? 'was accepted' : refused.problem);
check('64 MiB budget: nothing is kept', readdirSync(small).length === 0, `left: ${JSON.stringify(readdirSync(small))}`);
check('64 MiB budget: never more than the budget on disk while copying', peak <= 64 * MiB, `peak ${peak} bytes`);

const big = tempDir('revenant-check-big-');
const accepted = await copyOutBounded(dockerCpSource(name), big, 128 * MiB);
check('128 MiB budget: extracted', accepted.ok && statSync(join(big, 'out', 'big.bin')).size === 96 * MiB, accepted.ok ? `${accepted.files} files, ${accepted.bytes} bytes` : accepted.problem);
d('rm', '-f', name);
d('volume', 'rm', '-f', name);

const linkName = `rev-run-${'f'.repeat(24)}`;
d('rm', '-f', linkName);
d('volume', 'rm', '-f', linkName);
d('volume', 'create', linkName);
d('run', '--name', linkName, '--network', 'none', '--user', '1000:1000', '--mount', `type=volume,src=${linkName},dst=/home/node`, RUNNER_IMAGE, 'bash', '-c', 'mkdir -p /home/node/out && ln -s /etc/passwd /home/node/out/link');
const linkDir = tempDir('revenant-check-link-');
const link = await copyOutBounded(dockerCpSource(linkName), linkDir, 8 * MiB);
check('a symbolic link in the output is refused, and nothing is kept', !link.ok && /symbolic link/.test(link.problem) && readdirSync(linkDir).length === 0, link.ok ? 'accepted' : link.problem);
d('rm', '-f', linkName);
d('volume', 'rm', '-f', linkName);

// 2. Labelled sweep
const DIR = '0123456789abcdef';
const OTHER_DIR = 'fedcba9876543210';
const me = 'a'.repeat(32);
const gone = 'b'.repeat(32);
const mk = (n: string, labels: Record<string, string>, running: boolean) => {
  const l = Object.entries(labels).flatMap(([k, v]) => ['--label', `${k}=${v}`]);
  d('volume', 'create', ...l, n);
  d('run', ...(running ? ['-d'] : []), '--name', n, ...l, '--network', 'none', '--mount', `type=volume,src=${n},dst=/data`, RUNNER_IMAGE, running ? 'sleep' : 'true', ...(running ? ['120'] : []));
};
const C = (c: string) => `rev-run-${c.repeat(24)}`;
mk(C('1'), { [LABEL_DATADIR]: DIR, [LABEL_OWNER]: gone }, false); // abandoned owner, stopped
mk(C('2'), { [LABEL_DATADIR]: DIR, [LABEL_OWNER]: gone }, true); // abandoned owner, still running
mk(C('3'), { [LABEL_DATADIR]: DIR, [LABEL_OWNER]: me }, false); // current owner, stopped (still collecting results)
mk(C('4'), { [LABEL_DATADIR]: OTHER_DIR, [LABEL_OWNER]: gone }, false); // another data directory's controller
mk(C('5'), {}, false); // unlabelled
const swept = sweepRunnerLeftovers({ dataDirId: DIR, owner: me });
const left = d('ps', '-a', '--format', '{{.Names}}', '--filter', 'name=rev-run-').stdout.trim().split('\n').filter(Boolean).sort();
const vols = d('volume', 'ls', '-q', '--filter', 'name=rev-run-').stdout.trim().split('\n').filter(Boolean).sort();
check('sweep removes only the abandoned owner\'s containers of this directory (stopped and running)', swept.containers === 2 && JSON.stringify(left) === JSON.stringify([C('3'), C('4'), C('5')]), `removed ${swept.containers}; left ${left.join(', ')}`);
check('sweep removes only the abandoned owner\'s volumes of this directory', swept.volumes === 2 && JSON.stringify(vols) === JSON.stringify([C('3'), C('4'), C('5')]), `removed ${swept.volumes}; left ${vols.join(', ')}`);
for (const c of ['1', '2', '3', '4', '5']) {
  d('rm', '-f', C(c));
  d('volume', 'rm', '-f', C(c));
}
const after = d('ps', '-a', '-q', '--filter', 'name=rev-run-').stdout.trim() + d('volume', 'ls', '-q', '--filter', 'name=rev-run-').stdout.trim();
console.log(`cleanup: ${after === '' ? 'no rev-run-* containers or volumes left' : `left: ${after}`}`);

const failed = results.filter((r) => !r[1]).length;
console.log(`\n${results.length - failed}/${results.length} storage checks passed.`);
process.exit(failed === 0 ? 0 : 1);
