// Root Python collection and declared Node runtimes, end to end through ingestion and findings
// (spec dossier-and-python-gate, R2 and R3). All repositories are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FindingsResponseSchema } from '@revenant/contracts';
import { DEFAULT_LIMITS } from '../src/config.ts';
import { collectionFindings } from '../src/findings.ts';
import { SCOPE_BOUNDARY, manifestsOutsideScope } from '../src/ingest/collect.ts';
import { pythonSources, selectPythonSources } from '../src/ingest/select-files.ts';
import type { TreeEntry } from '../src/ingest/select-files.ts';
import { listCollectionRecords } from '../src/db/store.ts';
import { memoryDb, runImport } from './support/helpers.ts';
import { SyntheticGitHub, defaultRepo } from './support/synthetic-github.ts';

const WORKFLOW = "name: ci\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-python@v5\n        with:\n          python-version: '3.12'\n";
const APP = "import os\nimport streamlit as st\nfrom PyPDF2 import PdfReader\nfrom logic import answer\n\ntry:\n    import openai\nexcept ImportError:\n    openai = None\n";
const LOGIC = "from langchain.text_splitter import CharacterTextSplitter\nimport dotenv\n";
/** Shaped like sagorbro005/Chat-with-PDF, with extra paths that must not be read. */
function pdfApp() {
  return [
    { path: 'README.md', content: '# Chat with PDF\n\nRequires Python 3.9.\n' },
    { path: 'requirements.txt', content: 'streamlit\nPyPDF2\nlangchain\npython-dotenv\nopenai\n' },
    { path: 'app.py', content: APP },
    { path: 'logic.py', content: LOGIC },
    { path: 'helpers.py', content: 'import os\n' },
    { path: 'setup.py', content: 'from setuptools import setup\n' },
    { path: 'src/util.py', content: 'import os\n' },
    { path: 'app/routes.py', content: 'import os\n' },
    { path: 'tests/test_app.py', content: 'import streamlit\n' },
    { path: 'src/__pycache__/x.py', content: 'x\n' },
    { path: 'venv/lib/site.py', content: 'x\n' },
    { path: 'pkg/deep/mod.py', content: 'import openai\n' },
    { path: '.github/workflows/ci.yml', content: WORKFLOW },
    { path: 'go.mod', content: 'module x\n' },
  ];
}
const blob = (path: string): TreeEntry => ({ path, mode: '100644', type: 'blob', sha: 'a'.repeat(40), size: 10 });

describe('Python source selection', () => {
  it('orders named entry files, then top-level, src/ and app/ modules; excludes tests, caches, virtualenvs and setup.py', () => {
    const entries = ['z.py', 'logic.py', 'app.py', 'setup.py', 'main.py', 'src/b.py', 'src/a.py', 'app/r.py', 'tests/t.py', 'src/tests/t.py', '__pycache__/c.py', '.venv/x.py', 'venv/x.py', 'deep/x/y.py', 'notes.txt'].map(blob);
    assert.deepEqual(pythonSources(entries).map((e) => e.path), ['app.py', 'main.py', 'logic.py', 'z.py', 'src/a.py', 'src/b.py', 'app/r.py']);
  });
  it('runs only when a root requirements.txt or pyproject.toml exists, and caps overflow as file_limit', () => {
    assert.deepEqual(selectPythonSources([blob('app.py')], new Set(), DEFAULT_LIMITS, 30).selected, [], 'no root Python manifest: no Python stage');
    assert.deepEqual(selectPythonSources([blob('app.py'), blob('pkg/requirements.txt')], new Set(), DEFAULT_LIMITS, 30).selected, [], 'a nested manifest does not count');
    const s = selectPythonSources([blob('pyproject.toml'), blob('app.py'), blob('main.py'), { ...blob('z.py'), size: 999_999 }], new Set(), DEFAULT_LIMITS, 1);
    assert.deepEqual(s.selected.map((c) => [c.path, c.rule]), [['app.py', 'root Python source convention']]);
    assert.deepEqual(s.omissions.map((o) => [o.path, o.reason]), [['main.py', 'file_limit'], ['z.py', 'too_large']]);
  });
  it('root Python manifests are in scope; nested ones, setup.py and other ecosystems are still disclosed', () => {
    assert.deepEqual(manifestsOutsideScope(['requirements.txt', 'pyproject.toml', 'setup.py', 'Pipfile', 'go.mod', 'svc/requirements.txt', 'Cargo.toml', 'pom.xml'].map(blob)), ['Cargo.toml', 'Pipfile', 'go.mod', 'pom.xml', 'setup.py', 'svc/requirements.txt']);
    assert.match(SCOPE_BOUNDARY, /root Python files \(requirements\.txt, pyproject\.toml and top-level modules\)/);
  });
});

