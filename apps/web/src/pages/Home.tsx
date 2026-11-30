import { parseRepositoryUrl } from '@revenant/contracts';
import type { CollectionSummary } from '@revenant/contracts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, api, explainError } from '../api.ts';
import { Link, navigate } from '../router.tsx';
import { ORIGIN_LABEL, formatTime, shortSha } from '../model.ts';

const POLL_MS = 1000;
const POLL_LIMIT = 90;

export function Home({ sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }: { sleep?: (ms: number) => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<CollectionSummary[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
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

  return (
    <>
      <h1 tabIndex={-1}>Investigate a repository</h1>
      <p className="lede">REVENANT reads a public GitHub repository, pins its current commit, and shows exactly what it collected and what it could not establish.</p>

      <form className="panel" onSubmit={onSubmit} noValidate aria-describedby="import-help">
        <label htmlFor="repo-url">Public GitHub repository URL</label>
        <div className="row">
          <input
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

      <section className="panel demo-card" aria-labelledby="demo-card-title">
        <p className="badge synthetic">SYNTHETIC FIXTURE</p>
        <h2 id="demo-card-title">Try a sample repair</h2>
        <p>This example was intentionally broken. REVENANT runs it before and after a prepared fix. It is not a real-world failure that REVENANT discovered.</p>
        <Link to="/demo" className="button-link">
          Open sample repair
        </Link>
      </section>

      <section aria-labelledby="collections-title">
        <h2 id="collections-title">Stored collections</h2>
        {listError !== null && <p className="msg error">{listError}</p>}
        {list === null && listError === null && <p>Loading…</p>}
        {list !== null && list.length === 0 && <p>No collections yet. Import a repository above.</p>}
        {list !== null && list.length > 0 && (
          <div className="table-wrap">
            <table>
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
                {list.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link to={`/collections/${c.id}`}>{c.repository ?? '(not resolved)'}</Link>
                    </td>
                    <td>{c.status}</td>
                    <td>{ORIGIN_LABEL[c.dataOrigin] ?? c.dataOrigin}</td>
                    <td className="mono">{shortSha(c.pinnedSha)}</td>
                    <td>{formatTime(c.collectedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
