// Isolation policy for REVENANT's verification runner. Pure function, no I/O.
// Derived from experiments/node-sass-middleware/docker-args.ts (milestone 1.5), which stays frozen as evidence.
// Differences: the volume prefix is `rev-`, and the source directory can be mounted read-only.

export type Phase = 'acquire' | 'execute';

export interface RunSpec {
  /** Container and volume name suffix, [a-z0-9-]. */
  readonly name: string;
  readonly phase: Phase;
  /** Image pinned by digest: repo@sha256:<64 hex>. */
  readonly image: string;
  /** Read-only bind mounts: host path -> container path. */
  readonly mounts: ReadonlyArray<{ readonly host: string; readonly container: '/harness' | '/inputs' | '/fixture' }>;
  /** Extra environment, explicit values only. */
  readonly env: Readonly<Record<string, string>>;
  readonly script: string;
  readonly scriptArgs: readonly string[];
  /** Ownership labels (revenant.<name> = [a-z0-9-]). Metadata only; they change nothing inside the container. */
  readonly labels?: Readonly<Record<string, string>>;
}

const LABEL_KEY = /^revenant\.[a-z]{1,32}$/;
const LABEL_VALUE = /^[a-z0-9-]{1,64}$/;

export const LIMITS = Object.freeze({ cpus: '2', memory: '2g', pids: '512', nofile: '4096:4096', tmpfs: '/tmp:rw,exec,nosuid,size=256m' });

const NAME = /^[a-z0-9][a-z0-9-]{0,48}$/;
const PINNED_IMAGE = /^[a-z0-9./_-]+(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SCRIPT = /^[a-z0-9-]+\.sh$/;
const SCRIPT_ARG = /^[A-Za-z0-9._:-]{1,80}$/;
/** Names that must never reach an imported-code container, even with an empty value. */
const FORBIDDEN_ENV = /(TOKEN|SECRET|PASSWORD|CREDENTIAL|^AWS_|^GH_|^GITHUB_|^NPM_AUTH|_AUTH$|^SSH_)/i;

export const volumeName = (spec: RunSpec): string => `rev-${spec.name}`;
export const containerName = (spec: RunSpec): string => `rev-${spec.name}`;

export function dockerRunArgs(spec: RunSpec): string[] {
  if (!NAME.test(spec.name)) throw new Error('invalid run name');
  if (!PINNED_IMAGE.test(spec.image)) throw new Error('image must be pinned by sha256 digest');
  if (!SCRIPT.test(spec.script)) throw new Error('invalid harness script');
  for (const a of spec.scriptArgs) if (!SCRIPT_ARG.test(a)) throw new Error('invalid script argument');
  for (const [k, v] of Object.entries(spec.env)) {
    if (!ENV_NAME.test(k)) throw new Error(`invalid env name ${k}`);
    if (FORBIDDEN_ENV.test(k)) throw new Error(`forbidden env name ${k}`);
    if (typeof v !== 'string' || v.includes('\n')) throw new Error(`invalid env value for ${k}`);
  }
  for (const [k, v] of Object.entries(spec.labels ?? {})) {
    if (!LABEL_KEY.test(k) || typeof v !== 'string' || !LABEL_VALUE.test(v)) throw new Error(`invalid label ${k}`);
  }
  const args = [
    'run',
    '--name', containerName(spec),
    ...Object.keys(spec.labels ?? {}).sort().flatMap((k) => ['--label', `${k}=${spec.labels![k]}`]),
    '--user', '1000:1000',
    '--read-only',
    '--tmpfs', LIMITS.tmpfs,
    '--mount', `type=volume,src=${volumeName(spec)},dst=/home/node`,
  ];
  for (const m of spec.mounts) args.push('--mount', `type=bind,src=${m.host},dst=${m.container},readonly`);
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
  const fail = (why: string): never => {
    throw new Error(`unsafe docker arguments: ${why}`);
  };
  if (args[0] !== 'run') fail('not a run command');
  if (/docker\.sock|\/var\/run\/docker/i.test(args.join('\u0000'))) fail('docker socket');
  for (const banned of ['--privileged', '--env-file', '--cap-add', '--pid', '--ipc', '--uts', '--userns', '--device', '-v', '--volume', '--volumes-from', '-p', '--publish', '-P', '--publish-all']) {
    if (args.includes(banned)) fail(`flag ${banned}`);
  }
  if (args.some((a) => /^--(cap-add|privileged|device|pid|ipc|userns|volume|env-file|publish)=/.test(a))) fail('banned flag with =');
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
    if (m.startsWith('type=bind,')) {
      if (!m.endsWith(',readonly')) fail('bind mounts must be read-only');
      if (!/,dst=\/(harness|inputs|fixture),readonly$/.test(m)) fail('unexpected bind mount target');
    } else if (!/^type=volume,src=rev-[a-z0-9-]+,dst=\/home\/node$/.test(m)) fail('unexpected mount');
  }
  for (const l of at('--label')) {
    const [k, v, ...rest] = l.split('=');
    if (rest.length > 0 || k === undefined || v === undefined || !LABEL_KEY.test(k) || !LABEL_VALUE.test(v)) fail('unexpected label');
  }
  for (const e of at('--env')) {
    if (!e.includes('=')) fail('env without explicit value passes host environment');
    if (FORBIDDEN_ENV.test(e.split('=')[0] ?? '')) fail('forbidden env');
  }
  if (!args.some((a) => PINNED_IMAGE.test(a))) fail('image not pinned by digest');
}
