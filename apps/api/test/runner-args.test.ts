import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertSafe, dockerRunArgs } from '../src/runner/docker-args.ts';
import type { RunSpec } from '../src/runner/docker-args.ts';
import { RUNNER_IMAGE } from '../src/runner/runner.ts';

const base: RunSpec = {
  name: 'run-abc',
  phase: 'execute',
  image: RUNNER_IMAGE,
  mounts: [{ host: 'C:\\r\\harness', container: '/harness' }, { host: 'C:\\r\\fixture', container: '/fixture' }, { host: 'C:\\r\\inputs', container: '/inputs' }],
  env: { EXPECT_FIXTURE_DIGEST: 'a'.repeat(64) },
  script: 'demo.sh',
  scriptArgs: ['verify'],
};
const valueOf = (args: string[], flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]!] : []));

describe('runner isolation policy', () => {
  it('execution: offline, non-root, read-only root, no capabilities, limits, read-only binds only', () => {
    const args = dockerRunArgs(base);
    assert.deepEqual(valueOf(args, '--network'), ['none']);
    assert.deepEqual(valueOf(args, '--user'), ['1000:1000']);
    assert.ok(args.includes('--read-only'));
    assert.deepEqual(valueOf(args, '--cap-drop'), ['ALL']);
    assert.deepEqual(valueOf(args, '--memory'), ['2g']);
    assert.ok(valueOf(args, '--mount').filter((m) => m.startsWith('type=bind')).every((m) => m.endsWith(',readonly')));
    assert.ok(valueOf(args, '--env').includes('npm_config_offline=true'));
    assert.equal(RUNNER_IMAGE, 'node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496');
  });
  it('acquisition: network on, lifecycle scripts off', () => {
    const args = dockerRunArgs({ ...base, phase: 'acquire', scriptArgs: ['cache'] });
    assert.deepEqual(valueOf(args, '--network'), ['bridge']);
    assert.ok(valueOf(args, '--env').includes('npm_config_ignore_scripts=true'));
  });
  it('ownership labels are passed as metadata only, and malformed labels are refused', () => {
    const args = dockerRunArgs({ ...base, labels: { 'revenant.datadir': '0123456789abcdef', 'revenant.owner': 'a'.repeat(32) } });
    assert.deepEqual(valueOf(args, '--label'), ['revenant.datadir=0123456789abcdef', `revenant.owner=${'a'.repeat(32)}`]);
    for (const labels of [{ 'com.docker.x': 'y' }, { 'revenant.owner': 'A B' }, { 'revenant.owner': 'x=y' }]) {
      assert.throws(() => dockerRunArgs({ ...base, labels }), /invalid label/, JSON.stringify(labels));
    }
    assert.throws(() => assertSafe([...args.slice(0, 1), '--label', 'revenant.owner=x=y', ...args.slice(1)], 'execute'), /unexpected label/);
  });

  it('rejects unpinned images, forbidden env, bad arguments and unsafe argv', () => {
    assert.throws(() => dockerRunArgs({ ...base, image: 'node:24' }), /pinned/);
    assert.throws(() => dockerRunArgs({ ...base, env: { GITHUB_TOKEN: 'x' } }), /forbidden/);
    assert.throws(() => dockerRunArgs({ ...base, scriptArgs: ['verify; rm -rf /'] }), /script argument/);
    const good = dockerRunArgs(base);
    for (const bad of [
      [...good.slice(0, 1), '--privileged', ...good.slice(1)],
      [...good.slice(0, 1), '--mount', 'type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock,readonly', ...good.slice(1)],
      [...good.slice(0, 1), '--mount', 'type=bind,src=C:\\,dst=/host,readonly', ...good.slice(1)],
      good.map((a) => (a.startsWith('type=bind,src=C:\\r\\inputs') ? a.replace(',readonly', '') : a)),
      good.map((a) => (a === 'none' ? 'host' : a)),
    ]) {
      assert.throws(() => assertSafe(bad, 'execute'), /unsafe docker arguments/);
    }
  });
});
