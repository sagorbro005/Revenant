// Property-based tests (fast-check) for ingestion. All repositories are SYNTHETIC (SyntheticGitHub, in memory).
// Invariant 2: re-importing the same repository records is idempotent: content rows do not grow, the three
//              fingerprints and the published findings are identical. (Each import is still its own collection row,
//              by design D9 in docs/roadmap.md; that row is asserted, not hidden.)
//              Milestone 2: CI runs (with job details), pull requests and issues are part of each import; the ci_run
//              records, their record IDs and the last_known_good result are identical too.
// Invariant 3: commit-graph ordering and parent edges are deterministic. Window positions follow the API's order,
//              never commit dates (dates are skewed at random); parent edges, their ordinals, parent-in-window flags
//              and the content fingerprint do not depend on the order of commits after the pinned head.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import { getCollection, getCommitParents, listCollectionRecords } from '../src/db/store.ts';
import type { Db } from '../src/db/open.ts';
import { collectionFindings } from '../src/findings.ts';
import { contentCounts, count, memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub, defaultFiles, defaultRepo, fakeSha, syntheticRun } from './support/synthetic-github.ts';
import type { SyntheticCommit, SyntheticFile, SyntheticIssue, SyntheticPull, SyntheticRun } from './support/synthetic-github.ts';
import { toCiRunRecords } from '../src/db/store.ts';

const RUNS = 25;
const MIN_DATE = Date.parse('1999-01-01T00:00:00Z');
const MAX_DATE = Date.parse('2030-01-01T00:00:00Z');
const isoSeconds = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * A random commit graph, newest first (index 0 is the head). Each commit's parents are older commits in the window
 * (0 to 2, so merges occur) and sometimes a commit outside the window. Dates are independent random values, so they
 * are skewed relative to the graph order.
 */
const graphArb = fc.integer({ min: 2, max: 14 }).chain((n) =>
  fc
    .tuple(
      fc.string({ minLength: 1, maxLength: 6 }),
      fc.array(fc.tuple(fc.subarray([...Array(n).keys()], { maxLength: 2 }), fc.boolean(), fc.integer({ min: MIN_DATE, max: MAX_DATE })), { minLength: n, maxLength: n }),
    )
    .map(([seed, rows]): SyntheticCommit[] => {
      const shas = Array.from({ length: n }, (_, i) => fakeSha(`${seed}-${i}`));
      return rows.map(([parentIdx, external, date], i) => ({
        sha: shas[i]!,
        parents: [...parentIdx.filter((p) => p > i).map((p) => shas[p]!), ...(external ? [fakeSha(`${seed}-outside-${i}`)] : [])],
        message: `Synthetic commit ${i}`,
        authorName: 'Synthetic Author',
        date: isoSeconds(date),
      }));
    }),
);

/** The same commits in another order: the head stays first (the API starts at the pinned commit), the rest shuffled. */
const withPermutedTail = (commits: SyntheticCommit[]) =>
  fc.shuffledSubarray(commits.slice(1), { minLength: commits.length - 1, maxLength: commits.length - 1 }).map((tail) => [commits[0]!, ...tail]);

const windowOrder = (db: Db, id: string): string[] =>
  (db.prepare('SELECT sha FROM collection_commits WHERE collection_id = ? ORDER BY position').all(id) as Array<{ sha: string }>).map((r) => r.sha);

async function importGraph(commits: SyntheticCommit[], files?: SyntheticFile[]) {
  const db = memoryDb();
  const github = new SyntheticGitHub(defaultRepo({ commits, ...(files === undefined ? {} : { files }) }));
  const view = await runImport(db, github);
  return { db, github, view };
}

describe('Property 3: commit graph ordering and parent edges are deterministic', () => {
  it('positions follow the API order regardless of skewed dates; edges, ordinals and in-window flags match the input graph', async () => {
    await fc.assert(
      fc.asyncProperty(graphArb, async (commits) => {
        const { db, view } = await importGraph(commits);
        assert.equal(view.status, 'completed');
        assert.deepEqual(windowOrder(db, view.id), commits.map((c) => c.sha), 'stored order is the API order, not a date order');
        const inWindow = new Set(commits.map((c) => c.sha));
        const expected = commits
          .flatMap((c) => c.parents.map((p, ordinal) => ({ sha: c.sha, ordinal, parentSha: p, parentInWindow: inWindow.has(p) })))
          .sort((a, b) => (a.sha < b.sha ? -1 : a.sha > b.sha ? 1 : a.ordinal - b.ordinal));
        assert.deepEqual(getCommitParents(db, view.id), expected);
      }),
      { numRuns: RUNS },
    );
  });

  it('permuting the commits after the head changes only window positions: edges and the content fingerprint are identical', async () => {
    await fc.assert(
      fc.asyncProperty(graphArb.chain((commits) => withPermutedTail(commits).map((permuted) => [commits, permuted] as const)), async ([commits, permuted]) => {
        const a = await importGraph(commits);
        const b = await importGraph(permuted);
        assert.deepEqual(getCommitParents(b.db, b.view.id), getCommitParents(a.db, a.view.id));
        assert.equal(b.view.fingerprints?.content, a.view.fingerprints?.content);
        assert.deepEqual(windowOrder(b.db, b.view.id), permuted.map((c) => c.sha));
      }),
      { numRuns: RUNS },
    );
  });

  it('the same input imported twice into fresh databases gives byte-identical graph output', async () => {
    await fc.assert(
      fc.asyncProperty(graphArb, async (commits) => {
        const a = await importGraph(commits);
        const b = await importGraph(structuredClone(commits));
        assert.deepEqual(getCommitParents(b.db, b.view.id), getCommitParents(a.db, a.view.id));
        assert.deepEqual(windowOrder(b.db, b.view.id), windowOrder(a.db, a.view.id));
        assert.deepEqual(b.view.fingerprints, a.view.fingerprints);
      }),
      { numRuns: RUNS },
    );
  });
});

