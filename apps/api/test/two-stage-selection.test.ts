import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { gitBlobSha } from '../src/ingest/blob.ts';
import { selectStage1, selectStage2, readManifest } from '../src/ingest/select-files.ts';
import { DEFAULT_LIMITS } from '../src/config.ts';
import { listCollectionRecords } from '../src/db/store.ts';
import { memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub, defaultFiles, defaultRepo } from './support/synthetic-github.ts';
import type { SyntheticFile } from './support/synthetic-github.ts';

const paths = (db: ReturnType<typeof memoryDb>, id: string): string[] => listCollectionRecords(db, id).map((r) => r.path);
const blobSha = (content: string): string => gitBlobSha(Buffer.from(content, 'utf8'));

function withFiles(mutate: (files: SyntheticFile[]) => SyntheticFile[]): SyntheticGitHub {
  return new SyntheticGitHub(defaultRepo({ files: mutate(defaultFiles()) }));
}
const replace = (files: SyntheticFile[], path: string, content: string): SyntheticFile[] => files.map((f) => (f.path === path ? { ...f, content } : f));

describe('Two-stage selection: package.json is fetched and validated before entry points are chosen', () => {
  it('fetches package.json first, and only then selects main and bin targets', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const view = await runImport(db, github);
    const packageJsonSha = blobSha(defaultFiles()[0]!.content as string);
    assert.equal(github.blobRequests[0]?.endsWith(packageJsonSha), true, 'the first blob request is package.json');
    assert.deepEqual(paths(db, view.id).slice(-3), ['lib/main.js', 'bin/cli.js', 'src/index.js']);
    // The entry point blobs are requested after every stage 1 blob.
    const mainSha = blobSha("import sass from 'node-sass';\nexport default sass;\n");
    const mainIndex = github.blobRequests.findIndex((p) => p.endsWith(mainSha));
    const licenseIndex = github.blobRequests.findIndex((p) => p.endsWith(blobSha('Synthetic license text. Not a real license.\n')));
    assert.ok(mainIndex > licenseIndex && licenseIndex > 0);
  });

  it('counts the package.json request against the budget', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    // 6 metadata requests plus package.json is 7. Nothing else may be fetched.
    const view = await runImport(db, github, { requestBudget: 7 });
    assert.equal(view.requestsUsed, 7);
    assert.equal(github.blobRequests.length, 1);
    assert.deepEqual(paths(db, view.id), ['package.json']);
    const exhausted = view.omissions.filter((o) => o.reason === 'request_budget_exhausted').map((o) => o.path);
    // Stage 1 files and the stage 2 entry points chosen after package.json are all accounted for.
    assert.deepEqual(exhausted.sort(), ['.github/workflows/ci.yml', 'LICENSE', 'README.md', 'bin/cli.js', 'docs/adr/0001-compiler.md', 'lib/main.js', 'src/index.js']);
    assert.equal(view.coverage.find((c) => c.source === 'files')?.state, 'partial');
  });

  it('cannot select entry points when the budget is spent before package.json is fetched', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const view = await runImport(db, github, { requestBudget: 6 });
    assert.equal(github.blobRequests.length, 0);
    assert.deepEqual(paths(db, view.id), []);
    const reasons = view.omissions.map((o) => `${o.path}:${o.reason}`);
    assert.ok(reasons.includes('package.json:request_budget_exhausted'));
    assert.ok(reasons.includes('package.json:entrypoints_unavailable'));
    assert.equal(reasons.some((r) => r.startsWith('lib/main.js')), false, 'no entry point was ever selected');
  });

  it('skips stage 2 when package.json is not valid JSON', async () => {
    const db = memoryDb();
    const view = await runImport(db, withFiles((f) => replace(f, 'package.json', '{ not json')));
    const stored = paths(db, view.id);
    assert.ok(stored.includes('package.json') && stored.includes('README.md'), 'stage 1 files are still stored');
    for (const entry of ['lib/main.js', 'bin/cli.js', 'src/index.js']) assert.equal(stored.includes(entry), false);
    assert.ok(view.omissions.some((o) => o.path === 'package.json' && o.reason === 'entrypoints_unavailable'));
  });

  it('skips stage 2 when package.json is a JSON array or scalar', async () => {
    for (const body of ['[]', '42', 'null', '"x"']) {
      const db = memoryDb();
      const view = await runImport(db, withFiles((f) => replace(f, 'package.json', body)));
      assert.equal(paths(db, view.id).includes('lib/main.js'), false, body);
      assert.ok(view.omissions.some((o) => o.reason === 'entrypoints_unavailable'), body);
    }
  });

  it('skips stage 2 when package.json is missing, without inventing an omitted package.json', async () => {
    const db = memoryDb();
    const view = await runImport(db, withFiles((f) => f.filter((x) => x.path !== 'package.json')));
    assert.equal(paths(db, view.id).includes('src/index.js'), false);
    // The repository has no root package.json, so nothing was omitted (prompt-lab audit, issue B).
    assert.equal(view.omissions.some((o) => o.path === 'package.json'), false);
    assert.match(view.coverage.find((c) => c.source === 'files')!.note, /No root package\.json in the tree/);
  });

  it('skips stage 2 when package.json exceeds the size limit', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(), { limits: { fileBytes: 100 } });
    assert.ok(view.omissions.some((o) => o.path === 'package.json' && o.reason === 'too_large'));
    assert.ok(view.omissions.some((o) => o.path === 'package.json' && o.reason === 'entrypoints_unavailable'));
    assert.equal(paths(db, view.id).includes('lib/main.js'), false);
  });

  it('skips stage 2 when the package.json fetch fails', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    const packageJsonSha = blobSha(defaultFiles()[0]!.content as string);
    github.overrides.push((url) =>
      url.pathname.endsWith(packageJsonSha) ? { status: 500, headers: {}, body: '{}', receivedAt: github.now, rateLimit: null } : undefined,
    );
    const view = await runImport(db, github, { sleep: async () => {} });
    assert.ok(view.omissions.some((o) => o.path === 'package.json' && o.reason === 'fetch_failed'));
    assert.ok(view.omissions.some((o) => o.path === 'package.json' && o.reason === 'entrypoints_unavailable'));
    assert.equal(paths(db, view.id).includes('lib/main.js'), false);
    assert.equal(view.coverage.find((c) => c.source === 'files')?.errorCode, 'upstream_error');
  });

  it('uses main and bin only as lookup keys: unsafe or absent targets select nothing', async () => {
    const hostile = JSON.stringify({ main: '../../etc/passwd', bin: { a: '/abs/path.js', b: 'C:\\win.js', c: 'does/not/exist.js', d: 'lib\u0000x.js' } });
    const db = memoryDb();
    const view = await runImport(db, withFiles((f) => replace(f, 'package.json', hostile)));
    const stored = paths(db, view.id);
    assert.equal(stored.some((p) => p.includes('passwd') || p.includes('abs') || p.includes('win')), false);
    assert.ok(stored.includes('src/index.js'), 'the index fallback still applies');
    assert.equal(view.status, 'completed');
  });

  it('resolves a main value without an extension', () => {
    const entries = [{ path: 'lib/main.js', mode: '100644', type: 'blob', sha: 'a'.repeat(40), size: 5 }];
    const manifest = readManifest('{"main":"./lib/main"}');
    assert.equal(manifest.ok, true);
    if (manifest.ok) {
      const selection = selectStage2(entries, manifest.entryPoints, new Set(), DEFAULT_LIMITS, 10);
      assert.deepEqual(selection.selected.map((c) => c.path), ['lib/main.js']);
    }
  });

  it('applies one file cap across both stages, and records the overflow as file_limit', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(), { limits: { files: 3 } });
    // Stage 1 order: package.json, ci.yml, README.md. The lockfile is too large and takes no slot.
    assert.deepEqual(paths(db, view.id), ['package.json', '.github/workflows/ci.yml', 'README.md']);
    const overflow = view.omissions.filter((o) => o.reason === 'file_limit').map((o) => o.path).sort();
    assert.deepEqual(overflow, ['LICENSE', 'bin/cli.js', 'docs/adr/0001-compiler.md', 'lib/main.js', 'src/index.js']);
  });

  it('is deterministic: selection does not depend on tree order', () => {
    const files = defaultFiles().map((f) => ({ path: f.path, mode: '100644', type: 'blob', sha: blobSha(String(f.content)), size: String(f.content).length }));
    const forward = selectStage1(files, DEFAULT_LIMITS).selected.map((c) => c.path);
    const reversed = selectStage1([...files].reverse(), DEFAULT_LIMITS).selected.map((c) => c.path);
    assert.deepEqual(forward, reversed);
  });
});
