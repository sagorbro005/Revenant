// REVENANT command line: import, capture, show, list, rate-limit.
// Live imports read GitHub with GET only. `--recorded` replays a fixture and never touches the network.

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseRepositoryUrl } from '@revenant/contracts';
import { DEFAULT_REQUEST_BUDGET, loadEnv, resolveLimits } from './config.ts';
import type { Env, Limits } from './config.ts';
import { openDatabase } from './db/open.ts';
import type { Db } from './db/open.ts';
import { getCollection, listCollections } from './db/store.ts';
import type { CollectionView } from './db/store.ts';
import { GitHubClient, RequestBudget } from './github/client.ts';
import { RecordedTransport, RecordingTransport } from './github/recorded.ts';
import { FetchTransport } from './github/transport.ts';
import type { Transport } from './github/transport.ts';
import { ImportService } from './ingest/service.ts';

export interface CliDeps {
  readonly env: Env;
  readonly fixturesDir: string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** Replaceable in tests. Must return a live transport. */
  readonly liveTransport?: () => Transport;
  readonly db?: Db;
  /** How long `import` waits for an import owned by another process. Default 120 s. */
  readonly waitForOtherMs?: number;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_FIXTURES_DIR = resolve(HERE, '../../../fixtures/github-recorded');
const FIXTURE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

const USAGE = `Usage:
  revenant import <github-url> [--db PATH] [--files N] [--commits N] [--file-bytes N]
  revenant import --recorded <fixture-name> [--db PATH]
  revenant capture <github-url> --name <fixture-name> [--db PATH]
  revenant show <collection-id> [--db PATH]
  revenant list [--db PATH]
  revenant rate-limit

Environment: GITHUB_TOKEN (optional, read-only), REVENANT_DB (default ./data/revenant.db).`;

function short(fingerprint: string | null): string {
  return fingerprint === null ? '-' : fingerprint.slice(0, 16);
}

export function formatCollection(view: CollectionView): string[] {
  const lines: string[] = [];
  lines.push(`Collection ${view.id}  [${view.status}]`);
  if (view.repository !== null) {
    lines.push(
      `  repository   ${view.repository.fullName ?? '?'} (${view.repository.providerId}), archived=${view.repository.archived}, license=${view.repository.licenseSpdx ?? 'none reported'} (as reported by GitHub)`,
    );
  }
  lines.push(`  pinned SHA   ${view.pinnedSha ?? '-'}`);
  lines.push(`  data origin  ${view.dataOrigin}${view.replaySource === null ? '' : `  (replay of ${view.replaySource})`}`);
  lines.push(`  captured     ${view.capturedAt ?? '-'}    collected ${view.collectedAt ?? '-'}`);
  lines.push(`  collector    ${view.collectorVersion}    requests used ${view.requestsUsed}`);
  lines.push(`  limits       ${Object.entries(view.limits).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  lines.push(`  completeness ${view.completeness ?? '-'}`);
  lines.push(`  repair input NO. ${view.suitableForRepairReason}`);
  lines.push(`  fingerprints content ${short(view.fingerprints?.content ?? null)}  observation ${short(view.fingerprints?.observation ?? null)}  outcome ${short(view.fingerprints?.outcome ?? null)}`);
  if (view.rateLimitObserved !== null) {
    lines.push(`  live limit   ${view.rateLimitObserved.remaining} of ${view.rateLimitObserved.limit ?? '?'} remaining, resets ${view.rateLimitObserved.resetAt ?? '?'}`);
  }
  if (view.error !== null) lines.push(`  ERROR        ${view.error.code}: ${view.error.detail}`);
  if (view.coverage.length > 0) {
    lines.push('  coverage');
    for (const c of view.coverage) {
      const counts = c.returned === null ? '' : c.requested === null ? `${c.returned}` : `${c.returned}/${c.requested}`;
      lines.push(`    ${c.source.padEnd(14)} ${c.state.padEnd(14)} ${counts.padEnd(8)} ${c.note}${c.errorCode === null ? '' : ` [${c.errorCode}]`}`);
    }
  }
  const reasons = Object.entries(view.omissionCounts);
  if (reasons.length > 0) {
    lines.push(`  omissions    ${reasons.map(([r, n]) => `${r} ${n}`).join(', ')}`);
    for (const o of view.omissions.slice(0, 20)) lines.push(`    ${o.reason.padEnd(24)} ${o.path}${o.size === null ? '' : ` (${o.size} bytes)`}`);
    if (view.omissions.length > 20) lines.push(`    ... ${view.omissions.length - 20} more`);
  }
  lines.push(`  commits in window ${view.commitsInWindow}    tags ${view.tags.length}    releases ${view.releases.length}`);
  for (const t of view.tags.slice(0, 10)) lines.push(`    tag ${t.name} -> ${t.commitSha.slice(0, 12)} (observed ${t.observedAt})`);
  return lines;
}

function parseLimit(value: string | undefined, name: keyof Limits): Partial<Limits> {
  if (value === undefined) return {};
  const n = Number(value);
  if (!Number.isInteger(n)) throw new RangeError(`--${name} must be an integer.`);
  return { [name]: n };
}

export async function runCli(argv: string[], deps: CliDeps): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        db: { type: 'string' },
        recorded: { type: 'string' },
        name: { type: 'string' },
        files: { type: 'string' },
        commits: { type: 'string' },
        'file-bytes': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    deps.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  const [command, arg] = parsed.positionals;
  const { values } = parsed;
  if (values.help === true || command === undefined) {
    deps.out(USAGE);
    return command === undefined && values.help !== true ? 2 : 0;
  }

  if (command === 'rate-limit') {
    const transport = deps.liveTransport?.() ?? new FetchTransport({ token: deps.env.githubToken });
    const client = new GitHubClient({ transport, budget: new RequestBudget(1) });
    try {
      const page = await client.getRateLimit();
      const core = page.data.resources.core;
      deps.out(`core: ${core.remaining} of ${core.limit} remaining, resets ${new Date(core.reset * 1000).toISOString()} (token ${deps.env.githubToken === undefined ? 'not set' : 'set'})`);
      return 0;
    } catch (error) {
      deps.err(`Could not read the rate limit (${(error as { code?: string }).code ?? 'error'}).`);
      return 1;
    }
  }

  const ownDb = deps.db === undefined;
  const db = deps.db ?? openDatabase(values.db ?? deps.env.dbPath);
  try {
    if (command === 'list') {
      const rows = listCollections(db);
      if (rows.length === 0) deps.out('No collections yet.');
      for (const r of rows) deps.out(`${r.id}  ${r.status.padEnd(11)} ${r.dataOrigin.padEnd(17)} ${(r.repository ?? '-').padEnd(32)} ${r.pinnedSha?.slice(0, 12) ?? '-'}  ${r.collectedAt}`);
      return 0;
    }
    if (command === 'show') {
      const view = arg === undefined ? null : getCollection(db, arg);
      if (view === null) {
        deps.err('No such collection.');
        return 1;
      }
      for (const line of formatCollection(view)) deps.out(line);
      return 0;
    }
    if (command === 'import' || command === 'capture') {
      return await runImport(command, arg, values, db, deps);
    }
    deps.err(`Unknown command.\n${USAGE}`);
    return 2;
  } catch (error) {
    deps.err(error instanceof RangeError ? error.message : 'The command failed.');
    return 1;
  } finally {
    if (ownDb) db.close();
  }
}

async function runImport(
  command: 'import' | 'capture',
  arg: string | undefined,
  values: { recorded?: string | undefined; name?: string | undefined; files?: string | undefined; commits?: string | undefined; 'file-bytes'?: string | undefined },
  db: Db,
  deps: CliDeps,
): Promise<number> {
  const limits = {
    ...parseLimit(values.files, 'files'),
    ...parseLimit(values.commits, 'commits'),
    ...parseLimit(values['file-bytes'], 'fileBytes'),
  };
  resolveLimits(limits);

  let transport: Transport;
  let replaySource: string | null = null;
  let owner: string;
  let name: string;
  let recording: RecordingTransport | null = null;
  let captureDir: string | null = null;

  if (command === 'import' && values.recorded !== undefined) {
    if (!FIXTURE_NAME.test(values.recorded)) {
      deps.err('Fixture names use lowercase letters, digits and hyphens.');
      return 2;
    }
    const dir = join(deps.fixturesDir, values.recorded);
    if (!existsSync(join(dir, 'manifest.json'))) {
      deps.err(`No recorded fixture named ${values.recorded}.`);
      return 1;
    }
    const replay = RecordedTransport.fromDirectory(dir);
    const parsedUrl = parseRepositoryUrl(replay.manifest.sourceUrl);
    if (!parsedUrl.ok) {
      deps.err('The fixture manifest has an invalid source URL.');
      return 1;
    }
    ({ owner, name } = parsedUrl);
    transport = replay;
    replaySource = replay.replaySource;
  } else {
    const parsedUrl = parseRepositoryUrl(arg);
    if (!parsedUrl.ok) {
      deps.err(`The repository URL was rejected (${parsedUrl.code}). Use https://github.com/<owner>/<repo>.`);
      return 2;
    }
    ({ owner, name } = parsedUrl);
    const live = deps.liveTransport?.() ?? new FetchTransport({ token: deps.env.githubToken });
    if (command === 'capture') {
      if (values.name === undefined || !FIXTURE_NAME.test(values.name)) {
        deps.err('capture needs --name with lowercase letters, digits and hyphens.');
        return 2;
      }
      captureDir = join(deps.fixturesDir, values.name);
      if (existsSync(captureDir)) {
        deps.err(`Refusing to overwrite the existing fixture ${values.name}.`);
        return 1;
      }
      recording = new RecordingTransport(live);
      transport = recording;
    } else {
      transport = live;
    }
  }

