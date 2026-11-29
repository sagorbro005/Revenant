import type { CollectionViewData, RecordMeta } from '@revenant/contracts';
import { useEffect, useState } from 'react';
import { ApiError, api, explainError } from '../api.ts';
import { Link } from '../router.tsx';
import { Findings } from './Findings.tsx';
import { ProjectHistory } from './ProjectHistory.tsx';
import { ORIGIN_LABEL, SOURCE_LABEL, STATE_LABEL, formatBytes, formatTime, shortSha, unknowns } from '../model.ts';

/** The file list is loaded separately, so its failure can never look like an empty list. */
type FilesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: ApiError }
  | { readonly kind: 'ok'; readonly records: readonly RecordMeta[] };

const asApiError = (e: unknown): ApiError => (e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected error', 0));

export function Collection({ id }: { id: string }) {
  const [view, setView] = useState<CollectionViewData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [files, setFiles] = useState<FilesState>({ kind: 'loading' });
  const [filesAttempt, setFilesAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setView(null);
    setError(null);
    api.getCollection(id).then(
      (v) => alive && setView(v),
      (e: unknown) => alive && setError(asApiError(e)),
    );
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    let alive = true;
    setFiles({ kind: 'loading' });
    api.getRecords(id).then(
      (r) => alive && setFiles({ kind: 'ok', records: r.records }),
      (e: unknown) => alive && setFiles({ kind: 'error', error: asApiError(e) }),
    );
    return () => {
      alive = false;
    };
  }, [id, filesAttempt]);

  if (error !== null) {
    return (
      <>
        <h1 tabIndex={-1}>Collection unavailable</h1>
        <p className="msg error">
          {error.code}: {error.message} {explainError(error.code)}
        </p>
      </>
    );
  }
  if (view === null) return <h1 tabIndex={-1}>Loading collection…</h1>;
  const repo = view.repository;

  return (
    <>
      <p className={`badge origin-${view.dataOrigin}`}>{ORIGIN_LABEL[view.dataOrigin] ?? view.dataOrigin}</p>
      <h1 tabIndex={-1}>{repo?.fullName ?? 'Repository not resolved'}</h1>
      <dl className="facts">
        <div>
          <dt>Status</dt>
          <dd>{view.status}</dd>
        </div>
        <div>
          <dt>Pinned commit</dt>
          <dd className="mono break">{view.pinnedSha ?? 'unknown'}</dd>
        </div>
        <div>
          <dt>Completeness</dt>
          <dd>{view.completeness ?? 'unknown'}</dd>
        </div>
        <div>
          <dt>Repair input</dt>
          <dd>No. {view.suitableForRepairReason}</dd>
        </div>
      </dl>

      {view.error !== null && (
        <p className="msg error" role="alert">
          This collection {view.status}: {view.error.code}. {view.error.detail} {explainError(view.error.code)}
        </p>
      )}

      <section className="panel unknowns" aria-labelledby="unknown-title">
        <h2 id="unknown-title">Not known</h2>
        <p className="hint">What this collection does not establish. Each item comes from the collection’s own coverage or from the documented limits of this version.</p>
        <ul>
          {unknowns(view).map((u) => (
            <li key={u.topic}>
              <strong>{u.topic}:</strong> {u.text} <span className="basis">({u.basis})</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="findings-title">
        <h2 id="findings-title">Findings</h2>
        {view.status === 'completed' ? <Findings collectionId={view.id} /> : <p className="panel">No findings: this collection did not complete.</p>}
      </section>

      <section aria-labelledby="history-title">
        <h2 id="history-title">Project history</h2>
        {view.status === 'completed' ? <ProjectHistory collectionId={view.id} /> : <p className="panel">No history: this collection did not complete.</p>}
      </section>

      <section aria-labelledby="tags-title">
        <h2 id="tags-title">Tags and releases, as observed</h2>
        <p>
          {view.commitsInWindow} commit(s) in the collected window. {view.tags.length} tag(s) and {view.releases.length} release(s) observed at{' '}
          {formatTime(view.tags[0]?.observedAt ?? view.releases[0]?.observedAt ?? view.capturedAt)}. Tags and releases can change later; this is what GitHub reported then.
        </p>
        {view.releases.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead><tr><th scope="col">Release tag</th><th scope="col">Name</th><th scope="col">Published</th><th scope="col">Tagged commit</th></tr></thead>
              <tbody>
                {view.releases.map((r) => (
                  <tr key={r.providerId}>
                    <td className="mono">{r.tagName}</td>
                    <td>{r.name ?? '—'}{r.prerelease ? ' (pre-release)' : ''}</td>
                    <td>{formatTime(r.publishedAt)}</td>
                    <td className="mono">{r.tagCommitSha === null ? 'unknown (tag not in this collection)' : shortSha(r.tagCommitSha)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>


      {repo !== null && (
        <section aria-labelledby="repo-title">
          <h2 id="repo-title">Repository, as reported by GitHub</h2>
          <dl className="facts">
            <div><dt>GitHub repository ID</dt><dd className="mono">{repo.providerId}</dd></div>
            <div><dt>Default branch</dt><dd className="mono">{repo.defaultBranch ?? 'unknown'}</dd></div>
            <div><dt>Archived</dt><dd>{repo.archived === null ? 'unknown' : repo.archived ? 'Yes' : 'No'}</dd></div>
            <div><dt>License</dt><dd>{repo.licenseSpdx ?? 'none reported'}</dd></div>
            <div><dt>Reported at</dt><dd>{formatTime(view.capturedAt)}</dd></div>
          </dl>
        </section>
      )}

      <section aria-labelledby="coverage-title">
        <h2 id="coverage-title">Coverage</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th scope="col">Source</th><th scope="col">State</th><th scope="col">Collected</th><th scope="col">Note</th></tr>
            </thead>
            <tbody>
              {view.coverage.map((c) => (
                <tr key={c.source}>
                  <th scope="row">{SOURCE_LABEL[c.source] ?? c.source}</th>
                  <td><span className={`state state-${c.state}`}>{STATE_LABEL[c.state] ?? c.state}</span></td>
                  <td>{c.returned === null ? '—' : c.requested === null ? c.returned : `${c.returned} of limit ${c.requested}`}</td>
                  <td>{c.note}{c.errorCode === null ? '' : ` [${c.errorCode}]`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="files-title">
        <h2 id="files-title">Stored source files{files.kind === 'ok' ? ` (${files.records.length})` : ''}</h2>
        {files.kind === 'loading' && <p role="status">Loading the file list…</p>}
        {files.kind === 'error' && (
          <div className="msg error" role="alert">
            <p>
              The file list could not be loaded ({files.error.code}). {files.error.message} This does not mean the collection stored no files.
            </p>
            <button type="button" onClick={() => setFilesAttempt((n) => n + 1)}>
              Retry loading files
            </button>
          </div>
        )}
        {files.kind === 'ok' && files.records.length === 0 && <p>No files were stored by this collection.</p>}
        {files.kind === 'ok' && files.records.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th scope="col">Path</th><th scope="col">Kind</th><th scope="col">Size</th><th scope="col">Selected because</th></tr>
              </thead>
              <tbody>
                {files.records.map((r) => (
                  <tr key={r.recordId}>
                    <td><Link to={`/records/${r.recordId}?collection=${view.id}`} className="mono">{r.path}</Link></td>
                    <td>{r.kind}</td>
                    <td>{formatBytes(r.sizeBytes)}</td>
                    <td>{r.selectionRule}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="omitted-title">
        <h2 id="omitted-title">Omitted inputs ({view.omissions.length})</h2>
        {view.omissions.length === 0 ? (
          <p>Every selected input was stored.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th scope="col">Path</th><th scope="col">Reason</th><th scope="col">Size</th></tr></thead>
              <tbody>
                {view.omissions.map((o) => (
                  <tr key={`${o.path}:${o.reason}`}>
                    <td className="mono">{o.path}</td>
                    <td>{o.reason}</td>
                    <td>{o.size === null ? 'unknown' : formatBytes(o.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="prov-title">
        <h2 id="prov-title">Provenance</h2>
        <dl className="facts">
          <div><dt>Collection</dt><dd className="mono">{view.id}</dd></div>
          <div><dt>Data origin</dt><dd>{ORIGIN_LABEL[view.dataOrigin] ?? view.dataOrigin}{view.replaySource === null ? '' : ` (${view.replaySource})`}</dd></div>
          <div><dt>Captured</dt><dd>{formatTime(view.capturedAt)}</dd></div>
          <div><dt>Collected</dt><dd>{formatTime(view.collectedAt)}</dd></div>
          <div><dt>Collector</dt><dd className="mono">{view.collectorVersion}</dd></div>
          <div><dt>Limits</dt><dd>{Object.entries(view.limits).map(([k, v]) => `${k} ${v}`).join(', ')}</dd></div>
          <div><dt>GitHub requests used</dt><dd>{view.requestsUsed}</dd></div>
          <div><dt>Content fingerprint</dt><dd className="mono break">{view.fingerprints?.content ?? 'none'}</dd></div>
        </dl>
      </section>
    </>
  );
}
