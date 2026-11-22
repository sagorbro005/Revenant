// Builds `docker run` argument arrays for the feasibility experiment. Pure function, no I/O.
// Isolation rules live here and are asserted by test/docker-args.test.ts and by assertSafe() at run time.

export type Phase = 'acquire' | 'execute';

export interface RunSpec {
  readonly name: string; // container and volume name suffix, [a-z0-9-]
  readonly phase: Phase;
  /** Image pinned by digest: repo@sha256:<64 hex>. */
  readonly image: string;
  /** Absolute host path of the REVENANT harness directory (mounted read-only). */
  readonly harnessDir: string;
  /** Absolute host path of the input set (mounted read-only), or null. */
  readonly inputsDir: string | null;
  /** Extra environment, explicit values only. */
  readonly env: Readonly<Record<string, string>>;
  /** Script under /harness to run with bash. */
  readonly script: string;
  readonly scriptArgs: readonly string[];
}

export const LIMITS = Object.freeze({ cpus: '2', memory: '3g', pids: '512', nofile: '4096:4096', tmpfs: '/tmp:rw,exec,nosuid,size=512m' });

const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const PINNED_IMAGE = /^[a-z0-9./_-]+(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SCRIPT = /^[a-z0-9-]+\.sh$/;
/** Names that must never reach an imported-code container, even with an empty value. */
const FORBIDDEN_ENV = /(TOKEN|SECRET|PASSWORD|CREDENTIAL|^AWS_|^GH_|^GITHUB_|^NPM_AUTH|_AUTH$|^SSH_)/i;

export function volumeName(spec: RunSpec): string {
  return `rev15-${spec.name}`;
}

export function containerName(spec: RunSpec): string {
  return `rev15-${spec.name}`;
}

export function dockerRunArgs(spec: RunSpec): string[] {
  if (!NAME.test(spec.name)) throw new Error('invalid run name');
  if (!PINNED_IMAGE.test(spec.image)) throw new Error('image must be pinned by sha256 digest');
  if (!SCRIPT.test(spec.script)) throw new Error('invalid harness script');
  for (const [k, v] of Object.entries(spec.env)) {
    if (!ENV_NAME.test(k)) throw new Error(`invalid env name ${k}`);
    if (FORBIDDEN_ENV.test(k)) throw new Error(`forbidden env name ${k}`);
    if (typeof v !== 'string' || v.includes('\n')) throw new Error(`invalid env value for ${k}`);
  }
  const args = [
    'run',
    '--name', containerName(spec),
    '--user', '1000:1000',
    '--read-only',
    '--tmpfs', LIMITS.tmpfs,
    '--mount', `type=volume,src=${volumeName(spec)},dst=/home/node`,
    '--mount', `type=bind,src=${spec.harnessDir},dst=/harness,readonly`,
  ];
  if (spec.inputsDir !== null) args.push('--mount', `type=bind,src=${spec.inputsDir},dst=/inputs,readonly`);
  args.push(
    '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges',
    '--cpus', LIMITS.cpus,
    '--memory', LIMITS.memory,
    '--memory-swap', LIMITS.memory,
    '--pids-limit', LIMITS.pids,
    '--ulimit', `nofile=${LIMITS.nofile}`,
    '--network', spec.phase === 'execute' ? 'none' : 'bridge',
    '--workdir', '/home/node',
  );
  const env: Record<string, string> = {
    HOME: '/home/node',
    CI: 'true',
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    npm_config_registry: 'https://registry.npmjs.org/',
    ...spec.env,
  };
  if (spec.phase === 'acquire') env['npm_config_ignore_scripts'] = 'true';
  if (spec.phase === 'execute') env['npm_config_offline'] = 'true';
  for (const k of Object.keys(env).sort()) args.push('--env', `${k}=${env[k]}`);
  args.push(spec.image, 'bash', `/harness/${spec.script}`, ...spec.scriptArgs);
  assertSafe(args, spec.phase);
  return args;
}

/** Independent check on a finished argv. Throws if any isolation rule is violated. */
export function assertSafe(args: readonly string[], phase: Phase): void {
  const joined = args.join('\u0000');
  const fail = (why: string): never => {
    throw new Error(`unsafe docker arguments: ${why}`);
  };
  if (args[0] !== 'run') fail('not a run command');
  if (/docker\.sock|\/var\/run\/docker/i.test(joined)) fail('docker socket');
  for (const banned of ['--privileged', '--env-file', '--cap-add', '--pid', '--ipc', '--uts', '--userns', '--device', '-v', '--volume', '--volumes-from', '--security-opt=seccomp=unconfined', '-p', '--publish', '-P', '--publish-all']) {
    if (args.includes(banned)) fail(`flag ${banned}`);
  }
  if (args.some((a) => /^--(cap-add|privileged|device|pid|ipc|userns|volume|env-file)=/.test(a))) fail('banned flag with =');
  const at = (flag: string): string[] => args.flatMap((a, i) => (a === flag && i + 1 < args.length ? [args[i + 1]!] : []));
  if (at('--user')[0] !== '1000:1000') fail('must run as 1000:1000');
  if (!args.includes('--read-only')) fail('root filesystem must be read-only');
  if (!at('--cap-drop').includes('ALL')) fail('must drop all capabilities');
  if (!at('--security-opt').includes('no-new-privileges')) fail('no-new-privileges required');
  for (const flag of ['--cpus', '--memory', '--memory-swap', '--pids-limit']) if (at(flag).length !== 1) fail(`missing ${flag}`);
  const net = at('--network');
  if (net.length !== 1) fail('network mode must be set exactly once');
  if (phase === 'execute' && net[0] !== 'none') fail('execution must be offline');
  for (const m of at('--mount')) {
    if (m.startsWith('type=bind,') && !m.endsWith(',readonly')) fail('bind mounts must be read-only');
    if (!m.startsWith('type=bind,') && !m.startsWith('type=volume,')) fail('unknown mount type');
    if (m.startsWith('type=volume,') && !/^type=volume,src=rev15-[a-z0-9-]+,dst=\/home\/node$/.test(m)) fail('unexpected volume');
  }
  for (const e of at('--env')) {
    const name = e.split('=')[0] ?? '';
    if (!e.includes('=')) fail('env without explicit value passes host environment');
    if (FORBIDDEN_ENV.test(name)) fail(`forbidden env ${name}`);
  }
  const imageIndex = args.findIndex((a) => PINNED_IMAGE.test(a));
  if (imageIndex === -1) fail('image not pinned by digest');
}
