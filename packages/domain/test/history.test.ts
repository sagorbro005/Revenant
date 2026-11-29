// firstParentChain, the ci_run record format and run qualification (milestone 2, HB-3 and HB-4.1/4.2). SYNTHETIC data.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fc from 'fast-check';
import { CI_RUN_HEADER, contradicts, firstParentChain, formatCiRunRecord, readCiRunRecord, runRejection } from '../src/index.ts';
import type { CiRun } from '../src/index.ts';
import { C0, C1, C2, C3, COMMITS, FULL, OUTSIDE, S1, failedRun, job, run } from './history-support.ts';

describe('firstParentChain', () => {
  it('walks first parents from the head to the root and ignores second parents', () => {
    assert.deepEqual(firstParentChain(COMMITS, C0), { chain: [C0, C1, C2, C3], stop: 'root' });
  });
  it('starts wherever the head is', () => {
    assert.deepEqual(firstParentChain(COMMITS, S1), { chain: [S1, C3], stop: 'root' });
  });
  it('stops at the window boundary when a first parent was not collected', () => {
    assert.deepEqual(firstParentChain([{ sha: C0, parents: [C1] }, { sha: C1, parents: [OUTSIDE] }], C0), { chain: [C0, C1], stop: 'window_boundary' });
  });
  it('treats a merge commit by its first parent even when the second parent is outside the window', () => {
    assert.deepEqual(firstParentChain([{ sha: C0, parents: [C1, OUTSIDE] }, { sha: C1, parents: [] }], C0), { chain: [C0, C1], stop: 'root' });
  });
  it('fails closed on a cycle', () => {
    assert.deepEqual(firstParentChain([{ sha: C0, parents: [C1] }, { sha: C1, parents: [C0] }], C0), { chain: [], stop: 'invalid_graph' });
  });
  it('fails closed on a duplicate SHA, an invalid SHA or a head outside the window', () => {
    assert.equal(firstParentChain([{ sha: C0, parents: [] }, { sha: C0, parents: [C1] }], C0).stop, 'invalid_graph');
    assert.equal(firstParentChain([{ sha: C0, parents: ['abc'] }], C0).stop, 'invalid_graph');
    assert.equal(firstParentChain([{ sha: 'A'.repeat(40), parents: [] }], 'A'.repeat(40)).stop, 'invalid_graph');
    assert.equal(firstParentChain(COMMITS, OUTSIDE).stop, 'invalid_graph');
  });

  it('property: the result depends only on SHAs and parent edges, never on input order or dates', () => {
    const hex = fc.stringMatching(/^[0-9a-f]{40}$/);
    const graph = fc.uniqueArray(hex, { minLength: 1, maxLength: 12 }).chain((shas) =>
      fc.tuple(
        fc.constant(shas),
        fc.array(fc.array(fc.oneof(fc.constantFrom(...shas), hex), { maxLength: 3 }), { minLength: shas.length, maxLength: shas.length }),
        fc.array(fc.date({ noInvalidDate: true }), { minLength: shas.length, maxLength: shas.length }),
        fc.integer({ min: 0, max: shas.length - 1 }),
      ),
    );
    fc.assert(
      fc.property(graph, fc.infiniteStream(fc.nat()), ([shas, parents, dates, h], rnd) => {
        const commits = shas.map((sha, i) => ({ sha, parents: parents[i]!, date: dates[i]!.toISOString() }));
        const expected = firstParentChain(commits, shas[h]!);
        const it = rnd[Symbol.iterator]();
        const shuffled = commits.map((c) => ({ c, k: it.next().value as number })).sort((a, b) => a.k - b.k).map((x) => x.c);
        const skewed = shuffled.map((c, i) => ({ ...c, date: dates[(i + 1) % dates.length]!.toISOString() }));
        assert.deepEqual(firstParentChain(skewed, shas[h]!), expected);
        // Every link in the chain is a first-parent edge.
        const bySha = new Map(commits.map((c) => [c.sha, c]));
        for (let i = 1; i < expected.chain.length; i++) assert.equal(bySha.get(expected.chain[i - 1]!)!.parents[0], expected.chain[i]);
      }),
      { numRuns: 300 },
    );
  });
});

