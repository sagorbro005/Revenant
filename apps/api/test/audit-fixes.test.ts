// Regressions for the prompt-lab audit (November 30) and the session 24 review. All repositories are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FindingsResponseSchema, HistoryResponseSchema } from '@revenant/contracts';
import { collectionFindings } from '../src/findings.ts';
import { collectionHistory } from '../src/history-view.ts';
import { count, memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub, defaultRepo, fakeSha, linearCommits } from './support/synthetic-github.ts';

/** Shaped like sagorbro005/prompt-lab: a Next.js frontend and a Python backend in subfolders, no root package.json, no CI. */
const MONOREPO = [
  { path: 'README.md', content: '# Prompt lab\n\n- Python 3.9+\n- Node.js 18+\n' },
  { path: 'LICENSE', content: 'Synthetic license text.\n' },
  { path: '.gitignore', content: 'node_modules\n' },
  { path: 'frontend/package.json', content: '{"name":"frontend","dependencies":{"next":"16.0.0"}}\n' },
  { path: 'frontend/tsconfig.json', content: '{}\n' },
  { path: 'frontend/app/page.tsx', content: 'export default function Page() { return null; }\n' },
  { path: 'backend/requirements.txt', content: 'fastapi\n' },
  { path: 'backend/main.py', content: 'print("synthetic")\n' },
  { path: 'frontend/node_modules/x/package.json', content: '{}\n' },
];

describe('No root package.json (prompt-lab layout, SYNTHETIC)', () => {
  it('records no invented package.json omission, keeps files complete, and names what was not analyzed', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: MONOREPO })));
    assert.equal(view.status, 'completed');
    assert.deepEqual(view.omissions, [], 'nothing was omitted: the repository has no root package.json');
    const files = view.coverage.find((c) => c.source === 'files')!;
    assert.equal(files.state, 'complete');
    assert.equal(files.returned, 2, 'README.md and LICENSE, the only root files the rules select');
    assert.match(files.note, /No root package\.json in the tree, so the entry-point stage did not apply/);
    assert.match(files.note, /Not analyzed \(outside the root Node\.js and Python scope\): backend\/requirements\.txt, frontend\/package\.json\./);
    assert.doesNotMatch(files.note, /node_modules/, 'vendored manifests are not listed');
    assert.match(files.note, /REVENANT analyzes root Node\.js\/TypeScript files, root Python files \(requirements\.txt, pyproject\.toml and top-level modules\) and \.github\/workflows\/ only\. It did not analyze nested subfolder packages or other ecosystems\./);

    const r = collectionFindings(db, view.id);
    assert.equal(r.kind, 'ok');
    if (r.kind !== 'ok') return;
    const f = FindingsResponseSchema.parse(r.body);
    assert.deepEqual(f.findings, [], 'no Node claim is invented');
    assert.ok(
      f.notes.includes('REVENANT analyzes root Node.js/TypeScript files, root Python files (requirements.txt, pyproject.toml and top-level modules) and .github/workflows/ only. It did not analyze nested subfolder packages or other ecosystems. No root package.json was found in the tree. Detected but not analyzed: backend/requirements.txt, frontend/package.json.'),
      JSON.stringify(f.notes),
    );
    assert.equal(f.lastKnownGood.status, 'NO EVIDENCE');
  });
  it('a root package.json that is too large is still reported as omitted with entrypoints_unavailable', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(), { limits: { fileBytes: 100 } });
    assert.ok(view.omissions.some((o) => o.path === 'package.json' && o.reason === 'entrypoints_unavailable' && o.gitBlobSha !== null));
  });
  it('a root Node project with a nested package still discloses the nested manifest, without a "no root package.json" note', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    github.repo.files.push({ path: 'packages/inner/package.json', content: '{"name":"inner"}\n' });
    const view = await runImport(db, github);
    const note = view.coverage.find((c) => c.source === 'files')!.note;
    assert.doesNotMatch(note, /No root package\.json/);
    assert.match(note, /Not analyzed \(outside the root Node\.js and Python scope\): packages\/inner\/package\.json\./);
    const r = collectionFindings(db, view.id);
    assert.ok(r.kind === 'ok' && r.body.notes.some((n) => n.endsWith('Detected but not analyzed: packages/inner/package.json.')));
  });
});

describe('Pull request and issue URLs must belong to the repository', () => {
  it('drops a PR or issue whose html_url points elsewhere and marks coverage partial', async () => {
    const db = memoryDb();
    const head = linearCommits(3);
    const view = await runImport(
      db,
      new SyntheticGitHub(
        defaultRepo({
          commits: head,
          pulls: [
            { number: 1, title: 'ok', state: 'open', mergedAt: null, mergeCommitSha: null, headSha: head[0]!.sha },
            { number: 2, title: 'evil', state: 'open', mergedAt: null, mergeCommitSha: null, headSha: head[0]!.sha, htmlUrl: 'https://evil.example/pull/2' },
            { number: 3, title: 'javascript', state: 'open', mergedAt: null, mergeCommitSha: null, headSha: head[0]!.sha, htmlUrl: 'javascript:alert(1)' },
          ],
          issues: [
            { number: 10, title: 'ok', state: 'open' },
            { number: 11, title: 'other repo', state: 'open', htmlUrl: 'https://github.com/someone/else/issues/11' },
          ],
        }),
      ),
    );
    assert.equal(count(db, 'collection_pull_requests'), 1);
    assert.equal(count(db, 'collection_issues'), 1);
    const pr = view.coverage.find((c) => c.source === 'pull_requests')!;
    const is = view.coverage.find((c) => c.source === 'issues')!;
    assert.equal(pr.state, 'partial');
    assert.match(pr.note, /2 pull requests with an unexpected URL were not stored/);
    assert.equal(is.state, 'partial');
    assert.match(is.note, /1 issue with an unexpected URL was not stored/);
  });
});

describe('PR head links (HB-2.1)', () => {
  it('links an open PR by its head commit, labelled "head", and never by its test-merge SHA', async () => {
    const db = memoryDb();
    const c = linearCommits(4);
    const view = await runImport(
      db,
      new SyntheticGitHub(
        defaultRepo({
          commits: c,
          pulls: [
            // Open PR whose head is the pinned commit (exactly the prompt-lab case) and whose test merge SHA is also in the window.
            { number: 1, title: 'Add MIT License', state: 'open', mergedAt: null, mergeCommitSha: c[2]!.sha, headSha: c[0]!.sha },
            // Merged PR: linked by merge commit; its head is outside the window, so no head link.
            { number: 2, title: 'Merged', state: 'closed', mergedAt: '2021-01-01T00:00:00Z', mergeCommitSha: c[1]!.sha, headSha: fakeSha('outside') },
          ],
        }),
      ),
    );
    const h = collectionHistory(db, view.id);
    assert.equal(h.kind, 'ok');
    if (h.kind !== 'ok') return;
    const body = HistoryResponseSchema.parse(h.body);
    const links = body.chain.map((x) => x.pullRequests.map((p) => `${p.number}:${p.via}`));
    assert.deepEqual(links, [['1:head'], ['2:merge_commit'], [], []]);
    assert.deepEqual(body.counts, { pullRequests: 2, mergedPullRequestsInWindow: 1, pullRequestHeadsInWindow: 1, issues: 0 });
    assert.ok(body.notes.some((n) => /"PR head" when its head commit is in this window/.test(n)));
  });
});
