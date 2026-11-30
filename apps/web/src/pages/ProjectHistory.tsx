// Project history timeline (HB-7.2, HB-7.3). A view of stored observations from GET /api/collections/:id/history.
// Order is first-parent ancestry from the pinned head, newest first. Dates are context. Status is always text.
import type { HistoryCommit, HistoryResponse } from '@revenant/contracts';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { formatTime, shortSha } from '../model.ts';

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
    <li id={`commit-${c.sha}`} className="commit" tabIndex={-1}>
      <p className="commit-head">
        {c.url === null ? <span className="mono">{label}</span> : <a href={c.url} className="mono" aria-label={`Commit ${label} on GitHub`}>{label}</a>}
        {inChain && c.firstParentPosition !== null && <span className="hint"> · position {c.firstParentPosition}{c.firstParentPosition === 0 ? ' (pinned head)' : ''}</span>}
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
            <ul className="inline-list">
              {c.parents.map((p, i) => (
                <li key={p.sha}>
                  {p.inWindow ? (
                    <a href={`#commit-${p.sha}`} className="mono" aria-label={`parent ${i + 1}, ${shortSha(p.sha)}`}>{shortSha(p.sha)}</a>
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
              {c.tags.map((t) => <span key={`t-${t}`} className="badge milestone">tag {t}</span>)}{' '}
              {c.releases.map((r) => <span key={`r-${r.tagName}`} className="badge milestone">release {r.name ?? r.tagName}{r.prerelease ? ' (pre-release)' : ''}</span>)}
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
                <li key={r.runId}>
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
                  <li key={`${p.number}-${p.via}`}><a href={p.url}>#{p.number}</a> {p.title} <span className="badge pr-role">{p.via === 'merge_commit' ? 'merged' : 'PR head'}</span></li>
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
  return (
    <>
      <p>
        {h.chain.length} commit(s) on the first-parent chain from the pinned head, newest first. {STOP_TEXT[h.stop]} {h.otherCommits.length} other collected commit(s).{' '}
        {h.counts.pullRequests} pull request(s) collected: {h.counts.mergedPullRequestsInWindow} merged into this window, {h.counts.pullRequestHeadsInWindow} with their head commit in this window; {h.counts.issues} issue(s) collected.
      </p>
      <ul className="hint">{h.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      <p><a href="#after-history" className="skip-inline">Skip project history</a></p>
      {h.chain.length === 0 ? (
        <p className="panel">No first-parent chain to show.</p>
      ) : (
        <ol className="timeline" aria-label="First-parent chain, newest first">
          {h.chain.map((c) => <CommitItem key={c.sha} c={c} inChain />)}
        </ol>
      )}
      {h.otherCommits.length > 0 && (
        <>
          <h3 id="other-commits-title">Other collected commits ({h.otherCommits.length})</h3>
          <p className="hint">In the collected window but not on the first-parent chain, for example the second parents of merges. Listed in collection order.</p>
          <ul className="timeline" aria-labelledby="other-commits-title">
            {h.otherCommits.map((c) => <CommitItem key={c.sha} c={c} inChain={false} />)}
          </ul>
        </>
      )}
      <div id="after-history" tabIndex={-1} className="hint">End of project history.</div>
    </>
  );
}
