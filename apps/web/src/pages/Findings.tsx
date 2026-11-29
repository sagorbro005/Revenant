// Findings, checked-but-unpublished candidates and recovery steps. Everything shown is the gate's own output.
import type { FindingsResponse } from '@revenant/contracts';
import { FindingCard, KIND_LABEL, lineLabel } from './FindingCards.tsx';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../api.ts';
import { Link } from '../router.tsx';

type State = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly error: ApiError } | { readonly kind: 'ok'; readonly data: FindingsResponse };

function sourceHref(collectionId: string, recordId: string, start: number, end: number): string {
  return `/records/${recordId}?collection=${collectionId}&lines=${start === end ? start : `${start}-${end}`}`;
}

export function Findings({ collectionId }: { collectionId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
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

  if (state.kind === 'loading') return <p role="status">Checking stored records against the evidence gate…</p>;
  if (state.kind === 'error') {
    return (
      <div className="msg error" role="alert">
        <p>Findings could not be loaded ({state.error.code}). {state.error.message} This does not mean there are no findings.</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>Retry loading findings</button>
      </div>
    );
  }
  const { data } = state;
  return (
    <>
      <p className="hint">
        Every finding below was produced by REVENANT’s evidence gate from stored records at commit <span className="mono">{data.snapshotSha.slice(0, 12)}</span>. The
        gate re-reads the cited bytes; a citation that does not support the claim is rejected. Scope: {data.coverage.description}
      </p>
      {data.findings.length === 0 ? (
        <p className="panel">The gate published no findings for this collection.</p>
      ) : (
        <ol className="findings">
          {data.findings.map((f, i) => (
            <FindingCard
              key={i}
              finding={f}
              index={i}
              cite={(c) => (
                <Link to={sourceHref(collectionId, c.recordId, c.startLine, c.endLine)} className="mono">
                  {c.path} {lineLabel(c.startLine, c.endLine)}
                </Link>
              )}
            />
          ))}
        </ol>
      )}

      {data.notes.length > 0 && (
        <ul className="hint">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      )}

      <details className="panel">
        <summary>
          Checked but not published ({data.suppressed.length} listed, {data.unlistedRejectionCount} more rejected by the gate, {data.skippedCandidateCount} skipped)
        </summary>
        <p className="hint">
          The gate rejected the listed requests. They are shown so you can see why, and are not findings. “More rejected by the gate” counts other requests the
          gate turned down, such as README lines that only mention Node.js. “Skipped” counts candidate lines that were never sent to the gate because they matched
          none of the three questions, such as imports of modules that are not declared dependencies.
        </p>
        {data.suppressed.length === 0 ? (
          <p>None worth listing.</p>
        ) : (
          <ul>
            {data.suppressed.map((s, i) => (
              <li key={i}>
                <strong>{KIND_LABEL[s.kind] ?? s.kind}{s.subject === null ? '' : ` (${s.subject})`}:</strong> {s.why}{' '}
                <span className="mono">[{s.errors.map((e) => e.code).join(', ')}]</span>{' '}
                {s.pointers.map((p) => (
                  <Link key={`${p.recordId}:${p.startLine}`} to={sourceHref(collectionId, p.recordId, p.startLine, p.endLine)} className="mono">
                    {p.path} {lineLabel(p.startLine, p.endLine)}
                  </Link>
                ))}
                <span className="hint"> {s.errors.map((e) => e.detail).join(' ')}</span>
              </li>
            ))}
          </ul>
        )}
      </details>

      <h2 id="steps-title">Recovery steps (proposed)</h2>
      <p className="hint">Derived only from the findings and coverage above, in order. Nothing here has been executed.</p>
      <ol className="steps" aria-labelledby="steps-title">
        {data.steps.map((s) => (
          <li key={s.id} className="panel">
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
