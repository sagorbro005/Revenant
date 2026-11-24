// Verifies that the runner's isolation and resource limits are ENFORCED by the Docker host it runs on, not only
// requested. Each probe runs in a fresh container built by the runner's own dockerRunArgs() (execute phase:
// offline, uid 1000, read-only root, no capabilities, 2 CPUs, 2 GiB, 512 processes) with the pinned image.
// Run it on every host that will execute verifications. Deployment is blocked if any probe fails.
// Usage: node scripts/probe-runner-limits.ts [--out report.json]
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { hostname, platform, release } from 'node:os';
import { resolve } from 'node:path';
import { LIMITS, containerName, dockerRunArgs, volumeName } from '../apps/api/src/runner/docker-args.ts';
import type { RunSpec } from '../apps/api/src/runner/docker-args.ts';
import { RUNNER_IMAGE } from '../apps/api/src/runner/runner.ts';

const PROBES_DIR = resolve(import.meta.dirname, 'runner-probes');
const outArg = process.argv.indexOf('--out');
const out = outArg === -1 ? null : resolve(process.argv[outArg + 1]!);

const docker = (args: string[], timeout = 60_000) => {
  const r = spawnSync('docker', args, { encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 });
  return { status: r.status, stdout: (r.stdout ?? '').trim(), stderr: (r.stderr ?? '').trim() };
};

function run(probe: string, timeout = 120_000) {
  const spec: RunSpec = { name: `probe-${probe}-${process.pid}`, phase: 'execute', image: RUNNER_IMAGE, mounts: [{ host: PROBES_DIR, container: '/harness' }], env: {}, script: 'probe.sh', scriptArgs: [probe] };
  const args = dockerRunArgs(spec);
  docker(['volume', 'create', volumeName(spec)]);
  const r = docker(args, timeout);
  const state = docker(['inspect', '--format', '{{.State.ExitCode}} {{.State.OOMKilled}}', containerName(spec)]);
  docker(['rm', '-f', containerName(spec)]);
  docker(['volume', 'rm', '-f', volumeName(spec)]);
  const facts: Record<string, string> = {};
  for (const line of r.stdout.split('\n')) {
    const m = /^([a-z0-9_]+)=(.*)$/.exec(line.replace(/\r$/, ''));
    if (m) facts[m[1]!] = m[2]!;
  }
  const [exit, oom] = state.stdout.split(' ');
  return { facts, stdout: r.stdout, exitCode: Number(exit), oomKilled: oom === 'true' };
}

