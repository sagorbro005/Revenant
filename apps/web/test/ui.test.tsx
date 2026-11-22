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

type Handler = (url: string, init?: RequestInit) => { status: number; body: unknown };
let handler: Handler;
const calls: Array<{ url: string; method: string }> = [];

beforeEach(() => {
  calls.length = 0;
  handler = (url) => {
    if (url === '/api/collections') return { status: 200, body: { collections: [{ id: COL, status: 'completed', dataOrigin: 'live_github', repository: 'sass/node-sass-middleware', pinnedSha: SHA, collectedAt: view.startedAt, completeness: 'partial' }] } };
    if (url === `/api/collections/${COL}`) return { status: 200, body: view };
    if (url === `/api/collections/${COL}/records`) return { status: 200, body: records };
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
    expect(screen.getByRole('region', { name: 'Findings' }).textContent).toMatch(/Not available yet/);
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
