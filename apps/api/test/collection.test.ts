import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { getCollection, listCollectionRecords, getRecord } from '../src/db/store.ts';
import { count, memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub, defaultFiles, defaultRepo, fakeSha, linearCommits } from './support/synthetic-github.ts';

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

describe('Synthetic collection (origin synthetic_fixture)', () => {
  it('pins the head, stores selected files and reports honest coverage', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const view = await runImport(db, github);

    assert.equal(view.status, 'completed');
    assert.equal(view.dataOrigin, 'synthetic_fixture');
    assert.equal(view.pinnedSha, github.headSha());
    assert.equal(view.repository?.providerId, 'github:4242');
    assert.equal(view.repository?.fullName, 'synthetic-org/synthetic-app');
    assert.equal(view.repository?.licenseSpdx, 'MIT');
    assert.equal(view.collectorVersion, 'ingest/3');
    assert.deepEqual(view.limits, { commits: 100, tags: 30, releases: 20, files: 30, fileBytes: 102400, ciRuns: 50, ciJobRuns: 8, pullRequests: 50, issues: 50 });
    // Coverage lists all nine sources in collection order. The synthetic repository has no runs, PRs or issues.
    assert.deepEqual(view.coverage.map((c) => [c.source, c.state]), [
      ['repository', 'complete'],
      ['commits', 'complete'],
      ['tags', 'complete'],
      ['releases', 'complete'],
      ['files', 'partial'],
      ['ci_runs', 'complete'],
      ['ci_jobs', 'complete'],
      ['pull_requests', 'complete'],
      ['issues', 'complete'],
    ]);
    assert.equal(view.completeness, 'partial');
    assert.equal(view.commitsInWindow, 8);
  });

  it('reports complete completeness only when every source is complete, and it still is no repair input', async () => {
    const db = memoryDb();
    const repo = defaultRepo({ files: [{ path: 'package.json', content: '{"name":"tiny"}\n' }], tags: [], releases: [], commits: linearCommits(1) });
    const view = await runImport(db, new SyntheticGitHub(repo));
    assert.deepEqual(view.coverage.filter((c) => c.state !== 'complete').map((c) => c.source), []);
    assert.equal(view.completeness, 'complete');
    assert.equal(view.suitableForRepair, false);
    const truncated = await runImport(memoryDb(), new SyntheticGitHub({ ...repo, issues: [1, 2, 3].map((n) => ({ number: n, title: `Issue ${n}`, state: 'open' as const })) }), { limits: { issues: 2 } });
    assert.deepEqual(truncated.coverage.filter((c) => c.state !== 'complete').map((c) => [c.source, c.state]), [['issues', 'truncated']]);
    assert.equal(truncated.completeness, 'partial');
  });

  it('classifies files by rule, keeps CRLF, and stores null authors', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const view = await runImport(db, github);
    const records = listCollectionRecords(db, view.id);
    const byPath = new Map(records.map((r) => [r.path, r]));

    assert.deepEqual(
      [...byPath.entries()].map(([p, r]) => [p, r.kind]),
      [
        ['package.json', 'manifest'],
        ['.github/workflows/ci.yml', 'ci_config'],
        ['README.md', 'documentation'],
        ['LICENSE', 'license'],
        ['docs/adr/0001-compiler.md', 'decision_record'],
        ['lib/main.js', 'source_file'],
        ['bin/cli.js', 'source_file'],
        ['src/index.js', 'source_file'],
      ],
    );
    assert.equal(byPath.has('scripts/unrelated.js'), false, 'files matching no rule are not collected');
    assert.equal(byPath.has('package-lock.json'), false);

    const readme = getRecord(db, byPath.get('README.md')!.recordId)!;
    assert.equal(readme.content, '# Synthetic app\r\n\r\nRequires Node.js 20.\r\n', 'line endings are preserved');
    assert.equal(readme.contentDigest, sha256(readme.content), 'digest equals an independent SHA-256');
    assert.equal(readme.author, null);
    assert.equal(readme.integrity, 'verified');
    assert.equal(readme.repositoryId, 'github:4242');
    assert.equal(readme.snapshotSha, github.headSha());
  });

  it('records the oversized lockfile as a visible omission with its size and blob SHA', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub());
    const lock = view.omissions.find((o) => o.path === 'package-lock.json');
    assert.equal(lock?.reason, 'too_large');
    assert.ok((lock?.size ?? 0) > 100 * 1024);
    assert.match(lock?.gitBlobSha ?? '', /^[0-9a-f]{40}$/);
    assert.equal(view.omissionCounts['too_large'], 1);
  });

  it('counts requests: six metadata requests, one per fetched file, then runs, pull requests and issues', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const view = await runImport(db, github);
    assert.equal(github.blobRequests.length, 8);
    // No run completed with success on the chain, so no job details were requested.
    assert.equal(github.requests.length, 17);
    assert.equal(view.requestsUsed, 17);
    assert.deepEqual(github.requests.slice(14).map((r) => r.split('?')[0]!.split('/').slice(4).join('/')), ['actions/runs', 'pulls', 'issues']);
  });

  it('marks every collection as not suitable for repair and the database refuses anything else', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub());
    assert.equal(view.suitableForRepair, false);
    assert.match(view.suitableForRepairReason, /isolated runner/);
    assert.throws(
      () =>
        db
          .prepare(
            "INSERT INTO collections (id, repo_key, status, data_origin, collector_version, limits_json, started_at, suitable_for_repair) VALUES ('col_x', 'a/b', 'running', 'synthetic_fixture', 'v', '{}', 't', 1)",
          )
          .run(),
      /CHECK constraint failed/,
    );
  });

  it('rejects a private repository without storing content', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ isPrivate: true })));
    assert.equal(view.status, 'failed');
    assert.equal(view.error?.code, 'repository_not_found_or_private');
    assert.equal(count(db, 'source_records'), 0);
    assert.equal(count(db, 'snapshots'), 0);
  });

  it('keeps tags and releases linked by name only', async () => {
    const db = memoryDb();
    const repo = defaultRepo({
      tags: [{ name: 'v1.0.0', commitSha: fakeSha('c-4') }],
      releases: [
        { id: 11, tagName: 'v1.0.0', name: 'One', prerelease: false, draft: false, publishedAt: '2021-01-01T00:00:00Z' },
        { id: 12, tagName: 'v9.9.9', name: 'No such tag', prerelease: true, draft: false, publishedAt: null },
        { id: 13, tagName: 'v1.0.1', name: 'Draft', prerelease: false, draft: true, publishedAt: null },
      ],
    });
    const view = await runImport(db, new SyntheticGitHub(repo));
    assert.deepEqual(view.releases.map((r) => [r.tagName, r.tagCommitSha]), [
      ['v1.0.0', fakeSha('c-4')],
      ['v9.9.9', null],
    ]);
    assert.ok(view.releases.every((r) => r.observedAt === '2026-11-22T10:00:00.000Z'));
  });

  it('flags truncation from the Link header', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(), { limits: { commits: 3, tags: 1, releases: 1 } });
    const commits = view.coverage.find((c) => c.source === 'commits')!;
    assert.equal(commits.state, 'truncated');
    assert.equal(commits.returned, 3);
    assert.equal(view.commitsInWindow, 3);
  });

  it('stores nothing from a repository whose commit list does not start at the pinned head', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    github.overrides.push((url) =>
      url.pathname.endsWith('/commits')
        ? { status: 200, headers: {}, body: JSON.stringify([{ sha: fakeSha('other'), parents: [], commit: { message: 'x' } }]), receivedAt: github.now, rateLimit: null }
        : undefined,
    );
    const view = await runImport(db, github);
    assert.equal(view.status, 'completed');
    const commits = view.coverage.find((c) => c.source === 'commits')!;
    assert.equal(commits.state, 'failed');
    assert.equal(commits.errorCode, 'invalid_response');
    assert.equal(view.commitsInWindow, 0);
  });

  it('exposes no fields beyond the schema: recorded projection and stored rows contain no emails', async () => {
    const db = memoryDb();
    await runImport(db, new SyntheticGitHub());
    const everything = JSON.stringify(
      ['commits', 'collections', 'source_records', 'collection_tags', 'collection_releases'].map((t) => db.prepare(`SELECT * FROM ${t}`).all()),
    );
    assert.equal(everything.includes('example.invalid'), false);
    assert.equal(everything.includes('person@'), false);
  });

  it('returns null for an unknown collection', () => {
    assert.equal(getCollection(memoryDb(), 'col_000000000000000000000000'), null);
  });
});
