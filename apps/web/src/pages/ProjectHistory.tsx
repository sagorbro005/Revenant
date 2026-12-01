// Project history timeline (HB-7.2, HB-7.3). A view of stored observations from GET /api/collections/:id/history.
// Order is first-parent ancestry from the pinned head, newest first. Dates are context. Status is always text.
import type { HistoryCommit, HistoryResponse } from '@revenant/contracts';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatTime, shortSha } from '../model.ts';
import { CheckIcon, PullIcon, SearchIcon, TagIcon, XIcon } from '../components/Icons.tsx';

/** Text a filter matches: SHA, summary, tags, releases, PR numbers and titles, CI workflow names and results. */
function haystack(c: HistoryCommit): string {
  return [
    c.sha,
    c.summary,
    ...c.tags.map((t) => `tag ${t}`),
    ...c.releases.map((r) => `release ${r.tagName} ${r.name ?? ''}`),
    ...c.pullRequests.map((p) => `#${p.number} ${p.title} ${p.via === 'merge_commit' ? 'merged' : 'pr head'}`),
    ...c.runs.map((r) => `${r.workflowName} ${r.workflowPath} ${r.conclusion ?? r.status}`),
  ]
    .join(' ')
    .toLowerCase();
}

type State = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly error: ApiError } | { readonly kind: 'ok'; readonly data: HistoryResponse };

const STOP_TEXT: Record<HistoryResponse['stop'], string> = {
  root: 'The chain reaches the root commit inside the collected window.',
  window_boundary: 'The chain reaches the edge of the collected window. Older history was not collected.',
  invalid_graph: 'The collected commit graph is malformed, so no chain is shown.',
  not_collected: 'The commit window was not collected.',
};

const JOBS_TEXT: Record<string, string> = {
  fetched: 'jobs fetched',
  not_fetched: 'jobs not fetched',
  truncated: 'job list incomplete',
  failed: 'job list could not be fetched',
};

