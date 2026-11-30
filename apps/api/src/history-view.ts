// GET /api/collections/:id/history: a view of stored observations for the project-history timeline (HB-6.2).
// No claim logic lives here. The first-parent chain comes from the shared domain function; every link is either
// a parent edge, a tag or release by commit SHA, a run by head_sha, or a merged PR through collection_pr_links.
import { firstParentChain } from '@revenant/domain';
import type { HistoryCommit, HistoryResponse } from '@revenant/contracts';
import type { Db } from './db/open.ts';
import { getCollection, getWindowCommits, historyCounts, listPullRequestHeadLinks, listPullRequestLinks, listRuns } from './db/store.ts';

const SUMMARY_CAP = 200;

export type HistoryResult = { readonly kind: 'not_found' } | { readonly kind: 'not_completed' } | { readonly kind: 'ok'; readonly body: HistoryResponse };

export function collectionHistory(db: Db, collectionId: string): HistoryResult {
  const view = getCollection(db, collectionId);
  if (view === null) return { kind: 'not_found' };
  if (view.status !== 'completed' || view.pinnedSha === null) return { kind: 'not_completed' };
  const fullName = view.repository?.fullName ?? null;
  const window = getWindowCommits(db, collectionId);
  const inWindow = new Set(window.map((c) => c.sha));
  const { chain, stop } = window.length === 0 ? { chain: [] as string[], stop: 'not_collected' as const } : firstParentChain(window, view.pinnedSha);
  const position = new Map(chain.map((sha, i) => [sha, i]));
  const runs = listRuns(db, collectionId);
  const prs = [
    ...listPullRequestLinks(db, collectionId).map((p) => ({ ...p, via: 'merge_commit' as const })),
    ...listPullRequestHeadLinks(db, collectionId).map((p) => ({ ...p, via: 'head' as const })),
  ].sort((a, b) => a.number - b.number || (a.via < b.via ? -1 : 1));

  const toView = (c: (typeof window)[number]): HistoryCommit => {
    const first = c.message.split(/\r?\n/, 1)[0] ?? '';
    return {
      sha: c.sha,
      firstParentPosition: position.get(c.sha) ?? null,
      authorDate: c.authorDate,
      summary: first.length > SUMMARY_CAP ? `${first.slice(0, SUMMARY_CAP)}…` : first,
      url: fullName === null ? null : `https://github.com/${fullName}/commit/${c.sha}`,
      parents: c.parents.map((sha) => ({ sha, inWindow: inWindow.has(sha) })),
      tags: view.tags.filter((t) => t.commitSha === c.sha).map((t) => t.name),
      releases: view.releases.filter((r) => r.tagCommitSha === c.sha).map((r) => ({ tagName: r.tagName, name: r.name, prerelease: r.prerelease })),
      runs: runs
        .filter((r) => r.headSha === c.sha)
        .map((r) => ({ runId: r.runId, attempt: r.attempt, workflowPath: r.workflowPath, workflowName: r.workflowName, event: r.event, status: r.status, conclusion: r.conclusion, jobsState: r.jobsState, url: r.url })),
      pullRequests: prs.filter((p) => p.sha === c.sha).map((p) => ({ number: p.number, title: p.title, url: p.url, via: p.via })),
    };
  };
  const bySha = new Map(window.map((c) => [c.sha, c]));
  const notes = [
    'The order is first-parent ancestry from the pinned head. Dates are shown as context only and never decide the order.',
    'Tags and releases are milestones. They do not show that a build worked.',
    'A pull request is linked to a commit in two ways only, both from GitHub metadata: "merged" when it was merged and its merge commit is in this window, and "PR head" when its head commit is in this window (merged or not). An unmerged pull request\'s test-merge SHA is never used. Issues are not linked to commits in this version.',
    'Commit summaries are untrusted author text. A "#N" in a summary is a mention, not a link.',
  ];
  if (stop === 'window_boundary') notes.push('The chain reaches the edge of the collected window; older history was not collected.');
  if (stop === 'invalid_graph') notes.push('The collected commit graph is malformed, so no first-parent chain is shown.');
  if (stop === 'not_collected') notes.push('The commit window was not collected.');
  return {
    kind: 'ok',
    body: {
      collectionId,
      repository: fullName,
      pinnedSha: view.pinnedSha,
      defaultBranch: view.repository?.defaultBranch ?? null,
      chain: chain.map((sha) => toView(bySha.get(sha)!)),
      stop,
      otherCommits: window.filter((c) => !position.has(c.sha)).map(toView),
      coverage: [...view.coverage],
      counts: historyCounts(db, collectionId),
      notes,
    },
  };
}
