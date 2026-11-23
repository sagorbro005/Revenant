// Component tests. API responses below are SYNTHETIC test data shaped by the shared contracts.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.tsx';
import { matchRoute, parseLines } from '../src/router.tsx';
import { displayLines, unknowns } from '../src/model.ts';

const SHA = 'f6c19edc966b73805c16755aabd201eef4fcc377';
const COL = 'col_4cc22a15c31f4efdecce3016';
const REC = 'rec_4fcfbc9a44e90b21a21823e3';
const H64 = 'a'.repeat(64);

const view = {
  id: COL, status: 'completed', dataOrigin: 'live_github', collectorVersion: 'ingest/1',
  limits: { commits: 100, tags: 30, releases: 20, files: 30, fileBytes: 102400 },
  startedAt: '2026-11-22T16:31:01.666Z', collectedAt: '2026-11-22T16:31:11.017Z', capturedAt: '2026-11-22T16:31:05.548Z', replaySource: null,
  repository: { providerId: 'github:18288647', fullName: 'sass/node-sass-middleware', defaultBranch: 'master', archived: true, licenseSpdx: 'MIT' },
  pinnedSha: SHA, snapshotId: 'snap_x', completeness: 'partial', suitableForRepair: false,
  suitableForRepairReason: 'Bounded file selection for static analysis. Repair verification needs the exact full snapshot in the isolated runner.',
  fingerprints: { content: H64, observation: H64, outcome: H64 }, requestsUsed: 6, rateLimitObserved: null, error: null,
  coverage: [
    { source: 'repository', state: 'complete', requested: null, returned: 1, note: 'ok', errorCode: null },
    { source: 'commits', state: 'truncated', requested: 100, returned: 100, note: 'More commits exist beyond the collected window.', errorCode: null },
    { source: 'tags', state: 'complete', requested: 30, returned: 20, note: 'All tags were returned.', errorCode: null },
    { source: 'releases', state: 'complete', requested: 20, returned: 16, note: 'ok', errorCode: null },
    { source: 'files', state: 'partial', requested: 30, returned: 6, note: '6 stored, 1 omitted', errorCode: null },
    { source: 'issues', state: 'not_collected', requested: null, returned: null, note: 'Not collected in this version.', errorCode: null },
    { source: 'pull_requests', state: 'not_collected', requested: null, returned: null, note: 'Not collected in this version.', errorCode: null },
    { source: 'ci_runs', state: 'not_collected', requested: null, returned: null, note: 'Not collected in this version.', errorCode: null },
  ],
  commitsInWindow: 100,
  omissions: [{ path: 'package-lock.json', reason: 'too_large', size: 204800, gitBlobSha: 'b'.repeat(40) }],
  omissionCounts: { too_large: 1 },
  tags: [{ name: 'v1.1.0', commitSha: SHA, observedAt: '2026-11-22T16:31:09.610Z' }],
  releases: [{ providerId: 'github:release:1', tagName: 'v1.1.0', name: 'One', prerelease: false, publishedAt: '2023-09-24T08:24:04Z', tagCommitSha: null, observedAt: '2026-11-22T16:31:09.610Z' }],
};
const records = { collectionId: COL, records: [{ recordId: REC, path: 'LICENSE', kind: 'license', selectionRule: 'root license', position: 0, sizeBytes: 60, contentDigest: H64, gitBlobSha: 'c'.repeat(40), githubUrl: `https://github.com/sass/node-sass-middleware/blob/${SHA}/LICENSE` }] };
const record = {
  recordId: REC, repositoryId: 'github:18288647', snapshotSha: SHA, path: 'LICENSE',
  content: 'line one\r\nline two <script>alert(1)</script>\r\nline three\r\n', contentDigest: H64, gitBlobSha: 'c'.repeat(40), sizeBytes: 60,
  author: null, integrity: 'verified', collectionId: COL, githubUrl: `https://github.com/sass/node-sass-middleware/blob/${SHA}/LICENSE`,
};

