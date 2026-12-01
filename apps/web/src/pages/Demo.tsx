// "Try a sample repair": the controlled repair demo for the SYNTHETIC fixture revival-sass-demo. Every result shown comes from a real container run.
import type { DemoInfo, RunView, Verification } from '@revenant/contracts';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api, explainError } from '../api.ts';
import { displayLines } from '../model.ts';
import { FindingCard, lineLabel } from './FindingCards.tsx';
import { CheckIcon, DownloadIcon, LayersIcon, PatchIcon, PlayIcon, ReceiptIcon, ShieldCheckIcon, XIcon } from '../components/Icons.tsx';

type StageState = 'done' | 'current' | 'pending' | 'failed';
const STAGES = ['Provision', 'Before (broken)', 'Patch and after', 'Verdict and receipt'] as const;
const STAGE_TEXT: Record<StageState, string> = { done: 'done', current: 'in progress', pending: 'waiting', failed: 'stopped' };

/** Pipeline stages from the verification's own state and phase. Display only; the verdict comes from the server. */
export function pipelineStages(v: Verification | null): StageState[] {
  if (v === null) return ['pending', 'pending', 'pending', 'pending'];
  const order = ['provisioning', 'before', 'after', 'done'];
  if (v.state === 'running') {
    const at = Math.max(0, order.indexOf(v.phase));
    return STAGES.map((_, i) => (i < at ? 'done' : i === at ? 'current' : 'pending'));
  }
  const reached = [true, v.before !== null, v.after !== null, v.verdict !== null];
  const ok = v.verdict?.verdict === 'restored';
  return reached.map((r, i) => (i === 3 ? (r ? (ok ? 'done' : 'failed') : 'failed') : r ? 'done' : 'pending'));
}

function Pipeline({ v }: { v: Verification | null }) {
  const st = pipelineStages(v);
  const icons = [<LayersIcon key="a" size={15} />, <XIcon key="b" size={15} />, <PatchIcon key="c" size={15} />, <ReceiptIcon key="d" size={15} />];
  return (
    <ol className="pipeline" aria-label="Verification pipeline">
      {STAGES.map((name, i) => (
        <li key={name} className={`stage stage-${st[i]}`} aria-current={st[i] === 'current' ? 'step' : undefined}>
          <span className="stage-node" aria-hidden="true">{st[i] === 'done' ? <CheckIcon size={15} /> : icons[i]}</span>
          <span className="stage-name">{i + 1}. {name}</span>
          <span className="stage-state">{STAGE_TEXT[st[i]!]}</span>
        </li>
      ))}
    </ol>
  );
}

type Load = { kind: 'loading' } | { kind: 'error'; error: ApiError } | { kind: 'ok'; info: DemoInfo };
type Open = { path: string; lines: [number, number] | null } | null;
const asErr = (e: unknown) => (e instanceof ApiError ? e : new ApiError('unknown', 'Unexpected error', 0));
const VERDICT_LABEL: Record<string, string> = {
  restored: 'RESTORED',
  not_reproduced: 'NOT REPRODUCED',
  still_failing: 'STILL FAILING',
  setup_failure: 'SETUP FAILURE',
  integrity_violation: 'INTEGRITY VIOLATION',
};
const PHASE_LABEL: Record<string, string> = {
  provisioning: 'Preparing dependencies (network on, install scripts off)…',
  before: 'Running the required checks on the unmodified fixture (offline)…',
  after: 'Applying the patch to a clean copy and running the same checks (offline)…',
  done: 'Done.',
};