  const service = new ImportService({
    db,
    transportSource: () => ({ transport, replaySource }),
    limits,
    requestBudget: DEFAULT_REQUEST_BUDGET,
  });
  const recovery = service.recoverInterrupted();
  for (const r of recovery.interrupted) deps.out(`Recovered abandoned import ${r.id}: ${r.reason}`);
  const started = service.start(owner, name);
  if (started.ownedElsewhere) {
    if (recording !== null) {
      deps.err(`Another process (pid ${started.ownerPid ?? 'unknown'}) is already importing this repository as ${started.collectionId}. Nothing was captured or changed.`);
      return 3;
    }
    deps.out(`Another process (pid ${started.ownerPid ?? 'unknown'}) is already importing this repository as ${started.collectionId}. Waiting for it without modifying it…`);
    const final = await service.waitFor(started.collectionId, deps.waitForOtherMs ?? 120_000);
    if (final === 'running') {
      deps.err(`It is still running in pid ${started.ownerPid ?? 'unknown'}. Nothing was changed. Check later with: show ${started.collectionId}`);
      return 3;
    }
  }
  await service.idle();
  const view = getCollection(db, started.collectionId);
  if (view === null) {
    deps.err('The collection could not be read back.');
    return 1;
  }
  for (const line of formatCollection(view)) deps.out(line);
  if (view.status !== 'completed') return 1;

  if (recording !== null && captureDir !== null) {
    recording.write(captureDir, {
      name: captureDir.split(/[\\/]/).pop() ?? 'capture',
      sourceUrl: `https://github.com/${view.repository?.fullName ?? `${owner}/${name}`}`,
      capturedAt: view.capturedAt ?? new Date().toISOString(),
      capturedWith: `revenant-ingest/0.1 collector ${view.collectorVersion}`,
      apiVersion: '2022-11-28',
      projection:
        'Each successful response body was parsed with the collector schema before storage. Fields the collector does not use (including commit author emails, account logins and avatar URLs) were not recorded. Only the Link header was kept. Rate-limit headers are kept per response as capturedRateLimit for provenance only and are never replayed as current limits.',
      license: { spdx: view.repository?.licenseSpdx ?? null, note: 'License identifier as reported by GitHub at capture time. See ATTRIBUTION.md.' },
    });
    deps.out(`Fixture written to ${captureDir}`);
  }
  return 0;
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const code = await runCli(process.argv.slice(2), {
    env: loadEnv(),
    fixturesDir: DEFAULT_FIXTURES_DIR,
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  });
  process.exitCode = code;
}
