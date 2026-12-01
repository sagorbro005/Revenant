import { parseRepositoryUrl } from '@revenant/contracts';
import type { CollectionSummary } from '@revenant/contracts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, api, explainError } from '../api.ts';
import { Link, navigate } from '../router.tsx';
import { ORIGIN_LABEL, formatTime, shortSha } from '../model.ts';
import { ArrowRightIcon, CheckIcon, CopyIcon, FlaskIcon, GithubIcon, PatchIcon, SearchIcon, XIcon } from '../components/Icons.tsx';

/** One-click examples for the URL field. Choosing one only fills the field; nothing is imported until the user submits. */
export const EXAMPLES = ['sass/node-sass-middleware', 'expressjs/cors', 'sagorbro005/prompt-lab'] as const;
/** Short labels for the origin filter. Different wording from the table pills, so they are never confused with data. */
const ORIGIN_FILTER: Record<string, string> = { live_github: 'Live reads', recorded_github: 'Recorded captures', synthetic_fixture: 'Synthetic fixtures' };

function CopySha({ sha, repo }: { sha: string; repo: string }) {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard?.writeText(sha).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <button type="button" className="icon-btn" onClick={copy} aria-label={`Copy pinned commit of ${repo}`} title={sha}>
      {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
    </button>
  );
}

const POLL_MS = 1000;
const POLL_LIMIT = 90;

