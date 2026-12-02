// Findings, checked-but-unpublished candidates and recovery steps. Everything shown is the gate's own output.
// Order (HB-7.1): last known good, then drift (runtime and adapter), then the other findings.
import type { Finding, FindingsResponse } from '@revenant/contracts';
import type { ReactNode } from 'react';
import { FindingCard, KIND_LABEL, lineLabel } from './FindingCards.tsx';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { Link } from '../router.tsx';

export type FindingsState = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly error: ApiError } | { readonly kind: 'ok'; readonly data: FindingsResponse };

/** One findings request per collection page, shared by the summary strip and the Findings section so they never disagree. */
export function useFindings(collectionId: string): { state: FindingsState; retry: () => void } {
  const [state, setState] = useState<FindingsState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({ kind: 'loading' });
    api.getFindings(collectionId).then(
      (data) => alive && setState({ kind: 'ok', data }),
      (e: unknown) => alive && setState({ kind: 'error', error: e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected error', 0) }),
    );
    return () => {
      alive = false;
    };
  }, [collectionId, attempt]);
  return { state, retry: () => setAttempt((n) => n + 1) };
}

function sourceHref(collectionId: string, recordId: string, start: number, end: number): string {
  return `/records/${recordId}?collection=${collectionId}&lines=${start === end ? start : `${start}-${end}`}`;
}

const DRIFT_KINDS = new Set(['runtime_mismatch', 'adapter_mismatch']);
const RUN_REASON: Record<string, string> = {
  run_not_success: 'the run did not complete with success',
  not_push_on_default_branch: 'not a push to the default branch',
  workflow_path: 'workflow file not under .github/workflows/',
  jobs_not_fetched: 'job details not fetched',
  jobs_incomplete: 'job list incomplete',
  no_jobs: 'no jobs',
  job_not_success: 'a job did not succeed',
  contradictory_run: 'contradicted by another run of the same workflow',
  integrity_blocked: 'meets every rule, but another run record failed its integrity check',
  runs_not_collected: 'meets every rule, but CI runs were not collected',
  off_chain: 'commit not on the first-parent chain',
};
const STOP_TEXT: Record<string, string> = {
  root: 'reached the root commit',
  window_boundary: 'reached the edge of the collected commit window',
  invalid_graph: 'the commit graph was malformed',
  not_collected: 'commit history was not collected',
};