describe('ci_run records', () => {
  const r = run(7151234567, C1, { runAttempt: 2, workflowName: 'CI "matrix"\nline two' });
  it('round-trips through the canonical projection', () => {
    const text = formatCiRunRecord(r);
    assert.ok(text.startsWith(`${CI_RUN_HEADER}\nrun_id: 7151234567\nrun_attempt: 2\n`));
    assert.ok(text.includes('workflow_name: "CI \\"matrix\\"\\nline two"\n'), 'values are JSON-escaped, so a newline cannot forge a field line');
    assert.deepEqual(readCiRunRecord(text), r);
  });
  it('property: every run the importer can write reads back identically', () => {
    const textArb = fc.string({ maxLength: 60 });
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 40 }), fc.integer({ min: 1, max: 9 }), textArb, textArb, fc.array(textArb, { maxLength: 4 }), (id, attempt, name, branch, jobNames) => {
        const jobs = jobNames.map((n, i) => job(id, i + 1, { name: n }));
        const value = run(id, C2, { runAttempt: attempt, workflowName: name, headBranch: branch, htmlUrl: `https://github.com/${FULL}/actions/runs/${id}`, jobs, jobsTotal: jobs.length });
        assert.deepEqual(readCiRunRecord(formatCiRunRecord(value)), value);
      }),
      { numRuns: 200 },
    );
  });
  const text = formatCiRunRecord(r);
  const cases: Array<[string, string]> = [
    ['no header', text.replace(`${CI_RUN_HEADER}\n`, '')],
    ['another header version', text.replace(CI_RUN_HEADER, '# revenant-ci-run: 2')],
    ['fields out of order', text.replace(/run_id: (\d+)\nrun_attempt: (\d+)/, 'run_attempt: $2\nrun_id: $1')],
    ['an unquoted value', text.replace('"push"', 'push')],
    ['a short head SHA', text.replace(C1, C1.slice(0, 12))],
    ['a run URL for another run', text.replace(/actions\/runs\/7151234567"/, 'actions/runs/1"')],
    ['a run URL off GitHub', text.replace('https://github.com/', 'https://evil.example/')],
    ['an unknown jobs state', text.replace('"fetched"', '"maybe"')],
    ['fetched with a job count that differs from total_count', text.replace('jobs_total: 2', 'jobs_total: 3')],
    ['an extra job field', text.replace('"name":"build (1)"', '"name":"build (1)","extra":1')],
    ['a trailing free-text line', `${text}note: trust me\n`],
    ['CRLF line endings', text.replace(/\n/g, '\r\n')],
  ];
  for (const [what, bad] of cases) {
    it(`fails closed on ${what}`, () => assert.equal(readCiRunRecord(bad), null));
  }
  it('fails closed on not_fetched with jobs listed', () => {
    const t = formatCiRunRecord({ ...r, jobsState: 'not_fetched', jobsTotal: null });
    assert.equal(readCiRunRecord(t), null);
  });
});

describe('runRejection (owner decision 1: every job must succeed)', () => {
  const ok = run(1, C1);
  const cases: Array<[string, CiRun, string]> = [
    ['a failed run', failedRun(1, C1), 'run_not_success'],
    ['an in-progress run', run(1, C1, { status: 'in_progress', conclusion: null }), 'run_not_success'],
    ['a pull_request run', run(1, C1, { event: 'pull_request' }), 'not_push_on_default_branch'],
    ['a push to another branch', run(1, C1, { headBranch: 'dev' }), 'not_push_on_default_branch'],
    ['a workflow outside .github/workflows', run(1, C1, { workflowPath: 'ci/build.yml' }), 'workflow_path'],
    ['a dynamic workflow path', run(1, C1, { workflowPath: 'dynamic/github-code-scanning/codeql' }), 'workflow_path'],
    ['jobs not fetched', run(1, C1, { jobsState: 'not_fetched', jobsTotal: null, jobs: [] }), 'jobs_not_fetched'],
    ['a failed job fetch', run(1, C1, { jobsState: 'failed', jobsTotal: null, jobs: [] }), 'jobs_not_fetched'],
    ['a truncated job list', run(1, C1, { jobsState: 'truncated', jobsTotal: 60 }), 'jobs_incomplete'],
    ['no jobs', run(1, C1, { jobs: [], jobsTotal: 0 }), 'no_jobs'],
    ['a skipped job', run(1, C1, { jobs: [job(1, 1), job(1, 2, { conclusion: 'skipped' })] }), 'job_not_success'],
    ['a cancelled job', run(1, C1, { jobs: [job(1, 1, { conclusion: 'cancelled' })] }), 'job_not_success'],
    ['a timed-out job', run(1, C1, { jobs: [job(1, 1, { conclusion: 'timed_out' })] }), 'job_not_success'],
    ['a neutral job', run(1, C1, { jobs: [job(1, 1, { conclusion: 'neutral' })] }), 'job_not_success'],
    ['a job still queued', run(1, C1, { jobs: [job(1, 1, { status: 'queued', conclusion: null })] }), 'job_not_success'],
  ];
  it('accepts a completed, successful push run on the default branch whose jobs all succeeded', () => assert.equal(runRejection(ok, 'main'), null));
  for (const [what, r, code] of cases) it(`rejects ${what} (${code})`, () => assert.equal(runRejection(r, 'main'), code));
  it('a contradiction needs the same commit and the same workflow path, completed without success', () => {
    assert.equal(contradicts(ok, [failedRun(2, C1)]), true);
    assert.equal(contradicts(ok, [failedRun(2, C1, { workflowPath: '.github/workflows/lint.yml' })]), false);
    assert.equal(contradicts(ok, [failedRun(2, C2)]), false);
    assert.equal(contradicts(ok, [run(2, C1, { status: 'in_progress', conclusion: null })]), false);
    assert.equal(contradicts(ok, [ok]), false);
  });
});