function CommitItem({ c, inChain }: { c: HistoryCommit; inChain: boolean }) {
  const label = shortSha(c.sha);
  return (
    <li id={`commit-${c.sha}`} className={`commit${c.firstParentPosition === 0 ? ' commit-head-node' : ''}${inChain ? '' : ' commit-off'}`} tabIndex={-1}>
      <p className="commit-head">
        {c.url === null ? <span className="mono">{label}</span> : <a href={c.url} className="mono" aria-label={`Commit ${label} on GitHub`}>{label}</a>}
        {inChain && c.firstParentPosition !== null && <span className="hint"> · position {c.firstParentPosition}</span>}
        {c.firstParentPosition === 0 && <span className="badge head-badge">pinned head</span>}
      </p>
      <p className="commit-summary">{c.summary === '' ? <span className="hint">(empty message)</span> : c.summary}</p>
      <dl className="limits">
        <dt>Author date</dt>
        <dd>{formatTime(c.authorDate)} <span className="hint">(context only, not the order)</span></dd>
        <dt>Parents</dt>
        <dd>
          {c.parents.length === 0 ? (
            'none (root commit)'
          ) : (
            <ul className="inline-list pill-row">
              {c.parents.map((p, i) => (
                <li key={p.sha}>
                  {p.inWindow ? (
                    <a href={`#commit-${p.sha}`} className="mono jump-pill" aria-label={`parent ${i + 1}, ${shortSha(p.sha)}`}>{shortSha(p.sha)}</a>
                  ) : (
                    <span><span className="mono">{shortSha(p.sha)}</span> (outside the collected window)</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </dd>
        {(c.tags.length > 0 || c.releases.length > 0) && (
          <>
            <dt>Milestones</dt>
            <dd>
              {c.tags.map((t) => <span key={`t-${t}`} className="badge milestone"><TagIcon size={12} />tag {t}</span>)}{' '}
              {c.releases.map((r) => <span key={`r-${r.tagName}`} className="badge milestone release"><TagIcon size={12} />release {r.name ?? r.tagName}{r.prerelease ? ' (pre-release)' : ''}</span>)}
              <span className="hint"> A milestone, not evidence of a working build.</span>
            </dd>
          </>
        )}
        <dt>CI runs</dt>
        <dd>
          {c.runs.length === 0 ? (
            <span className="hint">none collected</span>
          ) : (
            <ul className="inline-list">
              {c.runs.map((r) => (
                <li key={r.runId} className={`ci-chip ${r.conclusion === 'success' ? 'ci-pass' : r.conclusion === null ? 'ci-pending' : 'ci-fail'}`}>
                  {r.conclusion === 'success' ? <CheckIcon size={13} /> : r.conclusion === null ? null : <XIcon size={13} />}
                  <a href={r.url}>{r.workflowName === '' ? r.workflowPath : r.workflowName} run {r.runId}</a>
                  {r.attempt > 1 ? ` (attempt ${r.attempt})` : ''}:{' '}
                  <span className={`run-status ${r.conclusion === 'success' ? 'run-pass' : r.conclusion === null ? '' : 'run-fail'}`}>{r.conclusion ?? r.status}</span>
                  <span className="hint"> · {r.event} · {JOBS_TEXT[r.jobsState] ?? r.jobsState}</span>
                </li>
              ))}
            </ul>
          )}
        </dd>
        {c.pullRequests.length > 0 && (
          <>
            <dt>Pull requests</dt>
            <dd>
              <ul className="inline-list">
                {c.pullRequests.map((p) => (
                  <li key={`${p.number}-${p.via}`}><PullIcon size={13} /> <a href={p.url}>#{p.number}</a> {p.title} <span className="badge pr-role">{p.via === 'merge_commit' ? 'merged' : 'PR head'}</span></li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
    </li>
  );
}

export function ProjectHistory({ collectionId }: { collectionId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    let alive = true;
    setState({ kind: 'loading' });
    api.getHistory(collectionId).then(
      (data) => alive && setState({ kind: 'ok', data }),
      (e: unknown) => alive && setState({ kind: 'error', error: e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected error', 0) }),
    );
    return () => {
      alive = false;
    };
  }, [collectionId, attempt]);

  if (state.kind === 'loading') return <p role="status">Loading the project history…</p>;
  if (state.kind === 'error') {
    return (
      <div className="msg error" role="alert">
        <p>The project history could not be loaded ({state.error.code}). {state.error.message} This does not mean the project has no history.</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>Retry loading history</button>
      </div>
    );
  }
  const h = state.data;
  const q = filter.trim().toLowerCase();
  const chain = q === '' ? h.chain : h.chain.filter((c) => haystack(c).includes(q));
  const others = q === '' ? h.otherCommits : h.otherCommits.filter((c) => haystack(c).includes(q));
  return (
    <>
      <p>
        {h.chain.length} commit(s) on the first-parent chain from the pinned head, newest first. {STOP_TEXT[h.stop]} {h.otherCommits.length} other collected commit(s).{' '}
        {h.counts.pullRequests} pull request(s) collected: {h.counts.mergedPullRequestsInWindow} merged into this window, {h.counts.pullRequestHeadsInWindow} with their head commit in this window; {h.counts.issues} issue(s) collected.
      </p>
      <ul className="hint">{h.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      <p><a href="#after-history" className="skip-inline">Skip project history</a></p>
      <div className="field history-filter">
        <label htmlFor="history-filter">Filter commits, tags, or PRs</label>
        <div className="input-bar compact">
          <SearchIcon size={16} className="input-icon" />
          <input id="history-filter" type="search" placeholder="Filter commits, tags, or PRs…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        {q !== '' && <p className="hint" aria-live="polite">Showing {chain.length} of {h.chain.length} chain commit(s) and {others.length} of {h.otherCommits.length} other commit(s). Parent links to hidden commits do not move focus until the filter is cleared.</p>}
      </div>
      {h.chain.length === 0 ? (
        <p className="panel">No first-parent chain to show.</p>
      ) : (
        <ol className="timeline" aria-label="First-parent chain, newest first">
          {chain.map((c) => <CommitItem key={c.sha} c={c} inChain />)}
        </ol>
      )}
      {q !== '' && chain.length === 0 && h.chain.length > 0 && <p className="panel">No chain commit matches “{filter}”.</p>}
      {others.length > 0 && (
        <>
          <h3 id="other-commits-title">Other collected commits ({others.length})</h3>
          <p className="hint">In the collected window but not on the first-parent chain, for example the second parents of merges. Listed in collection order.</p>
          <ul className="timeline" aria-labelledby="other-commits-title">
            {others.map((c) => <CommitItem key={c.sha} c={c} inChain={false} />)}
          </ul>
        </>
      )}
      <div id="after-history" tabIndex={-1} className="hint">End of project history.</div>
    </>
  );
}
