import type { CollectionViewData, FindingsResponse, HistoryResponse, RecordMeta } from '@revenant/contracts';
import { ActivityIcon, BranchIcon, CommitIcon, FolderIcon, LayersIcon, SearchIcon, ShieldCheckIcon } from '../components/Icons.tsx';
import { useEffect, useState } from 'react';
import { ApiError, api, explainError } from '../api.ts';
import { Link } from '../router.tsx';
import { Findings, useFindings } from './Findings.tsx';
import type { FindingsState } from './Findings.tsx';
import { ProjectHistory } from './ProjectHistory.tsx';
import { ORIGIN_LABEL, SOURCE_LABEL, STATE_LABEL, formatBytes, formatTime, shortSha, unknowns } from '../model.ts';
import { buildAuditJson, buildDossier, buildRepairBrief } from '../dossier.ts';
import type { ExportInput } from '../dossier.ts';
/** null while loading, 'error' after a failed request. */
type HistoryState = HistoryResponse | null | 'error';

/** The file list is loaded separately, so its failure can never look like an empty list. */
type FilesState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: ApiError }
  | { readonly kind: 'ok'; readonly records: readonly RecordMeta[] };

/**
 * Four summary cards from the same API responses the sections below render (view, findings, history).
 * It repeats gate output; it never derives a claim of its own. A failed request shows "unavailable", never a guess.
 */