/** A random subset of the default synthetic files, some with altered contents. */
const filesArb = fc
  .tuple(fc.subarray(defaultFiles(), { minLength: 1 }), fc.array(fc.string({ maxLength: 40 }), { maxLength: 3 }))
  .map(([files, edits]) => files.map((f, i) => (i < edits.length && typeof f.content === 'string' && f.path !== 'package.json' ? { ...f, content: `${f.content}${edits[i]}\n` } : f)));

/** Findings with this collection's ID removed (the NO EVIDENCE scope text names the collection it searched). */
const findingsWithoutId = (db: Db, id: string): string => {
  const r = collectionFindings(db, id);
  if (r.kind !== 'ok') return r.kind;
  const { collectionId: _c, coverage: _cov, ...rest } = r.body;
  return JSON.stringify(rest).split(id).join('<collection>');
};

/** Runs, pull requests and issues over a commit graph: random commits, outcomes, skipped jobs and merge SHAs. */
const historyArb = (commits: SyntheticCommit[]) =>
  fc.record({
    runs: fc.array(fc.tuple(fc.integer({ min: 0, max: commits.length - 1 }), fc.constantFrom('success', 'success', 'failure'), fc.constantFrom('success', 'success', 'skipped')), { maxLength: 6 }).map((rows): SyntheticRun[] =>
      rows.map(([i, conclusion, job], k) => syntheticRun(1000 - k, commits[i]!.sha, { conclusion, jobs: [{ id: 50000 + k * 10, name: 'build' }, { id: 50001 + k * 10, name: 'test', conclusion: job }] })),
    ),
    pulls: fc.array(fc.tuple(fc.integer({ min: 0, max: commits.length - 1 }), fc.boolean()), { maxLength: 4 }).map((rows): SyntheticPull[] =>
      rows.map(([i, merged], k) => ({ number: k + 1, title: `PR ${k}`, state: merged ? 'closed' : 'open', mergedAt: merged ? '2021-01-01T00:00:00Z' : null, mergeCommitSha: commits[i]!.sha, headSha: commits[i]!.sha })),
    ),
    issues: fc.array(fc.boolean(), { maxLength: 4 }).map((rows): SyntheticIssue[] => rows.map((isPr, k) => ({ number: 100 + k, title: `Issue ${k}`, state: 'open', isPullRequest: isPr }))),
  });

describe('Property 2: re-importing the same repository records is idempotent', () => {
  it('a second import adds no content rows, keeps all fingerprints, records and findings identical, and adds exactly one collection row', async () => {
    await fc.assert(
      fc.asyncProperty(graphArb.chain((commits) => fc.tuple(fc.constant(commits), historyArb(commits))), filesArb, async ([commits, history], files) => {
        const db = memoryDb();
        const github = new SyntheticGitHub(defaultRepo({ commits, files, ...history }));
        const first = await runImport(db, github);
        const contentAfterFirst = contentCounts(db);
        const collectionsAfterFirst = count(db, 'collections');
        const second = await runImport(db, github);
        assert.equal(first.status, 'completed');
        assert.equal(second.status, 'completed');
        assert.notEqual(second.id, first.id);
        assert.deepEqual(contentCounts(db), contentAfterFirst, 'content tables (repositories, snapshots, commits, parents, records) do not grow');
        assert.equal(count(db, 'collections'), collectionsAfterFirst + 1, 'one collection row per import run (design D9), nothing duplicated beyond it');
        assert.deepEqual(second.fingerprints, first.fingerprints);
        assert.equal(second.snapshotId, first.snapshotId);
        assert.deepEqual(listCollectionRecords(db, second.id).map((r) => [r.recordId, r.contentDigest]), listCollectionRecords(db, first.id).map((r) => [r.recordId, r.contentDigest]));
        assert.deepEqual(getCommitParents(db, second.id), getCommitParents(db, first.id));
        assert.equal(findingsWithoutId(db, second.id), findingsWithoutId(db, first.id), 'the published report is identical');
        assert.deepEqual(toCiRunRecords(db, second.id), toCiRunRecords(db, first.id), 'ci_run records and their IDs are identical');
        assert.equal(count(db, 'collection_ci_runs'), 2 * history.runs.length);
        const third = await runImport(db, github);
        assert.deepEqual(contentCounts(db), contentAfterFirst, 'and stays so on a third import');
        assert.deepEqual(third.fingerprints, first.fingerprints);
      }),
      { numRuns: RUNS },
    );
  });
});
