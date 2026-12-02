// Recorded capture of sass/node-sass-middleware made on 2026-11-29 with collector ingest/2 (milestone 2).
// Real third-party data, replayed offline. See fixtures/github-recorded/node-sass-middleware-m2/ATTRIBUTION.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { FindingsResponseSchema, HistoryResponseSchema } from '@revenant/contracts';
import { RecordedTransport } from '../src/github/recorded.ts';
import { getCollection, getRecord, listCollectionRecords } from '../src/db/store.ts';
import type { Db } from '../src/db/open.ts';
import { collectionFindings } from '../src/findings.ts';
import { collectionHistory } from '../src/history-view.ts';
import { count, fixedSource, makeService, memoryDb } from './support/helpers.ts';

const DIR = join(import.meta.dirname, '../../../fixtures/github-recorded/node-sass-middleware-m2');
const PINNED_SHA = 'f6c19edc966b73805c16755aabd201eef4fcc377';

async function replayOnce(db: Db) {
  const replay = RecordedTransport.fromDirectory(DIR);
  const service = makeService(db, fixedSource(replay, replay.replaySource));
  const started = service.start('sass', 'node-sass-middleware');
  await service.idle();
  return getCollection(db, started.collectionId)!;
}

describe('Recorded capture node-sass-middleware-m2 (real data captured with ingest/2, replayed offline)', () => {
  it('replays all 15 captured requests without the network and reproduces the captured coverage', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error('network access attempted during a replay');
    }) as typeof fetch;
    try {
      const view = await replayOnce(memoryDb());
      assert.equal(view.status, 'completed', JSON.stringify(view.error));
      assert.equal(view.dataOrigin, 'recorded_github');
      assert.match(view.replaySource ?? '', /^node-sass-middleware-m2@[0-9a-f]{16}$/);
      assert.equal(view.collectorVersion, 'ingest/4', 'captured with ingest/2, replayed by the current collector');
      assert.equal(view.pinnedSha, PINNED_SHA);
      assert.equal(view.requestsUsed, 15);
      assert.equal(view.rateLimitObserved, null);
      assert.equal(view.fingerprints?.content, 'a89676338545cad2a947d059dbcc995e5ddce859030143eb47c6ae6b80858147', 'same repository content as the ingest/1 capture');
      assert.deepEqual(view.coverage.map((c) => [c.source, c.state, c.returned]), [
        ['repository', 'complete', 1],
        ['commits', 'truncated', 100],
        ['tags', 'complete', 20],
        ['releases', 'complete', 16],
        ['files', 'complete', 6],
        ['ci_runs', 'complete', 0],
        ['ci_jobs', 'complete', 0],
        ['pull_requests', 'truncated', 50],
        ['issues', 'truncated', 26],
      ]);
      assert.match(view.coverage.find((c) => c.source === 'ci_runs')!.note, /GitHub reported 0/);
      assert.match(view.coverage.find((c) => c.source === 'issues')!.note, /24 pull requests in the same list were not stored as issues/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('reports last known good as a bounded NO EVIDENCE: no runs were listed, and the window is truncated', async () => {
    const db = memoryDb();
    const view = await replayOnce(db);
    const r = collectionFindings(db, view.id);
    assert.equal(r.kind, 'ok');
    if (r.kind !== 'ok') return;
    const f = FindingsResponseSchema.parse(r.body);
    assert.equal(f.lastKnownGood.status, 'NO EVIDENCE');
    if (f.lastKnownGood.status !== 'NO EVIDENCE') return;
    const h = f.lastKnownGood.searched.history!;
    assert.equal(h.head, PINNED_SHA);
    assert.equal(h.runsCollected, 0);
    assert.equal(h.stop, 'window_boundary');
    assert.ok(h.chainLength > 0 && h.chainLength <= 100);
    assert.equal(f.lastKnownGood.searched.coverage.partial, true, 'the commit window is truncated, so coverage is partial');
    assert.equal(count(db, 'collection_ci_runs'), 0);
    // The milestone 1 findings are the same as for the ingest/1 capture (test/findings.test.ts), and no adapter drift is inferred.
    assert.deepEqual(f.findings.map((x) => [x.status, x.kind]), [['STATED', 'module_import'], ['NO EVIDENCE', 'selection_rationale']]);
  });

  it('links merged pull requests only through merge commits in the window, and serves a valid history', async () => {
    const db = memoryDb();
    const view = await replayOnce(db);
    const merged = db.prepare('SELECT COUNT(*) AS n FROM collection_pull_requests WHERE collection_id = ? AND merged_at IS NOT NULL').get(view.id) as { n: number };
    assert.equal(merged.n, 36);
    const linked = (db.prepare('SELECT COUNT(*) AS n FROM collection_pr_links WHERE collection_id = ?').get(view.id) as { n: number }).n;
    const unmergedLinked = db
      .prepare('SELECT COUNT(*) AS n FROM collection_pr_links l JOIN collection_pull_requests p ON p.collection_id = l.collection_id AND p.number = l.number WHERE l.collection_id = ? AND p.merged_at IS NULL')
      .get(view.id) as { n: number };
    assert.equal(unmergedLinked.n, 0);
    assert.ok(linked <= merged.n);
    const h = collectionHistory(db, view.id);
    assert.equal(h.kind, 'ok');
    if (h.kind !== 'ok') return;
    const body = HistoryResponseSchema.parse(h.body);
    assert.equal(body.counts.mergedPullRequestsInWindow, linked);
    assert.equal(body.chain[0]!.sha, PINNED_SHA);
    assert.equal(body.chain.length + body.otherCommits.length, 100);
    const links = [...body.chain, ...body.otherCommits].flatMap((c) => c.pullRequests);
    assert.equal(links.filter((p) => p.via === 'merge_commit').length, linked);
    assert.equal(links.filter((p) => p.via === 'head').length, body.counts.pullRequestHeadsInWindow);
    const heads = (db.prepare('SELECT COUNT(*) AS n FROM collection_pull_requests p WHERE p.collection_id = ? AND p.head_sha IN (SELECT sha FROM collection_commits c WHERE c.collection_id = p.collection_id)').get(view.id) as { n: number }).n;
    assert.equal(body.counts.pullRequestHeadsInWindow, heads);
  });

  it('stores no logins, emails, bodies or actors from the new endpoints', () => {
    const files = ['013', '014', '015'].map((n) => readFileSync(join(DIR, 'responses', `${n}.json`), 'utf8'));
    for (const text of files) {
      const body = JSON.stringify((JSON.parse(text) as { body: unknown }).body);
      for (const forbidden of ['"login"', '"email"', '"avatar_url"', '"body"', '"user"', '"actor"', '"head_commit"', '"labels"', '"assignees"']) {
        assert.equal(body.includes(forbidden), false, forbidden);
      }
    }
  });

  it('ATTRIBUTION.md reproduces the captured LICENSE text exactly and states the request count', async () => {
    const db = memoryDb();
    const view = await replayOnce(db);
    const license = listCollectionRecords(db, view.id).find((r) => r.path === 'LICENSE')!;
    const text = getRecord(db, license.recordId)!.content.replace(/\r\n/g, '\n');
    const attribution = readFileSync(join(DIR, 'ATTRIBUTION.md'), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(attribution.includes(text.trimEnd()), 'the license text in ATTRIBUTION.md differs from the captured file');
    assert.match(attribution, /\| Requests \| 15 GET requests in total/);
  });
});
