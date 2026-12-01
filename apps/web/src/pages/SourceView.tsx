import type { RecordViewData } from '@revenant/contracts';
import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { ApiError, api, explainError } from '../api.ts';
import { Link, navigate } from '../router.tsx';
import { displayLines, formatBytes, shortSha } from '../model.ts';
import { ExternalIcon, FileIcon, ShieldAlertIcon, ShieldCheckIcon } from '../components/Icons.tsx';

interface Props {
  readonly recordId: string;
  readonly collectionId: string | null;
  readonly lines: readonly [number, number] | null;
}

export function SourceView({ recordId, collectionId, lines }: Props) {
  const [record, setRecord] = useState<RecordViewData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const anchor = useRef<number | null>(lines?.[0] ?? null);

  useEffect(() => {
    let alive = true;
    setRecord(null);
    setError(null);
    api.getRecord(recordId, collectionId).then(
      (r) => alive && setRecord(r),
      (e: unknown) => alive && setError(e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected error', 0)),
    );
    return () => {
      alive = false;
    };
  }, [recordId, collectionId]);

  const all = record === null ? [] : displayLines(record.content);
  const sel = lines !== null && lines[0] <= all.length ? ([lines[0], Math.min(lines[1], all.length)] as const) : null;

  useEffect(() => {
    if (sel === null || record === null) return;
    document.getElementById(`L${sel[0]}`)?.scrollIntoView?.({ block: 'center' });
  }, [record, sel?.[0]]);

  if (error !== null) {
    return (
      <>
        <h1 tabIndex={-1}>Source unavailable</h1>
        <p className="msg error">{error.code}: {error.message} {explainError(error.code)}</p>
      </>
    );
  }
  if (record === null) return <h1 tabIndex={-1}>Loading source…</h1>;

  const base = `/records/${recordId}${collectionId === null ? '' : `?collection=${collectionId}`}`;
  const withLines = (a: number, b: number): string => `${base}${collectionId === null ? '?' : '&'}lines=${a === b ? a : `${a}-${b}`}`;
  const select = (n: number, e: MouseEvent<HTMLButtonElement>): void => {
    if (e.shiftKey && anchor.current !== null) {
      const a = Math.min(anchor.current, n);
      const b = Math.max(anchor.current, n);
      navigate(withLines(a, b), true);
    } else {
      anchor.current = n;
      navigate(withLines(n, n), true);
    }
  };
  const gh = record.githubUrl === null ? null : sel === null ? record.githubUrl : `${record.githubUrl}#L${sel[0]}${sel[1] === sel[0] ? '' : `-L${sel[1]}`}`;
  const crlf = record.content.includes('\r\n');

  return (
    <>
      {collectionId !== null && (
        <p className="back-bar">
          <Link to={`/collections/${collectionId}`} className="btn-ghost">← Back to collection</Link>
        </p>
      )}
      <div className="collection-hero">
        <p className="eyebrow">Stored record inspector</p>
        <h1 tabIndex={-1} className="mono break">{record.path}</h1>
        <dl className="facts">
          <div>
            <dt>Integrity</dt>
            <dd>
              {record.integrity === 'verified' ? 'Stored bytes still match their recorded digest and git blob SHA.' : 'Stored bytes no longer match the recorded digest. Do not rely on this text.'}
            </dd>
          </div>
          <div><dt>Commit</dt><dd className="mono">{shortSha(record.snapshotSha)}</dd></div>
          <div><dt>Repository ID</dt><dd className="mono">{record.repositoryId}</dd></div>
          <div><dt>Size</dt><dd>{formatBytes(record.sizeBytes)}, {all.length} lines{crlf ? ', CRLF line endings' : ''}</dd></div>
          <div><dt>Author</dt><dd>Unknown (file contents do not establish authorship)</dd></div>
          <div><dt>SHA-256</dt><dd className="mono break">{record.contentDigest}</dd></div>
          <div><dt>Git blob</dt><dd className="mono break">{record.gitBlobSha}</dd></div>
        </dl>
      </div>
      <div className="code-frame">
        <div className="code-bar">
          <span className="code-path mono break"><FileIcon size={15} />{record.path}</span>
          <span className={`state shield ${record.integrity === 'verified' ? 'state-complete' : 'state-failed'}`}>
            {record.integrity === 'verified' ? <ShieldCheckIcon size={14} /> : <ShieldAlertIcon size={14} />}
            {record.integrity === 'verified' ? 'Verified' : 'FAILED'}
          </span>
          <span className="chip-static mono" title={record.contentDigest}>sha256 {record.contentDigest.slice(0, 12)}…</span>
          <span className="chip-static">{all.length} line(s)</span>
          {gh !== null ? (
            <a href={gh} target="_blank" rel="noopener noreferrer" className="btn-ghost">
              <ExternalIcon size={14} />
              Open on GitHub at this commit{sel === null ? '' : ' and lines'}
            </a>
          ) : (
            <span className="hint">GitHub link available when opened from a collection.</span>
          )}
        </div>
        <p className="code-status" role="status" aria-live="polite">{sel === null ? 'No lines selected. Click a line number; shift-click to extend.' : `Selected lines ${sel[0]}${sel[1] === sel[0] ? '' : `–${sel[1]}`}.`}</p>
      <div className="source" role="region" aria-label={`Source of ${record.path}`} tabIndex={0}>
        <table>
          <tbody>
            {all.map((text, i) => {
              const n = i + 1;
              const on = sel !== null && n >= sel[0] && n <= sel[1];
              return (
                <tr key={n} id={`L${n}`} className={on ? 'selected' : undefined} aria-selected={on || undefined}>
                  <td className="ln">
                    <button type="button" onClick={(e) => select(n, e)} aria-label={`Select line ${n}`}>
                      {n}
                    </button>
                  </td>
                  <td className="code">{text === '' ? '\u200b' : text}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>
    </>
  );
}