describe('Chat-with-PDF shape: import, coverage and findings (SYNTHETIC)', () => {
  it('stores the manifest and root modules, and publishes only gate-checked Python findings', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: pdfApp() })));
    assert.equal(view.status, 'completed', JSON.stringify(view.error));
    assert.equal(view.collectorVersion, 'ingest/4');
    assert.deepEqual(listCollectionRecords(db, view.id).map((r) => [r.path, r.kind, r.selectionRule]), [
      ['requirements.txt', 'manifest', 'root Python manifest'],
      ['.github/workflows/ci.yml', 'ci_config', 'CI configuration'],
      ['README.md', 'documentation', 'root README or CHANGELOG'],
      ['app.py', 'source_file', 'root Python source convention'],
      ['logic.py', 'source_file', 'root Python source convention'],
      ['helpers.py', 'source_file', 'root Python source convention'],
      ['src/util.py', 'source_file', 'root Python source convention'],
      ['app/routes.py', 'source_file', 'root Python source convention'],
    ]);
    const files = view.coverage.find((c) => c.source === 'files')!;
    assert.equal(files.state, 'complete');
    assert.match(files.note, /^8 selected files stored \(6 other tree blobs did not match selection rules and were not read\)\./);
    assert.match(files.note, /No root package\.json in the tree, so the entry-point stage did not apply; Python dependency questions come from the root Python manifest\./);
    assert.match(files.note, /Not analyzed \(outside the root Node\.js and Python scope\): go\.mod, setup\.py\./);

    const r = collectionFindings(db, view.id);
    assert.equal(r.kind, 'ok');
    if (r.kind !== 'ok') return;
    const f = FindingsResponseSchema.parse(r.body);
    const stated = f.findings.filter((x) => x.kind === 'module_import' && x.status === 'STATED');
    assert.deepEqual(stated.map((x) => (x.status === 'STATED' ? [x.citations[0]!.path, x.citations[0]!.startLine, x.citations[0]!.excerpt] : null)), [
      ['logic.py', 1, 'from langchain.text_splitter import CharacterTextSplitter'],
      ['app.py', 3, 'from PyPDF2 import PdfReader'],
      ['app.py', 2, 'import streamlit as st'],
    ]);
    for (const x of stated) {
      if (x.status !== 'STATED') continue;
      const c = x.citations[0]!;
      assert.equal(c.url, `https://github.com/synthetic-org/synthetic-app/blob/${view.pinnedSha}/${c.path}#L${c.startLine}`);
    }
    assert.ok(f.suppressed.some((s) => s.kind === 'module_import' && s.subject === 'openai' && s.pointers[0]!.path === 'app.py' && s.pointers[0]!.startLine === 7), 'the try: import is checked and not published');
    assert.ok(!f.findings.some((x) => x.text.includes('dotenv')), 'python-dotenv is not matched to import dotenv');
    const m = f.findings.filter((x) => x.kind === 'runtime_mismatch');
    assert.equal(m.length, 1);
    assert.equal(m[0]!.status, 'INFERRED');
    assert.match(m[0]!.text, /declares Python 3\.9 \(README\.md line 3\) and the CI configuration declares Python 3\.12 \(\.github\/workflows\/ci\.yml line 10\)/);
    assert.deepEqual(f.subjects, ['langchain', 'openai', 'pypdf2', 'python-dotenv', 'streamlit']);
    assert.ok(!f.notes.some((n) => n.includes('No root package.json was found')), 'a Python project is in scope');
    assert.ok(f.notes.some((n) => n.includes('Detected but not analyzed: go.mod, setup.py.')), JSON.stringify(f.notes));
    assert.ok(f.findings.filter((x) => x.kind === 'selection_rationale').every((x) => x.status === 'NO EVIDENCE'));
  });
  it('a requirements.txt that fails its integrity check is not used to ask questions', async () => {
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: pdfApp() })));
    const req = listCollectionRecords(db, view.id).find((x) => x.path === 'requirements.txt')!;
    db.exec('DROP TRIGGER source_records_no_update'); // test-only tamper on a scratch database
    db.prepare('UPDATE source_records SET content = ? WHERE id = ?').run('evil\n', req.recordId);
    const r = collectionFindings(db, view.id);
    assert.ok(r.kind === 'ok');
    if (r.kind !== 'ok') return;
    assert.equal(r.body.findings.filter((x) => x.kind === 'module_import').length, 0);
    assert.deepEqual(r.body.subjects, []);
  });
  it('a Node project with a stray root script.py and no Python manifest does not read Python files', async () => {
    const db = memoryDb();
    const github = new SyntheticGitHub();
    github.repo.files.push({ path: 'script.py', content: 'import os\n' });
    const view = await runImport(db, github);
    assert.ok(!listCollectionRecords(db, view.id).some((x) => x.path === 'script.py'));
  });
});