/** Display-only reading of the cited ci_run record: job lines and the head SHA. The gate already checked every rule. */
function citedRun(excerpt: string): { headSha: string | null; jobs: Array<{ name: string; conclusion: string; url: string }> } {
  let headSha: string | null = null;
  const jobs: Array<{ name: string; conclusion: string; url: string }> = [];
  for (const line of excerpt.split('\n')) {
    try {
      if (line.startsWith('head_sha: ')) headSha = JSON.parse(line.slice(10)) as string;
      if (line.startsWith('job: ')) {
        const j = JSON.parse(line.slice(5)) as { name: unknown; conclusion: unknown; url: unknown };
        if (typeof j.name === 'string' && typeof j.url === 'string' && /^https:\/\/github\.com\//.test(j.url)) jobs.push({ name: j.name, conclusion: String(j.conclusion), url: j.url });
      }
    } catch {
      // Display only: an unreadable line is skipped. The gate is the control.
    }
  }
  return { headSha, jobs };
}

function LastKnownGood({ result, cite }: { result: FindingsResponse['lastKnownGood']; cite: (c: Parameters<Parameters<typeof FindingCard>[0]['cite']>[0]) => ReactNode }) {
  if (result.status === 'REJECTED') {
    return (
      <div className="panel finding">
        <p><span className="badge">NOT PUBLISHED</span> The evidence gate did not publish a last known good result for this collection.</p>
        <p className="mono">[{result.errors.map((e) => e.code).join(', ')}]</p>
        <p className="hint">{result.errors.map((e) => e.detail).join(' ')}</p>
      </div>
    );
  }
  if (result.status === 'STATED') {
    const c = result.citations[0];
    const run = c === undefined ? { headSha: null, jobs: [] } : citedRun(c.excerpt);
    return (
      <>
        <FindingCard finding={result} index={null} as="div" cite={cite} />
        {run.headSha !== null && (
          <p>
            Commit <a href={`#commit-${run.headSha}`} className="mono">{run.headSha.slice(0, 12)}</a> in the project history below.
          </p>
        )}
        {run.jobs.length > 0 && (
          <ul aria-label="Jobs of the cited run">
            {run.jobs.map((j) => (
              <li key={j.url}>
                <a href={j.url}>{j.name}</a>: <span className="run-pass">{j.conclusion}</span>
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }
  if (result.status !== 'NO EVIDENCE') return <FindingCard finding={result} index={null} as="div" cite={cite} />;
  const h = result.searched.history;
  return (
    <div className="panel finding status-NO-EVIDENCE">
      <p className="row wrap">
        <span className="badge status-badge status-NO-EVIDENCE">NO EVIDENCE</span>
        <span className="hint">Last known good · unknown within the scanned history</span>
      </p>
      <p className="claim">{result.text}</p>
      {h !== undefined && (
        <dl className="limits">
          <dt>Scanned from</dt><dd className="mono break">{h.head}</dd>
          <dt>Last scanned</dt><dd className="mono break">{h.lastScanned ?? 'none'}</dd>
          <dt>Chain length</dt><dd>{h.chainLength} commit(s); stopped because it {STOP_TEXT[h.stop] ?? h.stop}</dd>
          <dt>Runs</dt><dd>{h.runsCollected} collected, {h.runsOnChain} on the chain, {h.runsWithJobs} with job details</dd>
          <dt>Coverage</dt><dd>{result.searched.coverage.partial ? 'Partial' : 'Complete'}: {result.searched.coverage.description}</dd>
        </dl>
      )}
      {h !== undefined && h.rejected.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption className="hint">Runs checked and rejected</caption>
            <thead><tr><th scope="col">Run</th><th scope="col">Commit</th><th scope="col">Chain position</th><th scope="col">Reason</th></tr></thead>
            <tbody>
              {h.rejected.map((r) => (
                <tr key={r.runId}>
                  <td className="mono">{r.runId}</td>
                  <td className="mono">{r.chainPosition === null ? r.sha.slice(0, 12) : <a href={`#commit-${r.sha}`}>{r.sha.slice(0, 12)}</a>}</td>
                  <td>{r.chainPosition ?? 'not on chain'}</td>
                  <td>{RUN_REASON[r.reason] ?? r.reason} <span className="mono">[{r.reason}]</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type Filter = 'all' | 'STATED' | 'INFERRED' | 'NO EVIDENCE';
const FILTERS: readonly Filter[] = ['all', 'STATED', 'INFERRED', 'NO EVIDENCE'];

export function Findings({ collectionId, state, retry }: { collectionId: string; state: FindingsState; retry: () => void }) {
  const [filter, setFilter] = useState<Filter>('all');

  if (state.kind === 'loading') return <p role="status">Checking stored records against the evidence gate…</p>;
  if (state.kind === 'error') {
    return (
      <div className="msg error" role="alert">
        <p>Findings could not be loaded ({state.error.code}). {state.error.message} This does not mean there are no findings.</p>
        <button type="button" onClick={retry}>Retry loading findings</button>
      </div>
    );
  }
  const { data } = state;
  const cite = (c: { recordId: string; path: string; startLine: number; endLine: number; sourceKind: string; url: string | null }) =>
    c.sourceKind === 'ci_run' ? (
      c.url === null ? <span className="mono">{c.path}</span> : <a href={c.url} className="mono">GitHub Actions run ({c.path})</a>
    ) : (
      <Link to={sourceHref(collectionId, c.recordId, c.startLine, c.endLine)} className="mono">
        {c.path} {lineLabel(c.startLine, c.endLine)}
      </Link>
    );
  const keep = (status: string) => filter === 'all' || status === filter;
  const indexed = data.findings.map((f, i) => ({ f, i }));
  const driftAll = indexed.filter((x) => DRIFT_KINDS.has(x.f.kind));
  const otherAll = indexed.filter((x) => !DRIFT_KINDS.has(x.f.kind));
  const drift = driftAll.filter((x) => keep(x.f.status));
  const other = otherAll.filter((x) => keep(x.f.status));
  // Counts include last known good, so a pill never says 0 while a result of that status is on the page.
  const countOf = (st: Filter) => (st === 'all' ? data.findings.length + 1 : data.findings.filter((x) => x.status === st).length + (data.lastKnownGood.status === st ? 1 : 0));
  const hidden = (n: number) => <p className="panel hint filtered-note">{n} result(s) here hidden by the {filter} filter.</p>;
  const driftSuppressed = data.suppressed.filter((x) => DRIFT_KINDS.has(x.kind)).length;
  const list = (items: Array<{ f: Finding; i: number }>) => (
    <ol className="findings">
      {items.map(({ f, i }) => <FindingCard key={i} finding={f} index={i} cite={cite} />)}
    </ol>
  );
  return (
    <>
      <p className="hint">
        Every finding below was produced by REVENANT’s evidence gate from stored records at commit <span className="mono">{data.snapshotSha.slice(0, 12)}</span>. The
        gate re-reads the cited bytes; a citation that does not support the claim is rejected. Scope: {data.coverage.description}
      </p>
      <div className="filter-pills" role="group" aria-label="Show findings by status">
        {FILTERS.map((st) => (
          <button key={st} type="button" className={`filter-pill pill-${st.replace(' ', '-')}`} aria-pressed={filter === st} onClick={() => setFilter(st)}>
            {`${st === 'all' ? 'All' : st} (${countOf(st)})`}
          </button>
        ))}
      </div>

      <section aria-labelledby="last-known-good" className="lead">
        <h3 id="last-known-good" tabIndex={-1}>Last known good</h3>
        <p className="hint">The nearest commit on the first-parent chain whose collected GitHub Actions push run, and every job of it, succeeded. This is what GitHub recorded; REVENANT did not run it.</p>
        {keep(data.lastKnownGood.status) ? <LastKnownGood result={data.lastKnownGood} cite={cite} /> : hidden(1)}
      </section>

      <section aria-labelledby="drift-title" className="lead">
        <h3 id="drift-title">Drift</h3>
        <p className="hint">Declared runtimes (documentation, package.json engines.node, .nvmrc, .node-version, pyproject.toml requires-python) compared with CI configuration (actions/setup-node, actions/setup-python), and documentation compared with imported adapters (Sass compilers, SQL drivers), at the pinned commit.</p>
        {drift.length === 0 && driftAll.length > 0 ? (
          hidden(driftAll.length)
        ) : drift.length === 0 ? (
          <p className="panel">The gate published no drift finding.{driftSuppressed > 0 ? ` ${driftSuppressed} drift candidate(s) were checked and not published; see below.` : ''} This is not proof that no drift exists.</p>
        ) : (
          list(drift)
        )}
      </section>

      <section aria-labelledby="other-findings-title">
        <h3 id="other-findings-title">Other findings</h3>
        {data.findings.length === 0 ? (
          <p className="panel">The gate published no findings for this collection.</p>
        ) : other.length === 0 && otherAll.length > 0 ? (
          hidden(otherAll.length)
        ) : other.length === 0 ? (
          <p className="panel">No other findings.</p>
        ) : (
          list(other)
        )}
      </section>

      {data.notes.length > 0 && (
        <ul className="hint">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      )}

      <section aria-labelledby="audit-title" className="audit-trail">
        <h3 id="audit-title">Gate audit trail</h3>
        <p className="hint">
          Checked but not published ({data.suppressed.length} listed, {data.unlistedRejectionCount} more rejected by the gate, {data.skippedCandidateCount} skipped). These are
          not findings: each row is a request the evidence gate re-read and refused, with its rejection code and the cited line. “More rejected by the gate” counts other
          refused requests that are not worth listing, such as README lines that only mention Node.js. “Skipped” counts candidate lines never sent to the gate because
          they matched no question, such as imports of modules that are not declared dependencies.
        </p>
        {data.suppressed.length === 0 ? (
          <p className="panel">None worth listing.</p>
        ) : (
          <ol className="audit-list">
            {data.suppressed.map((s, i) => (
              <li key={i} className="panel audit-row">
                <p className="row wrap audit-head">
                  <strong className="audit-kind">{KIND_LABEL[s.kind] ?? s.kind}</strong>
                  {s.subject !== null && <span className="chip-static mono">{s.subject}</span>}
                  {[...new Set(s.errors.map((e) => e.code))].map((code) => (
                    <span key={code} className="code-pill mono">[{code}]</span>
                  ))}
                </p>
                <p className="audit-source">
                  {s.pointers.length === 0
                    ? <span className="hint">No source line: the request cited no evidence.</span>
                    : s.pointers.map((p, j) => (
                        <span key={`${p.recordId}:${p.startLine}`}>
                          {j > 0 ? ' · ' : ''}
                          <Link to={sourceHref(collectionId, p.recordId, p.startLine, p.endLine)} className="mono">
                            {p.path} {lineLabel(p.startLine, p.endLine)}
                          </Link>
                        </span>
                      ))}
                </p>
                <p className="audit-why">{s.why}</p>
                <p className="hint">Gate detail: {s.errors.map((e) => e.detail).join(' ')}</p>
              </li>
            ))}
          </ol>
        )}
      </section>

      <h2 id="steps-title">Recovery steps (proposed)</h2>
      <p className="hint">Derived only from the findings and coverage above, in order. Nothing here has been executed.</p>
      <ol className="steps stepper" aria-labelledby="steps-title">
        {data.steps.map((s) => (
          <li key={s.id} className={`panel step step-${s.availability}`}>
            <span className="step-num" aria-hidden="true">{s.order}</span>
            <p className="row wrap">
              <strong>{s.title}</strong>
              <span className={`badge ${s.availability === 'proposed' ? 'avail-proposed' : 'avail-na'}`}>{s.availability === 'proposed' ? 'PROPOSED' : 'NOT AVAILABLE YET'}</span>
            </p>
            <p>{s.rationale}</p>
            <dl className="limits">
              <dt>Basis</dt>
              <dd>
                {s.basis.length === 0 ? 'General practice' : s.basis.map((b, j) => (
                  <span key={j}>
                    {j > 0 ? ', ' : ''}
                    {b.type === 'finding' ? <a href={`#finding-${b.index}`}>Finding {b.index + 1}</a> : b.type === 'coverage' ? `coverage: ${b.source} not collected` : <a href="#last-known-good">Last known good</a>}
                  </span>
                ))}
              </dd>
              <dt>Expected outcome</dt><dd>{s.expectedOutcome}</dd>
              <dt>Verification</dt><dd>{s.verification}</dd>
              <dt>Availability</dt><dd>{s.availabilityNote}</dd>
            </dl>
          </li>
        ))}
      </ol>
    </>
  );
}
