// One renderer for gate findings, used by collection pages and the controlled repair demo.
import type { Finding } from '@revenant/contracts';
import type { ReactNode } from 'react';
import { FileIcon, QuestionIcon, QuoteIcon, SearchIcon } from '../components/Icons.tsx';

const STATUS_ICON: Record<Finding['status'], ReactNode> = {
  STATED: <QuoteIcon size={13} />,
  INFERRED: <SearchIcon size={13} />,
  'NO EVIDENCE': <QuestionIcon size={13} />,
};

export const STATUS_HELP: Record<Finding['status'], string> = {
  STATED: 'What a stored record or measured run says, quoted exactly.',
  INFERRED: 'An interpretation of stated records, with its limits.',
  'NO EVIDENCE': 'A question the stored records do not answer.',
};
export const KIND_LABEL: Record<string, string> = {
  module_import: 'Import',
  selection_rationale: 'Reason for a dependency',
  runtime_mismatch: 'Runtime (Node.js or Python)',
  observed_failure: 'Measured failure',
  last_known_good: 'Last known good',
  adapter_mismatch: 'Adapter',
};
const ORIGIN_LABEL: Record<string, string> = {
  repository_record: 'repository record',
  maintainer_statement: 'maintainer statement',
  measured_run: 'measured run in the isolated runner',
};

export function lineLabel(start: number, end: number): string {
  return start === end ? `line ${start}` : `lines ${start}–${end}`;
}

/** `cite` renders the link or button that opens a citation's exact lines. */
export function FindingCard({
  finding: f,
  index,
  cite,
  as = 'li',
}: {
  finding: Finding;
  index: number | null;
  cite: (c: { recordId: string; path: string; startLine: number; endLine: number; sourceKind: string; url: string | null }) => ReactNode;
  as?: 'li' | 'div';
}) {
  const tag = f.status.replace(' ', '-');
  const Tag = as;
  return (
    <Tag {...(index === null ? {} : { id: `finding-${index}` })} className={`panel finding status-${tag}`}>
      <p className="row wrap">
        <span className={`badge status-badge status-${tag}`}>{STATUS_ICON[f.status]}{f.status}</span>
        <span className="hint">{KIND_LABEL[f.kind] ?? f.kind} · {STATUS_HELP[f.status]}</span>
      </p>
      <p className="claim">{f.text}</p>
      {f.status === 'STATED' && <p className="hint">Origin: {ORIGIN_LABEL[f.origin] ?? f.origin}</p>}
      {f.status === 'INFERRED' && (
        <dl className="limits uncertainty">
          <dt>Establishes</dt><dd>{f.uncertainty.establishes}</dd>
          <dt>Does not establish</dt><dd>{f.uncertainty.doesNotEstablish}</dd>
          <dt>Would be weakened by</dt>
          <dd><ul>{f.uncertainty.weakenedBy.map((w) => <li key={w}>{w}</li>)}</ul></dd>
        </dl>
      )}
      {f.status === 'NO EVIDENCE' && (
        <p className="hint">
          Searched {f.searched.records.length} stored record(s); only {f.searched.eligibleSourceKinds.join(', ')} records can answer this. Coverage{' '}
          {f.searched.coverage.partial ? 'partial' : 'complete'}.
        </p>
      )}
      {f.status !== 'NO EVIDENCE' && (
        <ul className="citations">
          {f.citations.map((c) => (
            <li key={c.evidenceId} className="code-block">
              <div className="code-head">
                <FileIcon size={14} />
                {cite(c)}
                <span className="code-kind">{c.sourceKind}</span>
              </div>
              <pre className="excerpt">{c.excerpt}</pre>
            </li>
          ))}
        </ul>
      )}
    </Tag>
  );
}
