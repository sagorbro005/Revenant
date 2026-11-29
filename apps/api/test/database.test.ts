import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { getCollection, getRecord, listCollectionRecords, recordId } from '../src/db/store.ts';
import { openDatabase } from '../src/db/open.ts';
import { contentCounts, count, dump, memoryDb, runImport } from './support/helpers.ts';
import { tempDir } from './support/replay.ts';
import { SyntheticGitHub, defaultRepo, fakeSha, linearCommits } from './support/synthetic-github.ts';

const CHILD_TABLES = ['collection_commits', 'collection_tags', 'collection_releases', 'collection_files', 'omitted_inputs', 'coverage_entries'] as const;
const snapshotOf = (db: ReturnType<typeof memoryDb>, id: string): string =>
  [JSON.stringify(db.prepare('SELECT * FROM collections WHERE id = ?').all(id)), ...CHILD_TABLES.map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t} WHERE collection_id = ?`).all(id)))].join('\n');

describe('Database', () => {
  it('enables foreign keys, uses WAL for file databases and records migrations once', () => {
    const dir = tempDir();
    const path = join(dir, 'nested', 'revenant.db');
    const db = openDatabase(path);
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
    assert.deepEqual(db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all(), [{ version: 1, name: 'init' }, { version: 2, name: 'owner' }, { version: 3, name: 'history' }]);
    db.close();
    const again = openDatabase(path);
    assert.equal((again.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n, 3, 'migrations are not applied twice');
    again.close();
  });

  it('enforces foreign keys', async () => {
    const db = memoryDb();
    assert.throws(
      () => db.prepare("INSERT INTO collection_files (collection_id, record_id, kind, selection_rule, position) VALUES ('col_x', 'rec_x', 'manifest', 'r', 0)").run(),
      /FOREIGN KEY constraint failed/,
    );
    assert.throws(() => db.prepare("INSERT INTO snapshots (id, repository_id, sha, tree_sha, first_seen_at) VALUES ('s', 99, ?, ?, 't')").run('a'.repeat(40), 'b'.repeat(40)), /FOREIGN KEY constraint failed/);
  });

  it('issues deterministic record IDs from repository, SHA, path and digest', async () => {
    const a = memoryDb();
    const b = memoryDb();
    const github = new SyntheticGitHub();
    const va = await runImport(a, github);
    const vb = await runImport(b, github);
    assert.deepEqual(listCollectionRecords(a, va.id).map((r) => r.recordId), listCollectionRecords(b, vb.id).map((r) => r.recordId));
    const first = listCollectionRecords(a, va.id)[0]!;
    const row = getRecord(a, first.recordId)!;
    assert.equal(first.recordId, recordId(row.repositoryId, row.snapshotSha, row.path, row.contentDigest));
    assert.match(first.recordId, /^rec_[0-9a-f]{24}$/);
  });
});

describe('Head movement (IN-5)', () => {
  it('creates a new snapshot and collection, and leaves the older snapshot, records and collection untouched', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const first = await runImport(db, github);
    const firstSnapshot = snapshotOf(db, first.id);
    const recordsBefore = dump(db, ['source_records']);
    const before = contentCounts(db);

    // The default branch moves: one new commit on top, README changes.
    const newHead = {
      sha: fakeSha('new-head'),
      parents: [github.headSha()],
      message: 'Update README',
      authorName: 'Synthetic Author',
      date: '2026-11-23T00:00:00.000Z',
    };
    github.repo.commits.unshift(newHead);
    github.repo.files = github.repo.files.map((f) => (f.path === 'README.md' ? { ...f, content: '# Moved\n' } : f));
    github.now = '2026-11-23T09:00:00.000Z';
    const second = await runImport(db, github);

    assert.equal(second.status, 'completed');
    assert.equal(second.pinnedSha, newHead.sha);
    assert.notEqual(second.snapshotId, first.snapshotId);
    assert.notEqual(second.fingerprints?.content, first.fingerprints?.content);

    const after = contentCounts(db);
    assert.equal(after['snapshots'], before['snapshots']! + 1);
    assert.equal(after['commits'], before['commits']! + 1, 'only the new commit is added; the older eight are shared');
    assert.equal(after['commit_parents'], before['commit_parents']! + 1);
    assert.equal(after['repositories'], 1);

    // Old rows are byte-identical. The README at the old SHA keeps its old text beside the new one.
    assert.ok(dump(db, ['source_records']).startsWith(recordsBefore.slice(0, -2)), 'earlier record rows are unchanged and in place');
    assert.equal(snapshotOf(db, first.id), firstSnapshot);
    const oldReadme = getRecord(db, listCollectionRecords(db, first.id).find((r) => r.path === 'README.md')!.recordId)!;
    const newReadme = getRecord(db, listCollectionRecords(db, second.id).find((r) => r.path === 'README.md')!.recordId)!;
    assert.equal(oldReadme.content, '# Synthetic app\r\n\r\nRequires Node.js 20.\r\n');
    assert.equal(newReadme.content, '# Moved\n');
    assert.notEqual(oldReadme.snapshotSha, newReadme.snapshotSha);
    assert.equal(getCollection(db, first.id)?.pinnedSha, first.pinnedSha);
    assert.equal(count(db, 'collections'), 2);
  });

  it('keeps unchanged files as separate immutable records per snapshot', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub(defaultRepo({ commits: linearCommits(3) }));
    await runImport(db, github);
    github.repo.commits.unshift({ sha: fakeSha('h2'), parents: [github.headSha()], message: 'm', authorName: 'a', date: '2026-11-23T00:00:00.000Z' });
    await runImport(db, github);
    // package.json is identical in both snapshots: one record row per (snapshot, path), never merged across SHAs.
    const rows = db.prepare("SELECT snapshot_sha FROM source_records WHERE path = 'package.json'").all();
    assert.equal(rows.length, 2);
  });
});