describe('Declared Node runtime versus CI, end to end (SYNTHETIC)', () => {
  it('publishes INFERRED engines.node and .nvmrc mismatches citing manifest and runtime_pin records', async () => {
    const pkg = '{\n  "name": "x",\n  "main": "index.js",\n  "engines": {\n    "node": "18.x"\n  },\n  "dependencies": {}\n}\n';
    const ci = 'name: ci\njobs:\n  test:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n';
    const files = [
      { path: 'package.json', content: pkg },
      { path: '.nvmrc', content: '20\n' },
      { path: 'index.js', content: 'module.exports = 1;\n' },
      { path: '.github/workflows/ci.yml', content: ci },
    ];
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files })));
    const r = collectionFindings(db, view.id);
    assert.ok(r.kind === 'ok');
    if (r.kind !== 'ok') return;
    const f = FindingsResponseSchema.parse(r.body);
    const m = f.findings.filter((x) => x.kind === 'runtime_mismatch' && x.status === 'INFERRED');
    assert.deepEqual(m.map((x) => (x.status === 'INFERRED' ? x.citations.map((c) => `${c.sourceKind}:${c.path}:${c.startLine}`) : [])), [
      ['manifest:package.json:5', 'ci_config:.github/workflows/ci.yml:7'],
      ['runtime_pin:.nvmrc:1', 'ci_config:.github/workflows/ci.yml:7'],
    ]);
    assert.match(m[0]!.text, /^Inference: the package\.json engines\.node declares Node 18 \(package\.json line 5\)/);
    assert.match(m[1]!.text, /^Inference: the runtime pin file \.nvmrc declares Node 20 \(\.nvmrc line 1\)/);
    assert.equal(f.steps.filter((s) => s.id.startsWith('runtime-')).length, 2);
  });
  it('an engines range is checked and not published', async () => {
    const pkg = '{\n  "name": "x",\n  "engines": {\n    "node": ">=18"\n  }\n}\n';
    const ci = 'name: ci\njobs:\n  test:\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n';
    const db = memoryDb();
    const view = await runImport(db, new SyntheticGitHub(defaultRepo({ files: [{ path: 'package.json', content: pkg }, { path: '.github/workflows/ci.yml', content: ci }] })));
    const r = collectionFindings(db, view.id);
    assert.ok(r.kind === 'ok' && r.body.findings.filter((x) => x.kind === 'runtime_mismatch').length === 0);
    if (r.kind === 'ok') assert.ok(r.body.unlistedRejectionCount >= 1, 'the refused pair is counted');
  });
});