const citation = (path: string, line: number, excerpt: string) => ({
  evidenceId: 'ev_' + 'd'.repeat(24), recordId: REC, repositoryId: 'github:18288647', snapshotSha: SHA, sourceKind: 'source_file',
  path, startLine: line, endLine: line, contentDigest: H64, excerpt, url: `https://github.com/sass/node-sass-middleware/blob/${SHA}/${path}#L${line}`,
});
const findings = {
  collectionId: COL, analyzerVersion: 'analysis/1', snapshotSha: SHA,
  coverage: { partial: true, description: 'Bounded collection: 4 gate-eligible stored file(s); issues not collected.' },
  subjects: ['node-sass'], notes: [],
  findings: [
    { status: 'STATED', kind: 'module_import', origin: 'repository_record', text: 'Repository record: middleware.js line 3 imports "node-sass" at revision f6c19edc966b.', citations: [citation('middleware.js', 3, "var sass = require('node-sass'),")] },
    { status: 'INFERRED', kind: 'runtime_mismatch', relation: 'documented_runtime_differs', text: 'README.md line 5 declares Node.js 20; ci.yml line 10 declares Node.js 24.',
      uncertainty: { establishes: 'The two records declare different Node.js majors.', doesNotEstablish: 'It does not establish that any build failed.', weakenedBy: ['A newer documentation line'] },
      citations: [{ ...citation('README.md', 5, 'Requires Node.js 20.'), sourceKind: 'documentation' }, { ...citation('ci.yml', 10, 'node-version: 24'), sourceKind: 'ci_config', evidenceId: 'ev_' + 'e'.repeat(24) }] },
    { status: 'NO EVIDENCE', kind: 'selection_rationale', text: 'No accepted decision record states why node-sass was chosen.',
      searched: { repositoryId: 'github:18288647', snapshotSha: SHA, eligibleSourceKinds: ['decision_record'], records: [{ recordId: REC, sourceKind: 'source_file', path: 'middleware.js', result: 'not_eligible' }], coverage: { partial: true, description: 'Bounded collection.' } } },
  ],
  suppressed: [{ kind: 'module_import', subject: 'node-sass', evidenceIds: [], pointers: [{ recordId: REC, path: 'old.js', startLine: 2, endLine: 2 }], errors: [{ code: 'meaning_mismatch', detail: 'Inside a block comment.' }], why: 'This line mentions the dependency, but the gate could not establish it as a top-level import.' }],
  unlistedRejectionCount: 4,
  skippedCandidateCount: 2,
  steps: [
    { order: 1, id: 'reproduce', title: 'Reproduce the current state in an isolated runner', rationale: 'Start from a recorded result.', basis: [{ type: 'coverage', source: 'ci_runs' }], expectedOutcome: 'Exit codes and logs.', verification: 'Same outcome in a fresh container.', availability: 'not_available', availabilityNote: 'Not available for imported repositories in this version (static analysis only).' },
    { order: 2, id: 'runtime-1', title: 'Decide which Node.js major the project targets', rationale: 'They differ.', basis: [{ type: 'finding', index: 1 }], expectedOutcome: 'One major.', verification: 'Checks pass.', availability: 'proposed', availabilityNote: 'A decision for a person.' },
  ],
};

type Handler = (url: string, init?: RequestInit) => { status: number; body: unknown };
let handler: Handler;
const calls: Array<{ url: string; method: string }> = [];

