import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getCollection, getCommitParents, listCollectionRecords, listCollections, markInterruptedCollections, startCollection } from '../src/db/store.ts';
import { DEFAULT_LIMITS } from '../src/config.ts';
import { CONTENT_TABLES, contentCounts, count, dump, fixedSource, makeService, memoryDb, runImport } from './support/helpers.ts';
import { liveTransport, recordSynthetic } from './support/replay.ts';
import { SyntheticGitHub, defaultFiles, defaultRepo, fakeSha, linearCommits } from './support/synthetic-github.ts';

/** Every table that belongs to one collection. Used to prove an earlier collection is never touched. */
const CHILD_TABLES = ['collection_commits', 'collection_tags', 'collection_releases', 'collection_files', 'omitted_inputs', 'coverage_entries'] as const;
function collectionSnapshot(db: ReturnType<typeof memoryDb>, id: string): string {
  const own = JSON.stringify(db.prepare('SELECT * FROM collections WHERE id = ?').all(id));
  const children = CHILD_TABLES.map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t} WHERE collection_id = ? ORDER BY rowid`).all(id)));
  return [own, ...children].join('\n');
}

describe('Replay of identical captured inputs (IN-5 idempotency)', () => {
  it('preserves all three fingerprints, adds no content rows, and still creates a separate recorded collection', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const { replay } = await recordSynthetic(github);

    // The synthetic run is the original; the two replays come from the captured fixture.
    const original = await runImport(db, github);
    const afterOriginal = contentCounts(db);
    const replayService = makeService(db, fixedSource(replay, replay.replaySource));
    const first = replayService.start(github.repo.owner, github.repo.name);
    await replayService.idle();
    const second = replayService.start(github.repo.owner, github.repo.name);
    await replayService.idle();

    const r1 = getCollection(db, first.collectionId)!;
    const r2 = getCollection(db, second.collectionId)!;
    assert.equal(r1.status, 'completed');
    assert.deepEqual(r1.fingerprints, r2.fingerprints);
    assert.deepEqual(r1.fingerprints, original.fingerprints, 'origin and timestamps are not part of any fingerprint');
    assert.deepEqual(contentCounts(db), afterOriginal, 'replays add zero rows to content tables');
    assert.equal(count(db, 'collections'), 3);
    assert.notEqual(r1.id, r2.id);
    assert.equal(r1.dataOrigin, 'recorded_github');
    assert.match(r1.replaySource ?? '', /^synthetic-capture@/);
    assert.equal(r1.capturedAt, github.now, 'capture time is the original capture time');
    assert.equal(original.dataOrigin, 'synthetic_fixture');
  });
});

describe('Re-import of a mutable observation at an unchanged SHA', () => {
  it('keeps content, changes the observation fingerprint, and leaves the first collection untouched', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const first = await runImport(db, github);
    const before = collectionSnapshot(db, first.id);
    const contentBefore = contentCounts(db);

    github.now = '2026-11-23T08:00:00.000Z';
    github.repo.tags.push({ name: 'v1.0.1', commitSha: fakeSha('c-2') });
    github.repo.releases.push({ id: 12, tagName: 'v1.0.1', name: 'Two', prerelease: false, draft: false, publishedAt: '2026-11-23T07:00:00Z' });
    const second = await runImport(db, github);

    assert.equal(second.pinnedSha, first.pinnedSha, 'same SHA');
    assert.equal(second.fingerprints?.content, first.fingerprints?.content, 'immutable content is unchanged');
    assert.notEqual(second.fingerprints?.observation, first.fingerprints?.observation);
    assert.notEqual(second.fingerprints?.outcome, first.fingerprints?.outcome);
    assert.deepEqual(contentCounts(db), contentBefore, 'no content rows were added');

    // The report-relevant observations of the first collection are exactly what it observed then.
    assert.equal(collectionSnapshot(db, first.id), before);
    const reread = getCollection(db, first.id)!;
    assert.deepEqual(reread.tags.map((t) => t.name), ['v1.0.0']);
    assert.ok(reread.tags.every((t) => t.observedAt === '2026-11-22T10:00:00.000Z'));
    assert.deepEqual(second.tags.map((t) => [t.name, t.observedAt]), [
      ['v1.0.0', '2026-11-23T08:00:00.000Z'],
      ['v1.0.1', '2026-11-23T08:00:00.000Z'],
    ]);
    assert.deepEqual(reread.releases.map((r) => r.tagName), ['v1.0.0']);
  });

  it('a retargeted tag is a new observation, not an edit', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const first = await runImport(db, github);
    github.repo.tags = [{ name: 'v1.0.0', commitSha: fakeSha('c-1') }];
    const second = await runImport(db, github);
    assert.equal(getCollection(db, first.id)!.tags[0]?.commitSha, fakeSha('c-4'));
    assert.equal(second.tags[0]?.commitSha, fakeSha('c-1'));
    assert.equal(second.fingerprints?.content, first.fingerprints?.content);
  });
});

describe('Enrichment: partial-to-full collection at the same SHA', () => {
  it('adds content rows, leaves the earlier collection byte-identical, and never conflates the two', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const partial = await runImport(db, github, { limits: { files: 3, commits: 3 } });
    const partialSnapshot = collectionSnapshot(db, partial.id);
    const before = contentCounts(db);
    assert.equal(partial.commitsInWindow, 3);
    assert.equal(listCollectionRecords(db, partial.id).length, 3);

    const full = await runImport(db, github);
    const after = contentCounts(db);

    assert.equal(after['commits'], 8);
    assert.equal(after['source_records'], 8);
    assert.equal(after['snapshots'], before['snapshots'], 'same snapshot');
    assert.equal(after['repositories'], before['repositories']);
    assert.equal(collectionSnapshot(db, partial.id), partialSnapshot, 'the partial collection did not change');

    const reread = getCollection(db, partial.id)!;
    assert.equal(reread.coverage.find((c) => c.source === 'commits')?.state, 'truncated');
    assert.equal(reread.omissionCounts['file_limit'], 5);
    assert.deepEqual(reread.limits, { ...DEFAULT_LIMITS, files: 3, commits: 3 });
    assert.equal(full.coverage.find((c) => c.source === 'commits')?.state, 'complete');
    assert.equal(full.commitsInWindow, 8);
    assert.notEqual(full.fingerprints?.content, partial.fingerprints?.content);
    assert.notEqual(full.fingerprints?.outcome, partial.fingerprints?.outcome);
    assert.equal(full.snapshotId, partial.snapshotId);

    // The full collection's file set is a superset of the partial one.
    const partialPaths = new Set(listCollectionRecords(db, partial.id).map((r) => r.path));
    const fullPaths = new Set(listCollectionRecords(db, full.id).map((r) => r.path));
    for (const p of partialPaths) assert.ok(fullPaths.has(p), p);
    // Shared files point at the same immutable record rows.
    const sharedRecordIds = db
      .prepare('SELECT COUNT(DISTINCT record_id) AS n FROM collection_files WHERE collection_id IN (?, ?)')
      .get(partial.id, full.id) as { n: number };
    assert.equal(sharedRecordIds.n, 8);
  });

  it('a smaller later collection removes nothing from the earlier one or from content', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const full = await runImport(db, github);
    const fullSnapshot = collectionSnapshot(db, full.id);
    const before = contentCounts(db);
    const small = await runImport(db, github, { limits: { files: 2, commits: 2 } });
    assert.deepEqual(contentCounts(db), before);
    assert.equal(collectionSnapshot(db, full.id), fullSnapshot);
    assert.equal(small.commitsInWindow, 2);
  });
});

describe('Different limits are separate, honest collections', () => {
  it('store their own limits, coverage and omissions', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const a = await runImport(db, github, { limits: { files: 4 } });
    const b = await runImport(db, github, { limits: { files: 12 } });
    assert.equal(a.limits.files, 4);
    assert.equal(b.limits.files, 12);
    assert.notEqual(a.fingerprints?.outcome, b.fingerprints?.outcome);
    assert.ok((a.omissionCounts['file_limit'] ?? 0) > (b.omissionCounts['file_limit'] ?? 0));
    assert.equal(listCollections(db).length, 2);
  });
});

describe('Live and recorded provenance stay separate', () => {
  it('stores each as its own collection with its own origin, even for the same SHA and content', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const { replay } = await recordSynthetic(github);

    const live = makeService(db, fixedSource(liveTransport(github, undefined, { rateLimit: { limit: 60, remaining: 40, resetEpochSeconds: 1_900_000_000 } })));
    const liveStart = live.start(github.repo.owner, github.repo.name);
    await live.idle();
    const recorded = makeService(db, fixedSource(replay, replay.replaySource));
    const recordedStart = recorded.start(github.repo.owner, github.repo.name);
    await recorded.idle();

    const l = getCollection(db, liveStart.collectionId)!;
    const r = getCollection(db, recordedStart.collectionId)!;
    assert.equal(l.dataOrigin, 'live_github');
    assert.equal(r.dataOrigin, 'recorded_github');
    assert.equal(l.replaySource, null);
    assert.ok(r.replaySource !== null);
    assert.deepEqual(l.fingerprints, r.fingerprints, 'same data gives the same fingerprints');
    assert.deepEqual(l.rateLimitObserved, { limit: 60, remaining: 40, resetAt: new Date(1_900_000_000 * 1000).toISOString() });
    assert.equal(r.rateLimitObserved, null, 'a replay records no live rate limit');
    assert.notEqual(l.id, r.id);
    assert.deepEqual(
      listCollections(db).map((c) => c.dataOrigin).sort(),
      ['live_github', 'recorded_github'],
    );
    assert.equal(count(db, 'snapshots'), 1, 'content is shared');
  });
});

describe('Commit parent edges are immutable and parent-in-window is derived per collection', () => {
  it('keeps one set of edges while the window decides what is inside', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const small = await runImport(db, github, { limits: { commits: 5 } });
    const edgesAfterSmall = count(db, 'commit_parents');
    const large = await runImport(db, github, { limits: { commits: 8 } });

    const sha = (i: number): string => fakeSha(`c-${i}`);
    const smallEdges = getCommitParents(db, small.id);
    const largeEdges = getCommitParents(db, large.id);

    // The oldest commit in the small window has a parent that is outside that window.
    assert.equal(smallEdges.length, 5);
    assert.deepEqual(smallEdges.find((e) => e.sha === sha(4)), { sha: sha(4), ordinal: 0, parentSha: sha(5), parentInWindow: false });
    assert.equal(smallEdges.filter((e) => !e.parentInWindow).length, 1);
    // The same edge in the large window is inside it. The edge row itself is the same row.
    assert.deepEqual(largeEdges.find((e) => e.sha === sha(4)), { sha: sha(4), ordinal: 0, parentSha: sha(5), parentInWindow: true });
    assert.equal(largeEdges.filter((e) => !e.parentInWindow).length, 0, 'the root commit has no parent edge');
    assert.equal(count(db, 'commit_parents'), 7, 'one edge per non-root commit, stored once');
    assert.ok(count(db, 'commit_parents') >= edgesAfterSmall);

    const columns = db.prepare("SELECT name FROM pragma_table_info('commit_parents')").all() as Array<{ name: string }>;
    assert.equal(columns.some((c) => /window/i.test(c.name)), false, 'no window flag is stored on the edge');
  });

  it('preserves parent order for merge commits', async () => {
    const db = memoryDb();
    const commits = linearCommits(4);
    commits[0]!.parents = [commits[1]!.sha, commits[3]!.sha]; // merge of two older commits
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ commits, files: defaultFiles().slice(0, 1) })));
    const merge = getCommitParents(db, view.id).filter((e) => e.sha === commits[0]!.sha);
    assert.deepEqual(merge.map((e) => [e.ordinal, e.parentSha]), [[0, commits[1]!.sha], [1, commits[3]!.sha]]);
  });
});

describe('Immutability, conflicts and atomic failure', () => {
  it('rejects UPDATE and DELETE on content and finished collections', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub());
    assert.throws(() => db.prepare("UPDATE source_records SET content = 'x'").run(), /immutable/);
    assert.throws(() => db.prepare('DELETE FROM source_records').run(), /immutable/);
    assert.throws(() => db.prepare("UPDATE commits SET message = 'x'").run(), /immutable/);
    assert.throws(() => db.prepare('UPDATE commit_parents SET parent_sha = sha').run(), /immutable/);
    assert.throws(() => db.prepare("UPDATE collection_tags SET name = 'x'").run(), /immutable/);
    assert.throws(() => db.prepare('DELETE FROM coverage_entries').run(), /immutable/);
    assert.throws(() => db.prepare("UPDATE collections SET pinned_sha = 'x' WHERE id = ?").run(view.id), /immutable/);
    assert.throws(() => db.prepare('DELETE FROM collections WHERE id = ?').run(view.id), /immutable/);
    for (const table of CONTENT_TABLES) assert.throws(() => db.prepare(`DELETE FROM ${table}`).run(), /immutable/, table);
  });

  it('fails a collection with content_conflict, writes nothing, and leaves the earlier collection intact', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const first = await runImport(db, github);
    const firstSnapshot = collectionSnapshot(db, first.id);
    const content = dump(db, CONTENT_TABLES);

    // Same head SHA, but a different tree: GitHub would never do this, so storing it must fail loudly.
    github.repo.files = github.repo.files.map((f) => (f.path === 'README.md' ? { ...f, content: 'rewritten\n' } : f));
    const second = await runImport(db, github);

    assert.equal(second.status, 'failed');
    assert.equal(second.error?.code, 'content_conflict');
    assert.equal(dump(db, CONTENT_TABLES), content, 'no content row was added or changed');
    assert.equal(collectionSnapshot(db, first.id), firstSnapshot);
    for (const table of CHILD_TABLES) {
      const n = (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE collection_id = ?`).get(second.id) as { n: number }).n;
      assert.equal(n, 0, `${table} has no rows for the failed collection`);
    }
  });

  it('detects a commit whose stored parents differ from newly fetched ones', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    await runImport(db, github);
    github.repo.commits[1] = { ...github.repo.commits[1]!, parents: [fakeSha('somewhere-else')] };
    const second = await runImport(db, github);
    assert.equal(second.error?.code, 'content_conflict');
  });
});

