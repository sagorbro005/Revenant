// Builds the findings response for one stored collection. All claim logic is in @revenant/domain.
import { analyzeCollection } from '@revenant/domain';
import type { Analysis } from '@revenant/domain';
import type { Db } from './db/open.ts';
import { getCollection, getRecord, listCollectionRecords, toGateRecords } from './db/store.ts';

export type FindingsResult =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_completed' }
  | { readonly kind: 'ok'; readonly body: Analysis & { collectionId: string; snapshotSha: string; coverage: { partial: boolean; description: string } } };

export function collectionFindings(db: Db, collectionId: string): FindingsResult {
  const view = getCollection(db, collectionId);
  if (view === null) return { kind: 'not_found' };
  if (view.status !== 'completed' || view.repository === null || view.repository.fullName === null || view.pinnedSha === null) return { kind: 'not_completed' };

  const records = toGateRecords(db, collectionId);
  const manifestMeta = listCollectionRecords(db, collectionId).find((r) => r.kind === 'manifest' && r.path === 'package.json');
  const manifest = manifestMeta === undefined ? null : getRecord(db, manifestMeta.recordId);
  // The manifest only chooses which questions to ask. A manifest that fails its integrity check is not used at all.
  const manifestText = manifest !== null && manifest.integrity === 'verified' ? manifest.content : null;

  const notCollected = view.coverage.filter((c) => c.state === 'not_collected').map((c) => c.source);
  const gaps = view.coverage.filter((c) => c.state !== 'complete').map((c) => `${c.source} ${c.state.replace('_', ' ')}`);
  const coverage = {
    partial: true,
    description: `Bounded collection ${view.id}: ${records.length} gate-eligible stored file(s) of at most ${view.limits.files} selected files; ${gaps.length > 0 ? gaps.join(', ') : 'no other gaps'}.`,
  };
  const analysis = analyzeCollection({
    repositoryId: view.repository.providerId,
    repositoryFullName: view.repository.fullName,
    snapshotSha: view.pinnedSha,
    records,
    manifestText,
    coverage,
    notCollected,
  });
  const notes = manifest !== null && manifest.integrity !== 'verified' ? ['The stored package.json failed its integrity check and was not used.', ...analysis.notes] : analysis.notes;
  return { kind: 'ok', body: { ...analysis, notes, collectionId, snapshotSha: view.pinnedSha, coverage } };
}