function SummaryStrip({ view, findings, history: h }: { view: CollectionViewData; findings: FindingsState; history: HistoryState }) {
  const f: FindingsResponse | null | 'error' = findings.kind === 'ok' ? findings.data : findings.kind === 'error' ? 'error' : null;
  const lkg = f === null || f === 'error' ? null : f.lastKnownGood.status;
  const counts = f === null || f === 'error' ? null : (['STATED', 'INFERRED', 'NO EVIDENCE'] as const).map((st) => [st, f.findings.filter((x) => x.status === st).length] as const);
  const files = view.coverage.find((c) => c.source === 'files');
  const gaps = view.coverage.filter((c) => c.state !== 'complete').length;
  const pending = (x: unknown) => (view.status !== 'completed' ? 'not available' : x === 'error' ? 'unavailable' : 'loading…');
  return (
    <section className="kpi-strip" aria-labelledby="summary-title">
      <h2 id="summary-title" className="visually-hidden">Summary</h2>
      <dl className="kpis">
        <div className="kpi">
          <dt><CommitIcon size={15} /> Pinned commit</dt>
          <dd className="mono kpi-value">{shortSha(view.pinnedSha)}</dd>
          <dd className="kpi-sub"><BranchIcon size={13} /> {view.repository?.defaultBranch ?? 'branch unknown'}</dd>
        </div>
        <div className="kpi">
          <dt><ShieldCheckIcon size={15} /> Last known good</dt>
          <dd className="kpi-value">
            {lkg === null ? <span className="kpi-muted">{pending(f)}</span> : <a href="#last-known-good" className={`pill status-${lkg.replace(' ', '-')}`}>{lkg === 'REJECTED' ? 'not published' : lkg}</a>}
          </dd>
          <dd className="kpi-sub">{lkg === 'STATED' ? 'within the scanned history' : lkg === null ? '' : 'no qualifying CI run'}</dd>
        </div>
        <div className="kpi">
          <dt><LayersIcon size={15} /> Published findings</dt>
          <dd className="kpi-value">{counts === null ? <span className="kpi-muted">{pending(f)}</span> : String(counts.reduce((n, [, c]) => n + c, 0))}</dd>
          <dd className="kpi-sub">{counts === null ? '' : counts.map(([st, c]) => `${c} ${st}`).join(' · ')}</dd>
        </div>
        <div className="kpi">
          <dt><ActivityIcon size={15} /> Files and history</dt>
          <dd className="kpi-value">{files?.returned ?? 0} file(s) · {view.commitsInWindow} commit(s)</dd>
          <dd className="kpi-sub">
            {h === null || h === 'error' ? (view.status === 'completed' && h === 'error' ? 'history unavailable' : '') : `${h.chain.length} on the first-parent chain`}
            {gaps > 0 ? ` · ${gaps} source(s) with gaps` : ' · every source complete'}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Exports built only from the validated responses already on the page. Disabled until findings loaded and the history
 * and file list requests settled, so a gap is written as Not known rather than missing silently.
 */
function ExportActions({ view, findings, history, files }: { view: CollectionViewData; findings: FindingsState; history: HistoryState; files: FilesState }) {
  const [message, setMessage] = useState('');
  const ready = view.status === 'completed' && findings.kind === 'ok' && history !== null && files.kind !== 'loading';
  useEffect(() => {
    if (!ready) setMessage('');
  }, [ready]);
  const input = (): ExportInput | null =>
    findings.kind !== 'ok' ? null : { view, findings: findings.data, history: history === 'error' || history === null ? null : history, records: files.kind === 'ok' ? files.records : null };
  const reason = view.status !== 'completed' ? 'Exports exist only for completed collections.' : findings.kind === 'error' ? 'Findings could not be loaded, so nothing can be exported.' : 'Waiting for findings, history and the file list…';
  const save = (kind: 'md' | 'json') => {
    const x = input();
    if (x === null) return;
    if (kind === 'md') download(`revenant-dossier-${view.id}.md`, buildDossier(x), 'text/markdown;charset=utf-8');
    else download(`revenant-audit-${view.id}.json`, buildAuditJson(x), 'application/json');
    setMessage(kind === 'md' ? 'Evidence dossier downloaded.' : 'Audit JSON downloaded.');
  };
  const copy = async () => {
    const x = input();
    if (x === null) return;
    try {
      if (navigator.clipboard === undefined) throw new Error('no clipboard');
      await navigator.clipboard.writeText(buildRepairBrief(x));
      setMessage('Kiro repair brief copied to the clipboard.');
    } catch {
      setMessage('Copy failed: the browser did not allow clipboard access. Nothing was copied.');
    }
  };
  return (
    <div className="export-actions" role="group" aria-label="Export evidence">
      <button type="button" className="btn-ghost" disabled={!ready} onClick={() => save('md')}>Export Evidence Dossier (Markdown)</button>
      <button type="button" className="btn-ghost" disabled={!ready} onClick={() => save('json')}>Export Audit JSON</button>
      <button type="button" disabled={!ready} onClick={() => void copy()}>Copy Kiro Repair Brief</button>
      <p className="export-status" role="status" aria-live="polite">{ready ? message : reason}</p>
    </div>
  );
}

const asApiError = (e: unknown): ApiError => (e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected error', 0));

export function Collection({ id }: { id: string }) {
  const [view, setView] = useState<CollectionViewData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [files, setFiles] = useState<FilesState>({ kind: 'loading' });
  const [filesAttempt, setFilesAttempt] = useState(0);
  const [fileQuery, setFileQuery] = useState('');
  const findings = useFindings(id);
  const [history, setHistory] = useState<HistoryState>(null);
  const viewStatus = view?.status ?? null;
  useEffect(() => {
    let alive = true;
    setHistory(null);
    if (viewStatus !== 'completed') return;
    api.getHistory(id).then((x) => alive && setHistory(x), () => alive && setHistory('error'));
    return () => {
      alive = false;
    };
  }, [id, viewStatus]);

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
  const fq = fileQuery.trim().toLowerCase();
  const filteredFiles = files.kind === 'ok' ? (fq === '' ? files.records : files.records.filter((r) => `${r.path} ${r.kind} ${r.selectionRule}`.toLowerCase().includes(fq))) : [];

  return (
    <>
      <div className="collection-hero">
        <div className="collection-top-row">
          <Link to="/" className="btn-ghost">← Stored collections</Link>
          <p className={`badge origin-${view.dataOrigin}`}>{ORIGIN_LABEL[view.dataOrigin] ?? view.dataOrigin}</p>
        </div>
        <h1 tabIndex={-1}>{repo?.fullName ?? 'Repository not resolved'}</h1>
        <div className="collection-meta-chips">
          <span className={`pill pill-status-${view.status}`}>{view.status}</span>
          <span className="chip-static mono">completeness: {view.completeness ?? 'unknown'}</span>
          <span className="chip-static mono">GitHub requests: {view.requestsUsed}</span>
        </div>
        <ExportActions view={view} findings={findings.state} history={history} files={files} />
      </div>

      <SummaryStrip view={view} findings={findings.state} history={history} />

      <nav className="jump-rail" aria-label="Collection sections">
        <a href="#unknown-title">Not known</a>
        <a href="#findings-title">Findings</a>
        <a href="#history-title">History</a>
        <a href="#coverage-title">Coverage</a>
        <a href="#files-title">Stored files</a>
        <a href="#prov-title">Provenance</a>
      </nav>

      {view.error !== null && (
        <p className="msg error" role="alert">
          This collection {view.status}: {view.error.code}. {view.error.detail} {explainError(view.error.code)}
        </p>
      )}

      <div className="overview-deck">
        <div className="panel">
          <p className="eyebrow">Snapshot boundary</p>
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
        </div>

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
      </div>

      <section aria-labelledby="findings-title">
        <h2 id="findings-title">Findings</h2>
        {view.status === 'completed' ? <Findings collectionId={view.id} state={findings.state} retry={findings.retry} /> : <p className="panel">No findings: this collection did not complete.</p>}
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
            <table className="responsive-table">
              <thead><tr><th scope="col">Release tag</th><th scope="col">Name</th><th scope="col">Published</th><th scope="col">Tagged commit</th></tr></thead>
              <tbody>
                {view.releases.map((r) => (
                  <tr key={r.providerId}>
                    <td className="mono" data-label="Release tag">{r.tagName}</td>
                    <td data-label="Name">{r.name ?? '—'}{r.prerelease ? ' (pre-release)' : ''}</td>
                    <td data-label="Published">{formatTime(r.publishedAt)}</td>
                    <td className="mono" data-label="Tagged commit">{r.tagCommitSha === null ? 'unknown (tag not in this collection)' : shortSha(r.tagCommitSha)}</td>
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
          <table className="responsive-table coverage-table">
            <thead>
              <tr><th scope="col">Source</th><th scope="col">State</th><th scope="col">Collected</th><th scope="col">Note</th></tr>
            </thead>
            <tbody>
              {view.coverage.map((c) => (
                <tr key={c.source}>
                  <th scope="row" data-label="Source">{SOURCE_LABEL[c.source] ?? c.source}</th>
                  <td data-label="State"><span className={`state state-${c.state}`}>{STATE_LABEL[c.state] ?? c.state}</span></td>
                  <td data-label="Collected">{c.returned === null ? '—' : c.requested === null ? c.returned : `${c.returned} of limit ${c.requested}`}</td>
                  <td data-label="Note">{c.note}{c.errorCode === null ? '' : ` [${c.errorCode}]`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="files-title">
        <h2 id="files-title"><FolderIcon size={18} /> Stored source files{files.kind === 'ok' ? ` (${files.records.length})` : ''}</h2>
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
          <>
            <div className="filter-bar">
              <div className="field grow">
                <label htmlFor="file-filter">Filter stored files</label>
                <div className="input-bar compact">
                  <SearchIcon size={16} className="input-icon" />
                  <input id="file-filter" type="search" placeholder="Path, kind, or selection rule…" value={fileQuery} onChange={(e) => setFileQuery(e.target.value)} />
                </div>
              </div>
            </div>
            {filteredFiles.length === 0 ? (
              <p className="panel">No stored file matches “{fileQuery}”.</p>
            ) : (
              <div className="table-wrap">
                <table className="responsive-table">
                  <thead>
                    <tr><th scope="col">Path</th><th scope="col">Kind</th><th scope="col">Size</th><th scope="col">Selected because</th></tr>
                  </thead>
                  <tbody>
                    {filteredFiles.map((r) => (
                      <tr key={r.recordId}>
                        <td data-label="Path"><Link to={`/records/${r.recordId}?collection=${view.id}`} className="mono">{r.path}</Link></td>
                        <td data-label="Kind"><span className="chip-static mono">{r.kind}</span></td>
                        <td className="mono" data-label="Size">{formatBytes(r.sizeBytes)}</td>
                        <td data-label="Selected because">{r.selectionRule}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      <section aria-labelledby="omitted-title">
        <h2 id="omitted-title">Omitted inputs ({view.omissions.length})</h2>
        {view.omissions.length === 0 ? (
          <p>Every selected input was stored.</p>
        ) : (
          <div className="table-wrap">
            <table className="responsive-table">
              <thead><tr><th scope="col">Path</th><th scope="col">Reason</th><th scope="col">Size</th></tr></thead>
              <tbody>
                {view.omissions.map((o) => (
                  <tr key={`${o.path}:${o.reason}`}>
                    <td className="mono" data-label="Path">{o.path}</td>
                    <td data-label="Reason">{o.reason}</td>
                    <td data-label="Size">{o.size === null ? 'unknown' : formatBytes(o.size)}</td>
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
