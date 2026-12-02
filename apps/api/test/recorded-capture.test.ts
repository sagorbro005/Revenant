// REAL third-party data: a recorded capture of public GitHub API responses for sass/node-sass-middleware,
// taken on 2026-11-22. These tests replay it offline. They do not claim the project is broken.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { DEFAULT_FIXTURES_DIR } from '../src/cli.ts';
import { getCollection, getRecord, listCollectionRecords, toGateRecords } from '../src/db/store.ts';
import { RecordedTransport } from '../src/github/recorded.ts';
import { contentCounts, fixedSource, makeService, memoryDb } from './support/helpers.ts';

const DIR = join(DEFAULT_FIXTURES_DIR, 'node-sass-middleware');
const PINNED_SHA = 'f6c19edc966b73805c16755aabd201eef4fcc377';
// Fingerprints observed on 2026-11-22 for the live capture, an offline replay and a live re-import. All three agreed.
// The content fingerprint is the one recorded under ingest/1. ingest/2 adds CI runs, pull requests and issues to the
// observation fingerprint (empty here: they are not in this capture), so observation and outcome changed with the collector version.
// ingest/3 (2026-12-01) adds framework source conventions to stage 2. This tree has no matching paths, so content and
// observation are unchanged; only the outcome fingerprint changed, because it includes the collector version.
// ingest/4 (2026-12-01) adds root Python manifests and sources. Again no matching paths: only the outcome changed.
const EXPECTED = {
  content: 'a89676338545cad2a947d059dbcc995e5ddce859030143eb47c6ae6b80858147',
  observation: '43c8f7a5a1fff94b3810d4dfd5209843ca483cb46f2b70a0845b04d59afd2e1a',
  outcome: 'ff6646a59e03ffce6efa7523a77314d711839f86c349e8ea6e294f387391ec84',
};

async function replayOnce(db: ReturnType<typeof memoryDb>) {
  const replay = RecordedTransport.fromDirectory(DIR);
  const service = makeService(db, fixedSource(replay, replay.replaySource));
  const started = service.start('sass', 'node-sass-middleware');
  await service.idle();
  return getCollection(db, started.collectionId)!;
}

