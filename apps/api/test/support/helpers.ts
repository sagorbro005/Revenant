import { openDatabase } from '../../src/db/open.ts';
import type { Db } from '../../src/db/open.ts';
import { getCollection } from '../../src/db/store.ts';
import type { CollectionView } from '../../src/db/store.ts';
import { ImportService } from '../../src/ingest/service.ts';
import type { ImportServiceOptions, TransportSource } from '../../src/ingest/service.ts';
import type { Limits } from '../../src/config.ts';
import type { Transport } from '../../src/github/transport.ts';
import { SyntheticGitHub } from './synthetic-github.ts';

export function memoryDb(): Db {
  return openDatabase(':memory:');
}

export interface Harness {
  readonly db: Db;
  readonly service: ImportService;
}

export function makeService(
  db: Db,
  source: () => TransportSource,
  extra: Partial<Pick<ImportServiceOptions, 'requestBudget' | 'now' | 'sleep' | 'log'>> & { limits?: Partial<Limits> } = {},
): ImportService {
  return new ImportService({ db, transportSource: source, ...extra });
}

export function fixedSource(transport: Transport, replaySource: string | null = null): () => TransportSource {
  return () => ({ transport, replaySource });
}

/** Runs one import of the synthetic repository and returns the finished collection. */
export async function runImport(
  db: Db,
  github: SyntheticGitHub,
  extra: Partial<Pick<ImportServiceOptions, 'requestBudget' | 'now' | 'sleep' | 'log'>> & { limits?: Partial<Limits> } = {},
): Promise<CollectionView> {
  const service = makeService(db, fixedSource(github), extra);
  const started = service.start(github.repo.owner, github.repo.name);
  await service.idle();
  const view = getCollection(db, started.collectionId);
  if (view === null) throw new Error('collection missing');
  return view;
}

export function count(db: Db, table: string): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
}

export const CONTENT_TABLES = ['repositories', 'snapshots', 'commits', 'commit_parents', 'source_records'] as const;

export function contentCounts(db: Db): Record<string, number> {
  return Object.fromEntries(CONTENT_TABLES.map((t) => [t, count(db, t)]));
}

/** Serializes every row of the named tables, for before and after comparison. */
export function dump(db: Db, tables: readonly string[], where = ''): string {
  return JSON.stringify(tables.map((t) => db.prepare(`SELECT * FROM ${t} ${where} ORDER BY rowid`).all()));
}