beforeEach(() => {
  calls.length = 0;
  handler = (url) => {
    if (url === '/api/collections') return { status: 200, body: { collections: [{ id: COL, status: 'completed', dataOrigin: 'live_github', repository: 'sass/node-sass-middleware', pinnedSha: SHA, collectedAt: view.startedAt, completeness: 'partial' }] } };
    if (url === `/api/collections/${COL}`) return { status: 200, body: view };
    if (url === `/api/collections/${COL}/records`) return { status: 200, body: records };
    if (url === `/api/collections/${COL}/findings`) return { status: 200, body: findings };
    if (url.startsWith(`/api/records/${REC}`)) return { status: 200, body: record };
    return { status: 404, body: { error: { code: 'not_found', message: 'No such route.' } } };
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function at(path: string) {
  window.history.replaceState(null, '', path);
  return render(<App />);
}

describe('router', () => {
  it('matches the four routes and validates IDs and line ranges', () => {
    expect(matchRoute('/', '')).toEqual({ name: 'home' });
    expect(matchRoute('/demo', '')).toEqual({ name: 'demo' });
    expect(matchRoute(`/collections/${COL}`, '')).toEqual({ name: 'collection', id: COL });
    expect(matchRoute(`/records/${REC}`, `?collection=${COL}&lines=3-5`)).toEqual({ name: 'record', recordId: REC, collectionId: COL, lines: [3, 5] });
    expect(matchRoute(`/records/${REC}`, '?collection=../x&lines=9-2')).toEqual({ name: 'record', recordId: REC, collectionId: null, lines: null });
    expect(matchRoute('/collections/../etc', '').name).toBe('not_found');
    expect(parseLines('0')).toBeNull();
    expect(parseLines('7')).toEqual([7, 7]);
  });
});

describe('Home', () => {
  it('rejects an invalid URL before any request, with the parser’s reason', async () => {
    at('/');
    fireEvent.change(screen.getByLabelText('Public GitHub repository URL'), { target: { value: 'https://github.com.evil.test/a/b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import repository' }));
    expect(await screen.findByText(/not accepted \(unsupported_host\)/)).toBeTruthy();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('starts an import, waits for it, then opens the collection', async () => {
    let polls = 0;
    const base = handler;
    handler = (url, init) => {
      if (url === '/api/imports' && init?.method === 'POST') return { status: 202, body: { collectionId: COL, status: 'running', dataOrigin: 'live_github', shared: false } };
      if (url === `/api/collections/${COL}`) {
        polls += 1;
        return { status: 200, body: polls < 2 ? { ...view, status: 'running' } : view };
      }
      return base(url, init);
    };
    at('/');
    fireEvent.change(screen.getByLabelText('Public GitHub repository URL'), { target: { value: 'https://github.com/sass/node-sass-middleware' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import repository' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'sass/node-sass-middleware' }, { timeout: 4000 })).toBeTruthy();
    expect(window.location.pathname).toBe(`/collections/${COL}`);
  });

  it('shows the API error code and an explanation when GitHub rate limits', async () => {
    const base = handler;
    handler = (url, init) =>
      url === '/api/imports' ? { status: 202, body: { collectionId: COL, status: 'running', dataOrigin: 'live_github', shared: false } }
      : url === `/api/collections/${COL}` ? { status: 200, body: { ...view, status: 'failed', error: { code: 'rate_limited', detail: 'GitHub rate limit reached.' } } }
      : base(url, init);
    at('/');
    fireEvent.change(screen.getByLabelText('Public GitHub repository URL'), { target: { value: 'https://github.com/a/b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import repository' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/rate_limited.*60 requests per hour/);
  });

  it('lists stored collections with their data origin, and a prominent synthetic demo entry', async () => {
    at('/');
    expect(await screen.findByRole('link', { name: 'sass/node-sass-middleware' })).toBeTruthy();
    expect(screen.getByText('Live GitHub read')).toBeTruthy();
    const card = screen.getByRole('region', { name: 'Controlled repair demo' });
    expect(within(card).getByText('SYNTHETIC FIXTURE')).toBeTruthy();
    expect(within(card).getByText(/not a real-world failure/)).toBeTruthy();
  });
});

describe('Collection page', () => {
  it('shows real metadata, all coverage rows, and the Not known section from coverage', async () => {
    at(`/collections/${COL}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'sass/node-sass-middleware' })).toBeTruthy();
    expect(screen.getByText(SHA)).toBeTruthy();
    expect(screen.getByText(/Bounded file selection/)).toBeTruthy();
    const coverage = screen.getByRole('region', { name: 'Coverage' });
    expect(within(coverage).getAllByRole('row')).toHaveLength(9); // header + 8 sources
    expect(within(coverage).getAllByText('Not collected')).toHaveLength(3);
    const unknown = screen.getByRole('region', { name: 'Not known' });
    expect(within(unknown).getByText(/last known good revision is unknown/)).toBeTruthy();
    expect(within(unknown).getByText(/Only 100 were collected/)).toBeTruthy();
    expect(within(unknown).getByText(/1 selected input\(s\) were not stored/)).toBeTruthy();
    expect(within(unknown).getByText(/file contents do not establish who wrote/)).toBeTruthy();
    expect(await within(screen.getByRole('region', { name: 'Findings' })).findByText(/imports "node-sass"/)).toBeTruthy();
    expect(screen.getByText('unknown (tag not in this collection)')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'LICENSE' }).getAttribute('href')).toBe(`/records/${REC}?collection=${COL}`);
  });

  it('shows a failed collection as failed, with everything unknown', async () => {
    handler = (url) => (url === `/api/collections/${COL}` ? { status: 200, body: { ...view, status: 'failed', error: { code: 'rate_limited', detail: 'x' } } } : { status: 200, body: { collectionId: COL, records: [] } });
    at(`/collections/${COL}`);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/nothing about the repository is established/)).toBeTruthy();
  });

  it('refuses to render a response that does not match the contract', async () => {
    handler = (url) => (url === `/api/collections/${COL}` ? { status: 200, body: { ...view, suitableForRepair: true } } : { status: 200, body: records });
    at(`/collections/${COL}`);
    expect(await screen.findByText(/invalid_response/)).toBeTruthy();
    expect(screen.queryByText(SHA)).toBeNull();
  });
});

describe('Collection page: the file list never fails silently', () => {
  const filesRegion = () => screen.getByRole('region', { name: /Stored source files/ });
  const withRecords = (r: (url: string) => { status: number; body: unknown } | 'network') => {
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push({ url, method: 'GET' });
      if (url === `/api/collections/${COL}`) return new Response(JSON.stringify(view), { status: 200 });
      if (url.endsWith('/findings')) return new Response(JSON.stringify(findings), { status: 200 });
      const out = r(url);
      if (out === 'network') throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(out.body), { status: out.status });
    });
  };

  it('network failure: shows an error with retry, never "No files were stored"', async () => {
    withRecords(() => 'network');
    at(`/collections/${COL}`);
    expect(await within(await screen.findByRole('region', { name: /Stored source files/ })).findByRole('alert')).toBeTruthy();
    expect(filesRegion().textContent).toMatch(/network_error/);
    expect(filesRegion().textContent).toMatch(/does not mean the collection stored no files/);
    expect(filesRegion().textContent).not.toMatch(/No files were stored/);
    expect(screen.getByRole('heading', { level: 1, name: 'sass/node-sass-middleware' })).toBeTruthy(); // the rest of the page still renders
  });

  it('server failure: shows the API error code', async () => {
    withRecords(() => ({ status: 500, body: { error: { code: 'internal_error', message: 'Internal error.' } } }));
    at(`/collections/${COL}`);
    await screen.findByRole('heading', { level: 1, name: 'sass/node-sass-middleware' });
    expect(await within(filesRegion()).findByText(/internal_error/)).toBeTruthy();
    expect(filesRegion().textContent).not.toMatch(/No files were stored/);
  });

  it('schema mismatch: refuses the response instead of showing an empty list', async () => {
    withRecords(() => ({ status: 200, body: { collectionId: COL, records: [{ recordId: REC, path: 'LICENSE' }] } }));
    at(`/collections/${COL}`);
    await screen.findByRole('heading', { level: 1, name: 'sass/node-sass-middleware' });
    expect(await within(filesRegion()).findByText(/invalid_response/)).toBeTruthy();
    expect(within(filesRegion()).queryByRole('link')).toBeNull();
    expect(filesRegion().textContent).not.toMatch(/No files were stored/);
  });

  it('retry: a failed load can be retried and then succeeds', async () => {
    let attempts = 0;
    withRecords(() => (++attempts === 1 ? 'network' : { status: 200, body: records }));
    at(`/collections/${COL}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry loading files' }));
    expect(await within(filesRegion()).findByRole('link', { name: 'LICENSE' })).toBeTruthy();
    expect(attempts).toBe(2);
    expect(within(filesRegion()).queryByRole('alert')).toBeNull();
  });

  it('genuine empty list: only a successful, schema-valid empty response says no files were stored', async () => {
    withRecords(() => ({ status: 200, body: { collectionId: COL, records: [] } }));
    at(`/collections/${COL}`);
    expect(await within(await screen.findByRole('region', { name: /Stored source files/ })).findByText('No files were stored by this collection.')).toBeTruthy();
    expect(within(filesRegion()).queryByRole('alert')).toBeNull();
  });

  it('loading: shows a loading state while the list is pending', async () => {
    let resolveFetch!: (r: Response) => void;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url === `/api/collections/${COL}`) return new Response(JSON.stringify(view), { status: 200 });
      if (url.endsWith('/findings')) return new Response(JSON.stringify(findings), { status: 200 });
      return new Promise<Response>((r) => { resolveFetch = r; });
    });
    at(`/collections/${COL}`);
    await screen.findByRole('heading', { level: 1, name: 'sass/node-sass-middleware' });
    expect(within(filesRegion()).getByText('Loading the file list…')).toBeTruthy();
    expect(filesRegion().textContent).not.toMatch(/No files were stored/);
    resolveFetch(new Response(JSON.stringify(records), { status: 200 }));
    expect(await within(filesRegion()).findByRole('link', { name: 'LICENSE' })).toBeTruthy();
  });
});

describe('Findings on the collection page', () => {
  const region = () => screen.getByRole('region', { name: 'Findings' });
  const ready = () => screen.findByRole('heading', { level: 1, name: 'sass/node-sass-middleware' });

  it('shows each status as text, the gate text, and citations that open the exact lines', async () => {
    at(`/collections/${COL}`);
    await ready();
    expect(await within(region()).findByText(/imports "node-sass"/)).toBeTruthy();
    expect(within(region()).getByText('STATED')).toBeTruthy();
    expect(within(region()).getByText('INFERRED')).toBeTruthy();
    expect(within(region()).getByText('NO EVIDENCE')).toBeTruthy();
    const link = within(region()).getByRole('link', { name: 'middleware.js line 3' });
    expect(link.getAttribute('href')).toBe(`/records/${REC}?collection=${COL}&lines=3`);
    expect(within(region()).getByText("var sass = require('node-sass'),")).toBeTruthy();
  });

  it('shows INFERRED limits and the NO EVIDENCE search scope', async () => {
    at(`/collections/${COL}`);
    await ready();
    expect(await within(region()).findByText('It does not establish that any build failed.')).toBeTruthy();
    expect(within(region()).getByText('A newer documentation line')).toBeTruthy();
    expect(within(region()).getByText(/Searched 1 stored record\(s\); only decision_record records can answer this. Coverage partial/)).toBeTruthy();
  });

  it('lists checked-but-unpublished candidates separately, with the gate code, never as findings', async () => {
    at(`/collections/${COL}`);
    await ready();
    expect(await within(region()).findByText(/1 listed, 4 more rejected by the gate, 2 skipped/)).toBeTruthy();
    expect(within(region()).getByText('[meaning_mismatch]')).toBeTruthy();
    expect(within(region()).getAllByRole('listitem').filter((li) => li.classList.contains('finding'))).toHaveLength(3);
  });

  it('shows ordered recovery steps with availability and a link to the finding they rest on', async () => {
    at(`/collections/${COL}`);
    await ready();
    expect(await within(region()).findByText('NOT AVAILABLE YET')).toBeTruthy();
    expect(within(region()).getByText('PROPOSED')).toBeTruthy();
    expect(within(region()).getByText(/static analysis only/)).toBeTruthy();
    expect(within(region()).getByRole('link', { name: 'Finding 2' }).getAttribute('href')).toBe('#finding-1');
    expect(within(region()).getByText(/Nothing here has been executed/)).toBeTruthy();
  });

  it('a failed findings request shows an error with retry, never "no findings"', async () => {
    let attempts = 0;
    const base = handler;
    handler = (url, init) => (url.endsWith('/findings') ? (++attempts === 1 ? { status: 500, body: { error: { code: 'internal_error', message: 'Internal error.' } } } : { status: 200, body: findings }) : base(url, init));
    at(`/collections/${COL}`);
    await ready();
    expect(await within(region()).findByText(/Findings could not be loaded \(internal_error\)/)).toBeTruthy();
    expect(region().textContent).not.toMatch(/published no findings/);
    fireEvent.click(within(region()).getByRole('button', { name: 'Retry loading findings' }));
    expect(await within(region()).findByText(/imports "node-sass"/)).toBeTruthy();
  });

  it('refuses a findings response that does not match the contract', async () => {
    const base = handler;
    handler = (url, init) => (url.endsWith('/findings') ? { status: 200, body: { ...findings, findings: [{ status: 'STATED', kind: 'module_import', text: 'trust me', citations: [] }] } } : base(url, init));
    at(`/collections/${COL}`);
    await ready();
    expect(await within(region()).findByText(/invalid_response/)).toBeTruthy();
    expect(region().textContent).not.toMatch(/trust me/);
  });

  it('a genuinely empty, valid response says the gate published no findings', async () => {
    const base = handler;
    handler = (url, init) => (url.endsWith('/findings') ? { status: 200, body: { ...findings, findings: [], suppressed: [], steps: [] } } : base(url, init));
    at(`/collections/${COL}`);
    await ready();
    expect(await within(region()).findByText('The gate published no findings for this collection.')).toBeTruthy();
  });
});

describe('Source view', () => {
  it('renders stored text as text with line numbers, verified integrity and a permalink', async () => {
    at(`/records/${REC}?collection=${COL}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'LICENSE' })).toBeTruthy();
    expect(screen.getByText('Verified')).toBeTruthy();
    expect(screen.getByText(/CRLF line endings/)).toBeTruthy();
    const source = screen.getByRole('region', { name: 'Source of LICENSE' });
    expect(within(source).getAllByRole('row')).toHaveLength(3);
    expect(within(source).getByText('line two <script>alert(1)</script>')).toBeTruthy();
    expect(document.querySelector('script')).toBeNull(); // shown as text, never as markup
    expect(screen.getByRole('link', { name: 'Open on GitHub at this commit' }).getAttribute('href')).toBe(record.githubUrl);
  });

  it('selects a line, extends with shift-click, keeps the range in the URL and anchors the permalink', async () => {
    at(`/records/${REC}?collection=${COL}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Select line 1' }));
    await waitFor(() => expect(window.location.search).toBe(`?collection=${COL}&lines=1`));
    fireEvent.click(screen.getByRole('button', { name: 'Select line 3' }), { shiftKey: true });
    await waitFor(() => expect(window.location.search).toBe(`?collection=${COL}&lines=1-3`));
    expect(screen.getByRole('status').textContent).toBe('Selected lines 1–3.');
    expect(screen.getByRole('link', { name: 'Open on GitHub at this commit and lines' }).getAttribute('href')).toBe(`${record.githubUrl}#L1-L3`);
    expect(document.querySelectorAll('tr.selected')).toHaveLength(3);
  });

  it('opens directly at a shared line range', async () => {
    at(`/records/${REC}?collection=${COL}&lines=2`);
    expect(await screen.findByText('Selected lines 2.')).toBeTruthy();
    expect(document.querySelector('#L2')?.className).toBe('selected');
  });

  it('says when integrity failed', async () => {
    handler = () => ({ status: 200, body: { ...record, integrity: 'failed' } });
    at(`/records/${REC}?collection=${COL}`);
    expect(await screen.findByText('FAILED')).toBeTruthy();
    expect(screen.getByText(/Do not rely on this text/)).toBeTruthy();
  });
});

describe('Controlled repair demo page', () => {
  it('is labelled synthetic, says it is not a discovered failure, and is not yet available', async () => {
    at('/demo');
    expect(await screen.findByRole('heading', { level: 1, name: 'Controlled repair demo' })).toBeTruthy();
    expect(screen.getByText('SYNTHETIC FIXTURE')).toBeTruthy();
    expect(screen.getByText(/not/, { selector: 'strong' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Status: not yet available' })).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});

describe('model helpers', () => {
  it('displayLines keeps text and drops only the final newline', () => {
    expect(displayLines('a\r\nb\n')).toEqual(['a', 'b']);
    expect(displayLines('a\n\n')).toEqual(['a', '']);
    expect(displayLines('')).toEqual(['']);
  });
  it('unknowns never reports a complete source as unknown', () => {
    const topics = unknowns(view as never).map((u) => u.topic);
    expect(topics).not.toContain('Tags');
    expect(topics).toContain('CI runs');
  });
});