describe('Single-flight and interrupted collections', () => {
  it('shares one running collection between concurrent requests for the same repository', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const service = makeService(db, fixedSource(github));
    const a = service.start('synthetic-org', 'synthetic-app');
    const b = service.start('Synthetic-Org', 'Synthetic-App'); // GitHub names are case-insensitive
    assert.equal(a.collectionId, b.collectionId);
    assert.equal(a.shared, false);
    assert.equal(b.shared, true);
    await service.idle();
    assert.equal(count(db, 'collections'), 1);
    assert.equal(github.requests.filter((r) => r === '/repos/synthetic-org/synthetic-app').length, 1, 'only one import ran');
  });

  it('marks a collection left running as interrupted and then allows a new import', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const stale = startCollection(db, { repoKey: 'synthetic-org/synthetic-app', origin: 'synthetic_fixture', limits: DEFAULT_LIMITS, replaySource: null, now: new Date('2026-11-22T09:00:00Z') });
    assert.equal(stale.existing, false);
    // A second start while the first is still running joins it.
    assert.equal(startCollection(db, { repoKey: 'synthetic-org/synthetic-app', origin: 'synthetic_fixture', limits: DEFAULT_LIMITS, replaySource: null, now: new Date() }).existing, true);

    assert.equal(markInterruptedCollections(db, new Date('2026-11-22T09:30:00Z')), 1);
    const interrupted = getCollection(db, stale.id)!;
    assert.equal(interrupted.status, 'interrupted');
    assert.equal(interrupted.error?.code, 'interrupted');

    const next = await runImport(db, github);
    assert.equal(next.status, 'completed');
    assert.notEqual(next.id, stale.id);
  });

  it('recoverInterrupted is exposed on the service', async () => {
    const db = memoryDb();
    const service = makeService(db, fixedSource(new SyntheticGitHub()));
    startCollection(db, { repoKey: 'a/b', origin: 'live_github', limits: DEFAULT_LIMITS, replaySource: null, now: new Date() });
    assert.equal(service.recoverInterrupted(), 1);
  });
});

describe('Stored blobs are reused only after re-hashing', () => {
  it('makes no blob requests when every blob is already stored', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    await runImport(db, github);
    const blobsBefore = github.blobRequests.length;
    const again = await runImport(db, github);
    assert.equal(github.blobRequests.length, blobsBefore);
    assert.equal(again.requestsUsed, 6, 'only the six metadata requests');
    assert.equal(listCollectionRecords(db, again.id).length, 8);
  });

  it('refetches a blob when the stored text no longer hashes to its blob SHA', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    await runImport(db, github);
    // Test-only tamper: remove the immutability trigger on a scratch database, then alter stored text.
    db.exec('DROP TRIGGER source_records_no_update');
    db.prepare("UPDATE source_records SET content = 'tampered' WHERE path = 'LICENSE'").run();
    const blobsBefore = github.blobRequests.length;
    const again = await runImport(db, github);
    assert.equal(github.blobRequests.length - blobsBefore, 1, 'only the tampered blob is fetched again');
    assert.equal(again.status, 'completed');
    assert.equal(
      again.fingerprints?.content !== undefined && again.fingerprints.content.length === 64,
      true,
    );
  });
});
