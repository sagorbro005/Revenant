// Builds the findings response for one stored collection. All claim logic is in @revenant/domain.
import { analyzeCollection } from '@revenant/domain';
import type { Analysis, TrustedHistory } from '@revenant/domain';
import type { CollectionView } from './db/store.ts';
import type { Db } from './db/open.ts';
import { NOT_ANALYZED_PREFIX, SCOPE_BOUNDARY, unreadBlobCount } from './ingest/collect.ts';
import { getCollection, getRecord, getWindowCommits, listCollectionRecords, toCiRunRecords, toGateRecords } from './db/store.ts';
export type FindingsResult =
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_completed' }
  | { readonly kind: 'ok'; readonly body: Analysis & { collectionId: string; snapshotSha: string; coverage: { partial: boolean; description: string } } };

/**
 * Trusted commit graph and run coverage for last_known_good, from stored observations.
 * Absent when the commit window was not collected, so the gate reports the scan as not collected.
 */
export function trustedHistory(db: Db, view: CollectionView): TrustedHistory | undefined {
  const commits = view.coverage.find((c) => c.source === 'commits');
  if (commits === undefined || commits.state === 'failed' || commits.state === 'not_collected' || view.repository?.defaultBranch == null) return undefined;
  const window = getWindowCommits(db, view.id);
  if (window.length === 0) return undefined;
  const runs = view.coverage.find((c) => c.source === 'ci_runs');
  const jobs = view.coverage.find((c) => c.source === 'ci_jobs');
  const runsCollected = runs !== undefined && runs.state !== 'failed' && runs.state !== 'not_collected';
  const parts = [runs, jobs].filter((c) => c !== undefined).map((c) => `${c.source} ${c.state.replace('_', ' ')}: ${c.note}`);
  return {
    commits: window.map((c) => ({ sha: c.sha, parents: c.parents })),
    defaultBranch: view.repository.defaultBranch,
    runsCollected,
    runsCoverage: {
      partial: !runsCollected || runs?.state !== 'complete' || jobs?.state !== 'complete' || commits.state !== 'complete',
      description:
        `${parts.length > 0 ? parts.join(' ') : 'CI runs were not recorded for this collection.'} ` +
        `Commit window: ${commits.state === 'complete' ? 'every commit reachable from the pinned head' : `the newest ${window.length} commits (older history was not collected)`}.`,
    },
  };
}

export function collectionFindings(db: Db, collectionId: string): FindingsResult {
  const view = getCollection(db, collectionId);
  if (view === null) return { kind: 'not_found' };
  if (view.status !== 'completed' || view.repository === null || view.repository.fullName === null || view.pinnedSha === null) return { kind: 'not_completed' };
  const files = toGateRecords(db, collectionId);
  const runs = toCiRunRecords(db, collectionId);
  const records = [...files, ...runs];
  const stored = listCollectionRecords(db, collectionId);
  const manifestMeta = stored.find((r) => r.kind === 'manifest' && r.path === 'package.json');
  const manifest = manifestMeta === undefined ? null : getRecord(db, manifestMeta.recordId);
  // The manifest only chooses which questions to ask. A manifest that fails its integrity check is not used at all.
  const manifestText = manifest !== null && manifest.integrity === 'verified' ? manifest.content : null;
  // Root Python manifests choose Python questions only. One that fails its integrity check is not used.
  const pyText = (path: string): string | null => {
    const meta = stored.find((r) => r.kind === 'manifest' && r.path === path);
    const rec = meta === undefined ? null : getRecord(db, meta.recordId);
    return rec !== null && rec.integrity === 'verified' ? rec.content : null;
  };
  const pythonManifests = { requirementsText: pyText('requirements.txt'), pyprojectText: pyText('pyproject.toml') };
  const notCollected = view.coverage.filter((c) => c.state === 'not_collected').map((c) => c.source);
  const gaps = view.coverage.filter((c) => c.state !== 'complete').map((c) => `${c.source} ${c.state.replace('_', ' ')}`);
  const coverage = {
    partial: true,
    description: `Bounded collection ${view.id}: ${files.length} gate-eligible stored file(s) of at most ${view.limits.files} selected files and ${runs.length} CI run record(s); ${gaps.length > 0 ? gaps.join(', ') : 'no other gaps'}.`,
  };
  const history = trustedHistory(db, view);
  const analysis = analyzeCollection({
    repositoryId: view.repository.providerId,
    repositoryFullName: view.repository.fullName,
    snapshotSha: view.pinnedSha,
    records,
    manifestText,
    pythonManifests,
    coverage,
    notCollected,
    ...(history === undefined ? {} : { history }),
  });
  const notes = manifest !== null && manifest.integrity !== 'verified' ? ['The stored package.json failed its integrity check and was not used.', ...analysis.notes] : [...analysis.notes];
  // Say plainly what this version does not analyze, so an empty report is not read as "nothing to find".
  const filesNote = view.coverage.find((c) => c.source === 'files')?.note ?? '';
  const outside = filesNote.includes(NOT_ANALYZED_PREFIX) ? filesNote.slice(filesNote.indexOf(NOT_ANALYZED_PREFIX) + NOT_ANALYZED_PREFIX.length).split(`. ${SCOPE_BOUNDARY}`)[0]!.trim() : '';
  const pythonStored = stored.some((r) => r.kind === 'manifest' && (r.path === 'requirements.txt' || r.path === 'pyproject.toml'));
  if ((manifestMeta === undefined && !pythonStored) || outside !== '') {
    notes.push(`${SCOPE_BOUNDARY}${manifestMeta === undefined && !pythonStored ? ' No root package.json was found in the tree.' : ''}${outside !== '' ? ` Detected but not analyzed: ${outside}.` : ''}`);
  }
  // Say how much of the tree the findings cover, so an empty module_import list is not read as whole-repository completeness.
  const unread = unreadBlobCount(filesNote);
  const sourceFiles = stored.filter((r) => r.kind === 'source_file').length;
  const noSourceWithManifest = sourceFiles === 0 && (manifestText !== null || pythonManifests.requirementsText !== null || pythonManifests.pyprojectText !== null);
  if (unread > 0 || noSourceWithManifest) {
    notes.push(
      `Findings cover only the ${stored.length} stored file(s), not the whole repository.` +
        (unread > 0 ? ` ${unread} tree file(s) matched no selection rule and were not read.` : '') +
        (noSourceWithManifest ? ' No source files were stored, so imports were not checked in any source code; an empty module_import list does not mean the repository imports nothing.' : ''),
    );
  }
  return { kind: 'ok', body: { ...analysis, notes, collectionId, snapshotSha: view.pinnedSha, coverage } };
}