describe('Recorded capture of sass/node-sass-middleware (real data, replayed offline)', () => {
  it('replays with no network access and reproduces the captured facts and fingerprints', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => {
      throw new Error('network access attempted during a replay');
    }) as typeof fetch;
    try {
      const view = await replayOnce(memoryDb());
      assert.equal(view.status, 'completed', JSON.stringify(view.error));
      assert.equal(view.dataOrigin, 'recorded_github');
      assert.match(view.replaySource ?? '', /^node-sass-middleware@[0-9a-f]{16}$/);
      assert.equal(view.capturedAt, '2026-11-22T15:10:46.407Z');
      assert.equal(view.pinnedSha, PINNED_SHA);
      assert.equal(view.repository?.providerId, 'github:18288647');
      assert.equal(view.repository?.fullName, 'sass/node-sass-middleware');
      assert.equal(view.repository?.archived, true);
      assert.equal(view.repository?.licenseSpdx, 'MIT');
      assert.deepEqual(view.fingerprints, EXPECTED);
      // 12 captured requests, plus three history requests that the capture does not contain (runs, pulls, issues).
      assert.equal(view.requestsUsed, 15);
      assert.equal(view.rateLimitObserved, null);
      assert.equal(view.suitableForRepair, false);
      assert.equal(view.completeness, 'partial');
      assert.deepEqual(view.omissions, []);
      assert.deepEqual(view.coverage.map((c) => [c.source, c.state, c.returned]), [
        ['repository', 'complete', 1],
        ['commits', 'truncated', 100],
        ['tags', 'complete', 20],
        ['releases', 'complete', 16],
        ['files', 'complete', 6],
        ['ci_runs', 'not_collected', null],
        ['ci_jobs', 'not_collected', null],
        ['pull_requests', 'not_collected', null],
        ['issues', 'not_collected', null],
      ]);
      // HB-1.6: a capture made before milestone 2 has no responses for the new endpoints. They are "not in this capture", never failed.
      for (const c of view.coverage.filter((x) => ['ci_runs', 'ci_jobs', 'pull_requests', 'issues'].includes(x.source))) {
        assert.match(c.note, /^Not in this capture/);
        assert.equal(c.errorCode, 'not_recorded');
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('stores the six selected files, picks the entry point from the validated package.json, and leaves authors null', async () => {
    const db = memoryDb();
    const view = await replayOnce(db);
    const records = listCollectionRecords(db, view.id);
    assert.deepEqual(records.map((r) => [r.path, r.kind]), [
      ['package.json', 'manifest'],
      ['.github/workflows/ci.yml', 'ci_config'],
      ['.github/workflows/publish.yml', 'ci_config'],
      ['README.md', 'documentation'],
      ['LICENSE', 'license'],
      ['middleware.js', 'source_file'],
    ]);
    assert.equal(records.at(-1)?.selectionRule, 'package.json main or bin');
    for (const r of records) assert.equal(getRecord(db, r.recordId)?.integrity, 'verified', r.path);
    const gate = toGateRecords(db, view.id);
    assert.deepEqual(gate.map((r) => r.kind), ['manifest', 'ci_config', 'ci_config', 'documentation', 'source_file']);
    assert.ok(gate.every((r) => r.author === null));
  });

  it('a second replay keeps the same fingerprints and adds no content rows', async () => {
    const db = memoryDb();
    const first = await replayOnce(db);
    const counts = contentCounts(db);
    assert.deepEqual(counts, { repositories: 1, snapshots: 1, commits: 100, commit_parents: 124, source_records: 6 });
    const second = await replayOnce(db);
    assert.notEqual(first.id, second.id);
    assert.deepEqual(second.fingerprints, first.fingerprints);
    assert.deepEqual(contentCounts(db), counts);
    assert.equal(second.requestsUsed, 9, 'stored blobs are reused after re-hashing, so only the six metadata requests (and three history requests not in the capture) are made');
  });

  it('keeps the commit window truncated: the oldest collected commit has a parent outside the window', async () => {
    const db = memoryDb();
    const view = await replayOnce(db);
    const outside = db
      .prepare('SELECT COUNT(*) AS n FROM collection_commit_parents WHERE collection_id = ? AND parent_in_window = 0')
      .get(view.id) as { n: number };
    assert.ok(outside.n >= 1);
  });

  it('ATTRIBUTION.md reproduces the captured LICENSE text exactly', async () => {
    const db = memoryDb();
    const view = await replayOnce(db);
    const license = listCollectionRecords(db, view.id).find((r) => r.path === 'LICENSE')!;
    const text = getRecord(db, license.recordId)!.content;
    const attribution = readFileSync(join(DIR, 'ATTRIBUTION.md'), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(attribution.includes(text), 'the license text in ATTRIBUTION.md differs from the captured file');
    assert.match(text, /Permission is hereby granted, free of charge/);
    assert.ok(attribution.includes(PINNED_SHA));
    assert.match(attribution, /not evidence that the project is broken/);
  });

  it('contains no author emails, logins or avatar URLs, and no response headers other than Link', () => {
    const allowedKeys = ['body', 'capturedRateLimit', 'key', 'link', 'receivedAt', 'status'];
    let text = '';
    for (const file of readdirSync(join(DIR, 'responses'))) {
      const raw = readFileSync(join(DIR, 'responses', file), 'utf8');
      text += raw;
      assert.deepEqual(Object.keys(JSON.parse(raw) as object).sort(), allowedKeys, file);
    }
    const emails = [...new Set(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g) ?? [])];
    assert.deepEqual(emails, ['support@github.com'], 'only GitHub public address inside Dependabot commit messages');
    for (const banned of ['avatar_url', 'gravatar', '"login"', '"email"', '"node_id"', '"html_url"']) assert.equal(text.includes(banned), false, banned);
  });

  it('records that captured rate-limit headers are provenance only', () => {
    const manifest = JSON.parse(readFileSync(join(DIR, 'manifest.json'), 'utf8')) as { projection: string; license: { spdx: string } };
    assert.match(manifest.projection, /never replayed as current limits/);
    assert.equal(manifest.license.spdx, 'MIT');
    const withLimit = readdirSync(join(DIR, 'responses')).filter(
      (f) => (JSON.parse(readFileSync(join(DIR, 'responses', f), 'utf8')) as { capturedRateLimit: unknown }).capturedRateLimit !== null,
    );
    assert.ok(withLimit.length > 0, 'the capture preserved the live limit headers as provenance');
  });
});