export function Home({ sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }: { sleep?: (ms: number) => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<CollectionSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [originFilter, setOriginFilter] = useState('all');
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    api.listCollections().then(
      (r) => alive.current && setList(r.collections),
      (e: unknown) => alive.current && setListError(e instanceof ApiError ? `${e.code}: ${e.message}` : 'Could not load collections.'),
    );
    return () => {
      alive.current = false;
    };
  }, []);

  const onSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    const parsed = parseRepositoryUrl(url.trim());
    if (!parsed.ok) {
      setMessage({ kind: 'error', text: `This URL is not accepted (${parsed.code}). ${explainError('invalid_repository_url')}` });
      return;
    }
    setBusy(true);
    setMessage({ kind: 'info', text: `Importing ${parsed.owner}/${parsed.name} from GitHub (read-only)…` });
    try {
      const started = await api.startImport(url.trim());
      if (started.shared) setMessage({ kind: 'info', text: 'An import of this repository is already running. Waiting for it…' });
      for (let i = 0; i < POLL_LIMIT; i += 1) {
        const view = await api.getCollection(started.collectionId);
        if (view.status !== 'running') {
          navigate(`/collections/${view.id}`);
          return;
        }
        await sleep(POLL_MS);
        if (!alive.current) return;
      }
      setMessage({ kind: 'info', text: 'The import is still running. Refresh this page in a minute to see it in the list.' });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : 'unknown';
      setMessage({ kind: 'error', text: `Import failed (${code}). ${err instanceof ApiError ? explainError(code) : ''}` });
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const shown = (list ?? []).filter((c) => {
    const q = query.trim().toLowerCase();
    const text = `${c.repository ?? ''} ${c.id} ${c.pinnedSha ?? ''}`.toLowerCase();
    return (q === '' || text.includes(q)) && (statusFilter === 'all' || c.status === statusFilter) && (originFilter === 'all' || c.dataOrigin === originFilter);
  });
  const statuses = [...new Set((list ?? []).map((c) => c.status))].sort();
  const origins = [...new Set((list ?? []).map((c) => c.dataOrigin))].sort();
  return (
    <>
      <div className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Forensic workbench</p>
          <h1 tabIndex={-1}>Investigate a repository</h1>
          <p className="lede">REVENANT reads a public GitHub repository, pins its current commit, and shows exactly what it collected and what it could not establish.</p>
        </div>
        <div className="hero-grid">
          <form className="panel card-import" onSubmit={onSubmit} noValidate aria-describedby="import-help">
            <label htmlFor="repo-url">Public GitHub repository URL</label>
            <div className="input-bar">
              <GithubIcon size={18} className="input-icon" />
              <input
                ref={input}
                id="repo-url"
                name="url"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://github.com/owner/repo"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={busy}
                required
              />
              <button type="submit" disabled={busy || url.trim() === ''}>
                {busy ? 'Importing…' : 'Import repository'}
              </button>
            </div>
            <div className="chips" role="group" aria-label="Example repositories">
              <span className="chips-label">Try:</span>
              {EXAMPLES.map((e) => (
                <button
                  key={e}
                  type="button"
                  className="chip mono"
                  disabled={busy}
                  aria-label={`Fill in ${e}`}
                  onClick={() => {
                    setUrl(`https://github.com/${e}`);
                    setMessage(null);
                    input.current?.focus();
                  }}
                >
                  {e}
                </button>
              ))}
            </div>
            {busy && (
              <div className="progress" role="progressbar" aria-label="Import in progress" aria-busy="true">
                <span className="progress-bar" />
              </div>
            )}
            <p className="investigation-only">
              <strong>Static investigation only:</strong> imported repository code is never executed or automatically repaired.
            </p>
            <p id="import-help" className="hint">
              Read-only GitHub requests. Without a token GitHub allows 60 requests per hour; one import uses about 6 to 36.
            </p>
            <p role="status" aria-live="polite" className={message?.kind === 'error' ? 'msg error' : 'msg'}>
              {message?.text ?? ''}
            </p>
          </form>
          <section className="panel demo-card spotlight" aria-labelledby="demo-card-title">
            <p className="badge synthetic">SYNTHETIC FIXTURE</p>
            <h2 id="demo-card-title">Try a sample repair</h2>
            <p>This example was intentionally broken. REVENANT runs it before and after a prepared fix. It is not a real-world failure that REVENANT discovered.</p>
            <ol className="mini-flow" aria-label="Sample repair flow">
              <li className="flow-bad"><XIcon size={15} /> Broken Node 24 build</li>
              <li className="flow-patch"><PatchIcon size={15} /> Minimal patch</li>
              <li className="flow-good"><CheckIcon size={15} /> Verified restore</li>
            </ol>
            <Link to="/demo" className="button-link">
              <FlaskIcon size={16} />
              Open sample repair
              <ArrowRightIcon size={16} />
            </Link>
          </section>
        </div>
      </div>
      <section aria-labelledby="collections-title" className="workbench">
        <h2 id="collections-title">Stored collections</h2>
        {listError !== null && <p className="msg error">{listError}</p>}
        {list === null && listError === null && <p>Loading…</p>}
        {list !== null && list.length === 0 && <p>No collections yet. Import a repository above.</p>}
        {list !== null && list.length > 0 && (
          <>
            <div className="filter-bar">
              <div className="field grow">
                <label htmlFor="collection-filter">Filter collections</label>
                <div className="input-bar compact">
                  <SearchIcon size={16} className="input-icon" />
                  <input id="collection-filter" type="search" placeholder="Repository, collection ID or SHA" value={query} onChange={(e) => setQuery(e.target.value)} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="status-filter">Status</label>
                <select id="status-filter" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">Any status</option>
                  {statuses.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="origin-filter">Data origin</label>
                <select id="origin-filter" value={originFilter} onChange={(e) => setOriginFilter(e.target.value)}>
                  <option value="all">Any origin</option>
                  {origins.map((x) => <option key={x} value={x}>{ORIGIN_FILTER[x] ?? x}</option>)}
                </select>
              </div>
            </div>
            <p className="hint" aria-live="polite">Showing {shown.length} of {list.length} collection(s).</p>
            {shown.length === 0 ? (
              <p className="panel">No collection matches these filters.</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">Repository</th>
                      <th scope="col">Status</th>
                      <th scope="col">Data origin</th>
                      <th scope="col">Pinned commit</th>
                      <th scope="col">Started</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <Link to={`/collections/${c.id}`}>{c.repository ?? '(not resolved)'}</Link>
                        </td>
                        <td><span className={`pill pill-status-${c.status}`}>{c.status}</span></td>
                        <td><span className={`pill origin-${c.dataOrigin}`}>{ORIGIN_LABEL[c.dataOrigin] ?? c.dataOrigin}</span></td>
                        <td className="sha-cell">
                          <span className="mono">{shortSha(c.pinnedSha)}</span>
                          {c.pinnedSha !== null && <CopySha sha={c.pinnedSha} repo={c.repository ?? c.id} />}
                        </td>
                        <td>{formatTime(c.collectedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>
    </>
  );
}
