import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertSafe, dockerRunArgs } from '../docker-args.ts';
import type { RunSpec } from '../docker-args.ts';

const IMAGE = 'node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496';
const base: RunSpec = {
  name: 'b1',
  phase: 'execute',
  image: IMAGE,
  harnessDir: 'C:\\x\\harness',
  inputsDir: 'C:\\x\\inputs\\before',
  env: { npm_config_nodedir: '/usr/local' },
  script: 'execute.sh',
  scriptArgs: ['before'],
};
const valueOf = (args: string[], flag: string): string[] => args.flatMap((a, i) => (a === flag ? [args[i + 1]!] : []));

describe('dockerRunArgs', () => {
  it('builds an offline, non-root, read-only, capability-free, limited execution container', () => {
    const args = dockerRunArgs(base);
    assert.deepEqual(valueOf(args, '--network'), ['none']);
    assert.deepEqual(valueOf(args, '--user'), ['1000:1000']);
    assert.ok(args.includes('--read-only'));
    assert.deepEqual(valueOf(args, '--cap-drop'), ['ALL']);
    assert.deepEqual(valueOf(args, '--security-opt'), ['no-new-privileges']);
    assert.deepEqual(valueOf(args, '--memory'), ['3g']);
    assert.deepEqual(valueOf(args, '--pids-limit'), ['512']);
    assert.ok(valueOf(args, '--mount').every((m) => m.startsWith('type=volume,') || m.endsWith(',readonly')));
    assert.ok(valueOf(args, '--env').includes('npm_config_offline=true'));
    assert.ok(!valueOf(args, '--env').some((e) => e.startsWith('npm_config_ignore_scripts')), 'execution runs lifecycle scripts');
    assert.equal(args.at(-3), 'bash');
  });

  it('acquisition has network but lifecycle scripts disabled', () => {
    const args = dockerRunArgs({ ...base, phase: 'acquire', script: 'acquire.sh' });
    assert.deepEqual(valueOf(args, '--network'), ['bridge']);
    assert.ok(valueOf(args, '--env').includes('npm_config_ignore_scripts=true'));
  });

  it('rejects unpinned images, bad names and forbidden environment names', () => {
    assert.throws(() => dockerRunArgs({ ...base, image: 'node:24-bookworm' }), /pinned/);
    assert.throws(() => dockerRunArgs({ ...base, name: '../x' }), /name/);
    for (const name of ['GITHUB_TOKEN', 'NPM_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'GH_TOKEN', 'MY_PASSWORD', 'SSH_AUTH_SOCK', 'NODE_AUTH']) {
      assert.throws(() => dockerRunArgs({ ...base, env: { [name]: '' } }), /forbidden/, name);
    }
  });
});

describe('assertSafe rejects hand-built unsafe argument lists', () => {
  const good = dockerRunArgs(base);
  const cases: Array<[string, string[]]> = [
    ['docker socket', [...good.slice(0, 1), '--mount', 'type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock,readonly', ...good.slice(1)]],
    ['writable bind', good.map((a) => (a.startsWith('type=bind,src=C:\\x\\harness') ? a.replace(',readonly', '') : a))],
    ['-v mount', [...good.slice(0, 1), '-v', 'C:\\:/host', ...good.slice(1)]],
    ['privileged', [...good.slice(0, 1), '--privileged', ...good.slice(1)]],
    ['cap-add', [...good.slice(0, 1), '--cap-add', 'SYS_ADMIN', ...good.slice(1)]],
    ['host env passthrough', [...good.slice(0, 1), '--env', 'GITHUB_TOKEN', ...good.slice(1)]],
    ['env file', [...good.slice(0, 1), '--env-file', '.env', ...good.slice(1)]],
    ['network on in execution', good.map((a) => (a === 'none' ? 'bridge' : a))],
    ['root user', good.map((a) => (a === '1000:1000' ? '0:0' : a))],
    ['writable root fs', good.filter((a) => a !== '--read-only')],
    ['no memory limit', good.filter((a, i) => a !== '--memory' && good[i - 1] !== '--memory')],
    ['published port', [...good.slice(0, 1), '-p', '8000:8000', ...good.slice(1)]],
  ];
  for (const [label, args] of cases) {
    it(label, () => {
      assert.throws(() => assertSafe(args, 'execute'), /unsafe docker arguments/);
    });
  }
  it('accepts the generated arguments', () => {
    assert.doesNotThrow(() => assertSafe(good, 'execute'));
  });
});