export function Demo({ poll = 1000 }: { poll?: number }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [startError, setStartError] = useState<ApiError | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    setLoad({ kind: 'loading' });
    api.getDemo().then(
      (info) => {
        if (!alive.current) return;
        setLoad({ kind: 'ok', info });
        setVerification(info.current ?? info.latest);
      },
      (e: unknown) => alive.current && setLoad({ kind: 'error', error: asErr(e) }),
    );
    return () => {
      alive.current = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (verification === null || verification.state !== 'running') return;
    const t = setTimeout(() => {
      api.getVerification(verification.id).then((v) => alive.current && setVerification(v), (e: unknown) => alive.current && setStartError(asErr(e)));
    }, poll);
    return () => clearTimeout(t);
  }, [verification, poll]);

  const run = async (): Promise<void> => {
    setStartError(null);
    try {
      const started = await api.startVerification();
      setVerification(await api.getVerification(started.verificationId));
    } catch (e) {
      setStartError(asErr(e));
    }
  };

  const header = (
    <div className="synthetic-hero">
      <p className="badge synthetic">SYNTHETIC FIXTURE</p>
      <h1 tabIndex={-1}>Try a sample repair</h1>
      <p className="synthetic-plain">This example was intentionally broken. REVENANT runs it before and after a prepared fix.</p>
    </div>
  );
  if (load.kind === 'loading') return <>{header}<p role="status">Loading the demo…</p></>;
  if (load.kind === 'error') {
    return (
      <>
        {header}
        <div className="msg error" role="alert">
          <p>The demo could not be loaded ({load.error.code}). {load.error.message} {explainError(load.error.code)}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </div>
      </>
    );
  }
  const { info } = load;
  const running = verification?.state === 'running';
  const cite = (c: { path: string; startLine: number; endLine: number; sourceKind: string }) =>
    c.sourceKind === 'run_log' ? (
      <span className="mono break">{c.path} {lineLabel(c.startLine, c.endLine)} (run log)</span>
    ) : (
      <button type="button" className="linkish mono" onClick={() => setOpen({ path: c.path, lines: [c.startLine, c.endLine] })}>
        {c.path} {lineLabel(c.startLine, c.endLine)}
      </button>
    );

  return (
    <>
      <div className="synthetic-hero">
        <p className="badge synthetic">SYNTHETIC FIXTURE</p>
        <h1 tabIndex={-1}>Try a sample repair</h1>
        <p className="synthetic-plain">This example was intentionally broken. REVENANT runs it before and after a prepared fix.</p>
        <p className="panel synthetic-note">{info.label}</p>
      </div>

      <section aria-labelledby="fixture-title">
        <h2 id="fixture-title">The fixture</h2>
        <p className="hint">
          Snapshot <span className="mono">{info.fixture.treeDigest.slice(0, 16)}</span> (SHA-256 tree digest of the fixture files). Runner image{' '}
          <span className="mono break">{info.image}</span>.
        </p>
        <div className="fixture-workbench">
          <ul className="fixture-tree">
            {info.fixture.files.map((f) => (
              <li key={f.path} className={open?.path === f.path ? 'is-open' : undefined}>
                <button type="button" className="linkish mono" onClick={() => setOpen({ path: f.path, lines: null })}>{f.path}</button>
                <span className="chip-static mono">{f.kind}</span>
              </li>
            ))}
          </ul>
          {open !== null ? (
            <FixtureSource path={open.path} lines={open.lines} onClose={() => setOpen(null)} />
          ) : (
            <div className="fixture-inspector-empty">
              Select any fixture file on the left (or click a citation below) to inspect its exact bytes in the inline viewer.
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="static-title">
        <h2 id="static-title">What the files say (evidence gate)</h2>
        <ol className="findings">
          {info.findings.findings.map((f, i) => <FindingCard key={i} finding={f} index={i} cite={cite} />)}
        </ol>
      </section>

      <section aria-labelledby="run-title" className="pipeline-panel">
        <h2 id="run-title">Run sample repair</h2>
        <p>
          Runs the fixture’s required checks (<span className="mono">npm ci</span>, <span className="mono">npm run build</span>, <span className="mono">npm test</span>, and REVENANT’s
          CSS check) in a fresh, offline, non-root container on Node 24.22.3. Then it applies the patch below to a clean copy and runs the same checks again.
        </p>
        {!info.docker.available && (
          <p className="msg error" role="alert">Runner unavailable: {info.docker.detail}</p>
        )}
        <Pipeline v={verification} />
        <button type="button" className="btn-run" onClick={() => void run()} disabled={running || !info.docker.available}>
          <PlayIcon size={15} />
          {running ? 'Running sample repair…' : 'Run sample repair'}
        </button>
        {startError !== null && <p className="msg error" role="alert">{startError.code}: {startError.message} {explainError(startError.code)}</p>}
        {verification !== null && (
          <p role="status" aria-live="polite" className="msg">
            {verification.state === 'running' ? PHASE_LABEL[verification.phase] : `Verification ${verification.id} finished ${verification.finishedAt ?? ''}.`}
          </p>
        )}
      </section>

      {verification !== null && verification.before !== null && (
        <section aria-labelledby="before-title" className="run-card run-card-before">
          <h2 id="before-title">Before: unmodified fixture</h2>
          <RunPanel verificationId={verification.id} run={verification.before} />
          {verification.observedFailure !== null && verification.observedFailure.status !== 'REJECTED' && (
            <ol className="findings"><FindingCard finding={verification.observedFailure} index={100} cite={cite} /></ol>
          )}
          {verification.observedFailure?.status === 'REJECTED' && (
            <p className="hint">The gate did not publish a failure observation: {verification.observedFailure.errors.map((e) => e.code).join(', ')}.</p>
          )}
        </section>
      )}

      <section aria-labelledby="patch-title">
        <h2 id="patch-title">Minimal patch (preview)</h2>
        <p className="hint">SHA-256 <span className="mono break">{info.patch.sha256}</span>. Written by REVENANT for this fixture. The runner refuses a patch with a different digest or one that changes tests.</p>
        <pre className="diff" aria-label="Patch">
          {info.patch.text.split('\n').map((l, i) => (
            <span key={i} className={l.startsWith('+') && !l.startsWith('+++') ? 'add' : l.startsWith('-') && !l.startsWith('---') ? 'del' : undefined}>
              {l}
              {'\n'}
            </span>
          ))}
        </pre>
      </section>

      {verification !== null && verification.after !== null && (
        <section aria-labelledby="after-title" className="run-card run-card-after">
          <h2 id="after-title">After: patched copy, same checks</h2>
          <RunPanel verificationId={verification.id} run={verification.after} />
          {verification.after.testsUnchanged === true && <p className="hint">Test files unchanged by the patch (checked in the container).</p>}
          <ThemeArtifact run={verification.after} />
        </section>
      )}

      {verification !== null && verification.verdict !== null && (
        <section aria-labelledby="verdict-title" className={`panel verdict verdict-${verification.verdict.verdict}`}>
          <div className="verdict-head">
            <span className="verdict-icon" aria-hidden="true">{verification.verdict.verdict === 'restored' ? <ShieldCheckIcon size={26} /> : <XIcon size={26} />}</span>
            <h2 id="verdict-title">Verdict: {VERDICT_LABEL[verification.verdict.verdict]}</h2>
          </div>
          <p>{verification.verdict.explanation}</p>
          {verification.error !== null && <p className="msg error">{verification.error}</p>}
          {verification.receipt !== null && (
            <p className="row wrap receipt-row">
              <a href={`/api/demo/verifications/${verification.id}/receipt`} download className="button-link">
                <DownloadIcon size={16} />
                Download the verification receipt
              </a>
              <span className="chip-static mono" title={verification.receiptSha256 ?? ''}><ShieldCheckIcon size={13} /> sha256 {verification.receiptSha256?.slice(0, 16)}…</span>
            </p>
          )}
          <p className="hint">This result is for the synthetic fixture only. It says nothing about any real repository.</p>
        </section>
      )}
    </>
  );
}

function RunPanel({ verificationId, run }: { verificationId: string; run: RunView }) {
  return (
    <div className="panel">
      <p className="row wrap">
        <strong className="mono">{run.runId}</strong>
        <span className={`badge status-chip ${run.status === 'passed' ? 'run-pass' : 'run-fail'}`}>{run.status === 'passed' ? <CheckIcon size={13} /> : <XIcon size={13} />}{run.status === 'passed' ? 'ALL CHECKS PASSED' : run.status === 'check_failed' ? `FAILED: ${run.failedCheck}` : run.status.toUpperCase()}</span>
      </p>
      <p className="hint">
        Node {run.environment['node'] ?? '?'} · network interfaces: {run.environment['net'] ?? '?'} · uid {run.environment['uid'] ?? '?'} · {run.startedAt}
      </p>
      <div className="table-wrap">
        <table>
          <thead><tr><th scope="col">Check</th><th scope="col">Exit code</th><th scope="col">Seconds</th><th scope="col">Retained log (SHA-256 of the kept bytes)</th></tr></thead>
          <tbody>
            {run.steps.map((s) => (
              <tr key={s.name}>
                <th scope="row">{s.name}</th>
                <td className={s.exitCode === 0 ? 'state-complete' : 'state-failed'}>{s.exitCode}</td>
                <td>{s.seconds.toFixed(2)}</td>
                <td>
                  <a className="mono" href={`/api/demo/verifications/${verificationId}/logs/${run.runId}/${s.name}`} aria-label={`${s.log.sha256.slice(0, 16)}… retained log of ${s.name}`} title={s.log.sha256}>
                    {s.log.sha256.slice(0, 16)}…
                  </a>{' '}
                  <span className="hint">
                    {s.log.truncated ? `CAPPED: first ${s.log.bytes} of ${s.log.originalBytes} bytes kept` : `${s.log.bytes} bytes, complete`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {run.failedCheck !== null && (
        <details open>
          <summary>Log of the failed check (last lines, display only; the linked retained log is the evidence)</summary>
          <pre className="excerpt">{run.steps.find((s) => s.name === run.failedCheck)?.logTail ?? ''}</pre>
        </details>
      )}
    </div>
  );
}

const HEX = /^#[0-9a-f]{6}$/i;
function ThemeArtifact({ run }: { run: RunView }) {
  const themes = Object.keys(run.css).sort();
  const [theme, setTheme] = useState(themes[0] ?? '');
  if (themes.length === 0) return <p className="hint">No CSS was produced.</p>;
  const css = run.css[theme] ?? '';
  const oracle = (run.oracle ?? {}) as { themes?: Record<string, { missing?: string[]; normalized?: string | null }> };
  const verified = oracle.themes?.[theme]?.missing?.length === 0;
  const accent = /background-color:(#[0-9a-f]{6})/i.exec(oracle.themes?.[theme]?.normalized ?? '')?.[1] ?? null;
  return (
    <div className="panel studio">
      <fieldset className="row wrap radio-pills">
        <legend>Generated theme (after-run output)</legend>
        {themes.map((t) => (
          <label key={t} className={`radio radio-pill${t === theme ? ' is-on' : ''}`}>
            <input type="radio" name="theme" value={t} checked={t === theme} onChange={() => setTheme(t)} /> {t}
          </label>
        ))}
      </fieldset>
      {verified && accent !== null && HEX.test(accent) ? (
        <div className="swatch-frame">
          <svg className="swatch-preview" viewBox="0 0 640 128" role="img" aria-label={`Swatch for ${theme}: ${accent}`} preserveAspectRatio="none">
            <rect width="640" height="128" rx="8" fill={accent} />
            <rect x="20" y="44" width="230" height="48" rx="6" fill="rgba(0,0,0,0.72)" />
            <text x="38" y="75" fill="#ffffff" fontSize="17" fontFamily="ui-monospace, monospace">{theme} · {accent}</text>
          </svg>
        </div>
      ) : (
        <p className="hint">The CSS check did not confirm this theme, so no preview is shown.</p>
      )}
      <div className="code-block">
        <div className="code-head"><span className="mono">{theme}.css</span><span className="code-kind">CSS output, line breaks added for reading</span></div>
        <pre className="excerpt" aria-label={`${theme}.css`}>{css.replace(/;(?!\n)/g, ';\n').replace(/\{(?!\n)/g, '{\n').replace(/\}(?!\n)/g, '}\n')}</pre>
      </div>
    </div>
  );
}

function FixtureSource({ path, lines, onClose }: { path: string; lines: [number, number] | null; onClose: () => void }) {
  const [file, setFile] = useState<{ content: string; contentDigest: string } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  useEffect(() => {
    let alive = true;
    setFile(null);
    setError(null);
    api.getDemoFile(path).then((f) => alive && setFile(f), (e: unknown) => alive && setError(asErr(e)));
    return () => {
      alive = false;
    };
  }, [path]);
  useEffect(() => {
    if (file !== null && lines !== null) document.getElementById(`D${lines[0]}`)?.scrollIntoView?.({ block: 'center' });
  }, [file, lines]);
  return (
    <div className="panel fixture-inspector-panel" role="region" aria-label={`Fixture file ${path}`}>
      <p className="row wrap">
        <strong className="mono">{path}</strong>
        <span className="hint">{lines === null ? '' : `Selected ${lineLabel(lines[0], lines[1])}`}</span>
        <button type="button" className="btn-ghost" onClick={onClose}>Close</button>
      </p>
      {error !== null && <p className="msg error" role="alert">{error.code}: {error.message}</p>}
      {file === null && error === null && <p role="status">Loading…</p>}
      {file !== null && (
        <div className="source" tabIndex={0}>
          <table>
            <tbody>
              {displayLines(file.content).map((t, i) => {
                const n = i + 1;
                const on = lines !== null && n >= lines[0] && n <= lines[1];
                return (
                  <tr key={n} id={`D${n}`} className={on ? 'selected' : undefined}>
                    <td className="ln"><span className="hint">{n}</span></td>
                    <td className="code">{t === '' ? '\u200b' : t}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