type Result = { probe: string; requirement: string; ok: boolean; observed: string };
const results: Result[] = [];
const record = (probe: string, requirement: string, ok: boolean, observed: string) => {
  results.push({ probe, requirement, ok, observed });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${probe}: ${requirement} (${observed})`);
};

const info = docker(['info', '--format', '{{.ServerVersion}}|{{.OperatingSystem}}|{{.KernelVersion}}|{{.CgroupVersion}}|{{.CgroupDriver}}|{{json .SecurityOptions}}']);
if (info.status !== 0) {
  console.error('Docker engine not reachable. Probes not run.');
  process.exit(2);
}
const [engine, os, kernel, cgroupVersion, cgroupDriver, security] = info.stdout.split('|');
console.log(`host ${hostname()} (${platform()} ${release()}); Docker ${engine}, ${os}, kernel ${kernel}, cgroup v${cgroupVersion} (${cgroupDriver}); security ${security}`);
console.log(`requested limits: ${JSON.stringify(LIMITS)}\n`);

const id = run('identity');
record('identity', 'runs as uid 1000, gid 1000', id.facts['uid'] === '1000' && id.facts['gid'] === '1000', `uid=${id.facts['uid']} gid=${id.facts['gid']}`);
record('identity', 'no effective or bounding capabilities', id.facts['cap_eff'] === '0000000000000000' && id.facts['cap_bnd'] === '0000000000000000', `CapEff=${id.facts['cap_eff']} CapBnd=${id.facts['cap_bnd']}`);
record('identity', 'no_new_privs set', id.facts['no_new_privs'] === '1', `NoNewPrivs=${id.facts['no_new_privs']}`);
record('identity', 'only the loopback interface', (id.facts['net'] ?? '').trim() === 'lo', `interfaces: ${JSON.stringify(id.facts['net'])}`);
record('identity', 'seccomp filter active', id.facts['seccomp'] === '2', `Seccomp=${id.facts['seccomp']}`);

const cg = run('cgroup');
record('cgroup', 'cgroup v2 controllers visible', cg.facts['cgroup_v2'] === 'yes', `cgroup_v2=${cg.facts['cgroup_v2']}`);
record('cgroup', 'memory.max is 2 GiB', cg.facts['memory_max'] === String(2 * 1024 ** 3), `memory.max=${cg.facts['memory_max']}`);
record('cgroup', 'no swap beyond memory', cg.facts['memory_swap_max'] === '0', `memory.swap.max=${cg.facts['memory_swap_max']}`);
record('cgroup', 'pids.max is 512', cg.facts['pids_max'] === '512', `pids.max=${cg.facts['pids_max']}`);
record('cgroup', 'cpu.max is 2 CPUs', cg.facts['cpu_max'] === '200000 100000', `cpu.max=${cg.facts['cpu_max']}`);
record('cgroup', 'open files limited to 4096', cg.facts['nofile'] === '4096', `nofile=${cg.facts['nofile']}`);

const fsr = run('filesystem');
record('filesystem', 'root filesystem is read-only', fsr.facts['rootfs_write_exit'] !== '0' && fsr.facts['etc_write_exit'] !== '0', `/usr exit ${fsr.facts['rootfs_write_exit']}, /etc exit ${fsr.facts['etc_write_exit']}`);
record('filesystem', 'harness bind mount is read-only', fsr.facts['harness_write_exit'] !== '0', `/harness exit ${fsr.facts['harness_write_exit']}`);
record('filesystem', '/tmp and /home/node are writable (needed by the harness)', fsr.facts['tmp_write_exit'] === '0' && fsr.facts['home_write_exit'] === '0', `/tmp exit ${fsr.facts['tmp_write_exit']}, /home/node exit ${fsr.facts['home_write_exit']}`);
record('filesystem', '/tmp tmpfs is 256 MiB', fsr.facts['tmp_size_kib'] === String(256 * 1024), `/tmp size ${fsr.facts['tmp_size_kib']} KiB`);

const net = run('network');
record('network', 'no TCP egress', (net.facts['tcp_egress'] ?? '').startsWith('blocked') || net.facts['tcp_egress'] === 'timeout', `tcp_egress=${net.facts['tcp_egress']}`);
record('network', 'no DNS resolution', (net.facts['dns'] ?? '').startsWith('blocked'), `dns=${net.facts['dns']}`);

const mem = run('memory', 180_000);
const lastMib = Number(mem.facts['allocated_mib'] ?? '0');
// The kernel kills the allocating process, not necessarily the container: bash survives, so the container can exit 0.
// The runner therefore treats Docker's OOMKilled flag and the cgroup's oom_kill count as a setup failure.
record('memory', 'a process allocating past 2 GiB is OOM-killed by the kernel', mem.oomKilled && lastMib < 2048 && mem.facts['oom_kill'] !== undefined && Number(mem.facts['oom_kill']) > 0, `container exit ${mem.exitCode}, Docker OOMKilled=${mem.oomKilled}, cgroup oom_kill=${mem.facts['oom_kill']}, last reported allocation ${lastMib} MiB`);

const pids = run('pids', 120_000);
const spawned = /spawned=(\d+) refused=(\S+)/.exec(pids.stdout);
record('pids', 'process creation is refused below 512 processes', spawned !== null && Number(spawned[1]) < 512 && spawned[2] !== 'none' && spawned[2] !== 'timeout', spawned === null ? `no result: ${pids.stdout.slice(0, 120)}` : `spawned ${spawned[1]} before refusal (${spawned[2]})`);

const cpu = run('cpu', 60_000);
const ratio = Number(cpu.facts['cpu_ratio'] ?? 'NaN');
record('cpu', 'four busy threads get at most about 2 CPUs', Number.isFinite(ratio) && ratio <= 2.15, `cpu ${cpu.facts['cpu_s']} s over ${cpu.facts['wall_s']} s wall, ratio ${cpu.facts['cpu_ratio']}`);

const tmp = run('tmpfs', 60_000);
const tmpKib = Number(tmp.facts['tmp_written_kib'] ?? 'NaN');
record('tmpfs', 'writes to /tmp stop at 256 MiB', Number.isFinite(tmpKib) && tmpKib <= 256 * 1024, `wrote ${tmpKib} KiB of 400 MiB requested`);

const vol = run('volume', 120_000);
const volKib = Number(vol.facts['home_written_kib'] ?? 'NaN');
// Not a pass/fail limit: recorded so the deployment plan states the real bound (none at the volume level).
console.log(`INFO  volume: /home/node accepted ${volKib} KiB of a 300 MiB write; Docker local volumes have no size quota here. The bound is the controller's (free-space check, output-size bound, wall time).`);

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} limit probes passed on Docker ${engine} (${os}).`);
if (out !== null) {
  writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), host: hostname(), platform: `${platform()} ${release()}`, docker: { engine, os, kernel, cgroupVersion, cgroupDriver, security }, image: RUNNER_IMAGE, limits: LIMITS, results, volumeWrittenKiB: volKib }, null, 2) + '\n');
}
process.exit(failed === 0 ? 0 : 1);
