// Root Python support and declared Node runtimes (spec dossier-and-python-gate, R2 and R3). All records are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analyzeCollection,
  computeContentDigest,
  createClaimReport,
  normalizePythonName,
  pythonTopLevelLines,
  readPyprojectDependencies,
  readPythonImport,
  readPythonRequirements,
} from '../src/index.ts';
import type { ClaimResult, SourceRecord } from '../src/index.ts';

const SHA = 'd'.repeat(40);
const REPO = 'github:3141';
const FULL = 'synthetic/py-demo';
function rec(id: string, kind: SourceRecord['kind'], path: string, content: string, over: Partial<SourceRecord> = {}): SourceRecord {
  return { id, repositoryId: REPO, snapshotSha: SHA, kind, path, author: null, content, contentDigest: computeContentDigest(content), ...over };
}
const scope = (subjectModule: string) => ({ repositoryId: REPO, repositoryFullName: FULL, snapshotSha: SHA, subjectModule, coverage: { partial: true, description: 'Bounded synthetic collection.' } });
/** Asks the gate one question about the given records, citing (recordId, line) pairs. */
function ask(kind: 'module_import' | 'runtime_mismatch', subject: string, records: SourceRecord[], cites: Array<[string, number]>): ClaimResult {
  const evidence = cites.map(([recordId, line], i) => ({ id: `ev_t${i}`, recordId, startLine: line, endLine: line }));
  return createClaimReport(scope(subject), { records, evidence }, { kind, evidenceIds: evidence.map((e) => e.id) });
}
const codes = (r: ClaimResult) => (r.status === 'REJECTED' ? r.errors.map((e) => e.code) : [r.status]);

const APP = [
  '"""Chat with PDF.',
  'import notreally',
  '"""',
  'import os',
  'import streamlit as st',
  'from PyPDF2 import PdfReader',
  'from langchain.text_splitter import RecursiveCharacterTextSplitter',
  'from langchain_community.vectorstores import (',
  '    FAISS,',
  ')',
  'import dotenv  # python-dotenv',
  '',
  'try:',
  '    import faiss',
  'except ImportError:',
  '    faiss = None',
  '',
  'if os.environ.get("X"):',
  '    import openai',
  '',
  '# import openai',
  'x = "import openai"',
  's = """',
  'import openai',
  '"""',
  'from . import logic',
  'import openai, faiss',
  'import openai; import faiss',
  'def main():',
  '    from openai import OpenAI',
  'y = [',
  'import openai',
  ']',
  'z = 1 + \\',
  'import openai',
  'from .logic import answer',
  '',
].join('\n');
const appRec = () => rec('rec_app', 'source_file', 'app.py', APP);
const lineOf = (text: string, from = 0) => APP.split('\n').indexOf(text, from) + 1;

describe('Python module_import (gate)', () => {
  it('STATED for column-0 import and from-import, citing the exact line; module named as written', () => {
    const r = ask('module_import', 'streamlit', [appRec()], [['rec_app', lineOf('import streamlit as st')]]);
    assert.equal(r.status, 'STATED');
    if (r.status !== 'STATED') return;
    assert.equal(r.citations[0]!.excerpt, 'import streamlit as st');
    assert.equal(r.citations[0]!.url, `https://github.com/${FULL}/blob/${SHA}/app.py#L5`);
    assert.match(r.text, /^Repository record: app\.py line 5 imports "streamlit" at revision d{12}\.$/);
    const pdf = ask('module_import', 'pypdf2', [appRec()], [['rec_app', lineOf('from PyPDF2 import PdfReader')]]);
    assert.equal(pdf.status, 'STATED', 'PEP 503 normalization: PyPDF2 matches the declared pypdf2');
    if (pdf.status === 'STATED') assert.match(pdf.text, /imports "PyPDF2"/);
    assert.equal(ask('module_import', 'langchain', [appRec()], [['rec_app', lineOf('from langchain.text_splitter import RecursiveCharacterTextSplitter')]]).status, 'STATED');
    assert.equal(ask('module_import', 'langchain-community', [appRec()], [['rec_app', lineOf('from langchain_community.vectorstores import (')]]).status, 'STATED', 'an opening parenthesised import list');
  });
  it('rejects a module name that is only similar (python-dotenv is not dotenv: no distribution-to-module guessing)', () => {
    assert.deepEqual(codes(ask('module_import', 'python-dotenv', [appRec()], [['rec_app', lineOf('import dotenv  # python-dotenv')]])), ['meaning_mismatch']);
  });
  const rejectedLines: Array<[string, string, number]> = [
    ['inside a module docstring', 'notreally', 2],
    ['inside try:', 'faiss', lineOf('    import faiss')],
    ['inside if:', 'openai', lineOf('    import openai')],
    ['a comment', 'openai', lineOf('# import openai')],
    ['inside a string', 'openai', lineOf('x = "import openai"')],
    ['inside a triple-quoted string', 'openai', lineOf('import openai', lineOf('s = """'))],
    ['inside a function', 'openai', lineOf('    from openai import OpenAI')],
    ['a multi-module import', 'openai', lineOf('import openai, faiss')],
    ['a ; chain', 'openai', lineOf('import openai; import faiss')],
    ['inside an open bracket', 'openai', lineOf('import openai', lineOf('y = ['))],
    ['after a backslash continuation', 'openai', lineOf('import openai', lineOf('z = 1 + \\'))],
  ];
  for (const [what, subject, line] of rejectedLines) {
    it(`rejects ${what} (line ${line})`, () => {
      assert.ok(line > 0);
      assert.deepEqual(codes(ask('module_import', subject, [appRec()], [['rec_app', line]])), ['meaning_mismatch']);
    });
  }
  it('rejects a relative import, an unrelated module and a two-line span', () => {
    assert.deepEqual(codes(ask('module_import', 'logic', [appRec()], [['rec_app', lineOf('from . import logic')]])), ['meaning_mismatch']);
    assert.deepEqual(codes(ask('module_import', 'logic', [appRec()], [['rec_app', lineOf('from .logic import answer')]])), ['meaning_mismatch']);
    assert.deepEqual(codes(ask('module_import', 'numpy', [appRec()], [['rec_app', lineOf('import os')]])), ['meaning_mismatch']);
    assert.equal(readPythonImport('from streamlit import ()'), null);
    const evidence = [{ id: 'ev_span', recordId: 'rec_app', startLine: 4, endLine: 5 }];
    assert.deepEqual(codes(createClaimReport(scope('streamlit'), { records: [appRec()], evidence }, { kind: 'module_import', evidenceIds: ['ev_span'] })), ['meaning_mismatch']);
  });
  it('a JavaScript-looking line in a .py file and a Python line in a .js file are both refused', () => {
    const py = rec('rec_py', 'source_file', 'x.py', "const s = require('streamlit');\n");
    assert.deepEqual(codes(ask('module_import', 'streamlit', [py], [['rec_py', 1]])), ['meaning_mismatch']);
    const js = rec('rec_js', 'source_file', 'x.js', 'import streamlit\n');
    assert.deepEqual(codes(ask('module_import', 'streamlit', [js], [['rec_js', 1]])), ['meaning_mismatch']);
  });
  it('a tampered record fails its integrity check', () => {
    const bad = rec('rec_app', 'source_file', 'app.py', APP, { contentDigest: computeContentDigest('other') });
    assert.deepEqual(codes(ask('module_import', 'streamlit', [bad], [['rec_app', 5]])), ['digest_mismatch']);
  });
  it('the scanner gives up after an unterminated string, and closes docstrings that end on the same line', () => {
    assert.deepEqual(pythonTopLevelLines(['x = "open', 'import a']), [true, false]);
    assert.deepEqual(pythonTopLevelLines(['"""one line"""', 'import a']), [true, true]);
    assert.deepEqual(pythonTopLevelLines(["r'''", "'''", 'import a']), [true, false, true]);
    assert.deepEqual(pythonTopLevelLines(['x = 1 \\ y', 'import a']), [true, false], 'a stray backslash is not classified');
    assert.deepEqual(pythonTopLevelLines(['x = [', 'import a', ']', 'import b']), [true, false, false, true], 'bracket nesting');
    assert.deepEqual(pythonTopLevelLines([')', 'import a']), [true, false], 'an unbalanced closer gives up');
  });
  it('readPythonImport refuses indentation, relative imports and trailing code', () => {
    assert.deepEqual(readPythonImport('import a.b as c  # ok'), { module: 'a.b', top: 'a' });
    assert.deepEqual(readPythonImport('from a import *'), { module: 'a', top: 'a' });
    for (const l of [' import a', '\timport a', 'from .a import b', 'from . import b', 'import a, b', 'import a; b()', 'import a if x else b', 'from a import b c']) assert.equal(readPythonImport(l), null, l);
  });
});

describe('Python manifests (question selection only)', () => {
  it('requirements.txt: names normalized; options, URLs, paths, direct references and continued lines ignored', () => {
    const text = [
      '# comment', 'Streamlit==1.29.0', 'PyPDF2>=3.0,<4', 'langchain_community', 'python-dotenv ; python_version >= "3.8"', 'faiss-cpu[gpu] ~= 1.7  # vector store',
      '-r other.txt', '-e git+https://example.invalid/x.git#egg=evil', '--index-url https://example.invalid/simple', './local-pkg', 'pkg @ https://example.invalid/p.whl',
      'broken==1.0 \\', '    --hash=sha256:abc', 'not a requirement line', '',
    ].join('\n');
    assert.deepEqual(readPythonRequirements(text), ['faiss-cpu', 'langchain-community', 'pypdf2', 'python-dotenv', 'streamlit']);
  });
  it('pyproject.toml: reads [project].dependencies; refuses ambiguous files', () => {
    const ok = ['[build-system]', 'requires = ["setuptools"]', '', '[project]', 'name = "x"', 'requires-python = "==3.11"', 'dependencies = [', '  "fastapi>=0.100",', "  'Uvicorn[standard]',", ']', '', '[project.optional-dependencies]', 'dev = ["pytest"]', ''].join('\n');
    assert.deepEqual(readPyprojectDependencies(ok), ['fastapi', 'uvicorn']);
    assert.deepEqual(readPyprojectDependencies('[tool.poetry.dependencies]\nrequests = "^2"\n'), [], 'Poetry tables are not read');
    assert.equal(readPyprojectDependencies('[project]\ndescription = """\nx\n"""\ndependencies = ["a"]\n'), null);
    assert.equal(readPyprojectDependencies('[project]\ndependencies = ["a",\n'), null, 'unterminated array');
    assert.equal(readPyprojectDependencies('[project]\ndependencies = ["a", b]\n'), null, 'a bare value is not a string');
    assert.equal(normalizePythonName('Foo__Bar.baz'), 'foo-bar-baz');
  });
});

const WORKFLOW = (key: string, value: string, uses = 'actions/setup-python@v5') =>
  ['name: ci', 'on: push', 'jobs:', '  test:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', `      - uses: ${uses}`, '        with:', `          ${key}: ${value}`, '      - run: echo ok', ''].join('\n');
const CI_LINE = 10;
const ci = (key: string, value: string, uses?: string) => rec('rec_ci', 'ci_config', '.github/workflows/ci.yml', WORKFLOW(key, value, uses));
const readme = (line: string) => rec('rec_readme', 'documentation', 'README.md', `# demo\n\n${line}\n`);

describe('Python runtime_mismatch (gate)', () => {
  it('INFERRED between a README declaration and setup-python, with its limits', () => {
    const r = ask('runtime_mismatch', 'python', [readme('Requires Python 3.9.'), ci('python-version', "'3.12'")], [['rec_readme', 3], ['rec_ci', CI_LINE]]);
    assert.equal(r.status, 'INFERRED');
    if (r.status !== 'INFERRED') return;
    assert.equal(r.text, `Inference: the documentation declares Python 3.9 (README.md line 3) and the CI configuration declares Python 3.12 (.github/workflows/ci.yml line 10) at revision ${SHA.slice(0, 12)}. These records declare different runtimes. They do not show that any build failed or that the difference causes a failure.`);
    assert.equal(r.uncertainty.doesNotEstablish, 'That any build failed, or that the declared runtime difference causes a failure.');
  });
  it('INFERRED between pyproject.toml requires-python and setup-python', () => {
    const py = rec('rec_py', 'manifest', 'pyproject.toml', '[project]\nname = "x"\nrequires-python = "==3.10.*"\n');
    const r = ask('runtime_mismatch', 'python', [py, ci('python-version', '"3.11"')], [['rec_py', 3], ['rec_ci', CI_LINE]]);
    assert.equal(r.status, 'INFERRED');
    if (r.status === 'INFERRED') assert.match(r.text, /^Inference: the pyproject\.toml requires-python declares Python 3\.10 \(pyproject\.toml line 3\)/);
  });
  it('same version: relation_not_satisfied; patch versions compare by major.minor', () => {
    assert.deepEqual(codes(ask('runtime_mismatch', 'python', [readme('Requires Python 3.11.'), ci('python-version', '3.11.4')], [['rec_readme', 3], ['rec_ci', CI_LINE]])), ['relation_not_satisfied']);
  });
  const badCi: Array<[string, string, string?]> = [
    ['unquoted 3.10 (the YAML float 3.1)', '3.10'],
    ['3.x', "'3.x'"],
    ['a list', "['3.9', '3.10']"],
    ['a matrix expression', '${{ matrix.python }}'],
    ['pypy', 'pypy3.9'],
    ['a range', "'>=3.9'"],
    ['under setup-node', "'3.12'", 'actions/setup-node@v4'],
  ];
  for (const [what, value, uses] of badCi) {
    it(`fails closed on CI python-version ${what}`, () => {
      const r = ask('runtime_mismatch', 'python', [readme('Requires Python 3.9.'), ci('python-version', value, uses)], [['rec_readme', 3], ['rec_ci', CI_LINE]]);
      assert.deepEqual(codes(r), ['meaning_mismatch']);
    });
  }
  const badDocs = ['Requires Python 3.9+.', 'Requires Python 3.9 or newer.', 'Python 3.9', 'Does not require Python 3.9.', '    Requires Python 3.9.'];
  for (const line of badDocs) {
    it(`fails closed on documentation "${line}"`, () => {
      assert.deepEqual(codes(ask('runtime_mismatch', 'python', [readme(line), ci('python-version', "'3.12'")], [['rec_readme', 3], ['rec_ci', CI_LINE]])), ['meaning_mismatch']);
    });
  }
  const badPyproject: Array<[string, string, number]> = [
    ['a range', '[project]\nrequires-python = ">=3.9"\n', 2],
    ['another table', '[tool.x]\nrequires-python = "==3.9"\n', 2],
    ['an indented key', '[project]\n  requires-python = "==3.9"\n', 2],
    ['a duplicate', '[project]\nrequires-python = "==3.9"\n# requires-python = "==3.12"\n', 2],
    ['a multi-line string before it', '[project]\ndescription = """\n[project]\n"""\nrequires-python = "==3.9"\n', 5],
    ['inside an open array', '[project]\nclassifiers = [\nrequires-python = "==3.9"\n]\n', 3],
  ];
  for (const [what, text, line] of badPyproject) {
    it(`fails closed on pyproject.toml with ${what}`, () => {
      const py = rec('rec_py', 'manifest', 'pyproject.toml', text);
      assert.deepEqual(codes(ask('runtime_mismatch', 'python', [py, ci('python-version', "'3.12'")], [['rec_py', line], ['rec_ci', CI_LINE]])), ['meaning_mismatch']);
    });
  }
  it('Node and Python declarations are never compared with each other', () => {
    const r = ask('runtime_mismatch', 'python', [readme('Requires Node.js 20.'), ci('python-version', "'3.12'")], [['rec_readme', 3], ['rec_ci', CI_LINE]]);
    assert.deepEqual(codes(r), ['relation_not_satisfied']);
  });
});

const PKG = (engines: string) => `{\n  "name": "x",\n${engines}\n  "dependencies": {\n    "node": "1.0.0"\n  }\n}\n`;
const pkg = (engines: string) => rec('rec_pkg', 'manifest', 'package.json', PKG(engines));
const nodeCi = (v = '22') => ci('node-version', v, 'actions/setup-node@v4');

describe('Node engines.node, .nvmrc and .node-version versus CI (gate)', () => {
  it('INFERRED for package.json engines.node pinned to one major', () => {
    for (const v of ['20', 'v20', '20.x', '20.11.1', '^20', '~20.1', '20.*']) {
      const r = ask('runtime_mismatch', 'node', [pkg(`  "engines": {\n    "node": "${v}"\n  },`), nodeCi()], [['rec_pkg', 4], ['rec_ci', CI_LINE]]);
      assert.equal(r.status, 'INFERRED', v);
      if (r.status === 'INFERRED') assert.match(r.text, /^Inference: the package\.json engines\.node declares Node 20 \(package\.json line 4\) and the CI configuration declares Node 22/);
    }
    const inline = ask('runtime_mismatch', 'node', [pkg('  "engines": { "node": "18" },'), nodeCi()], [['rec_pkg', 3], ['rec_ci', CI_LINE]]);
    assert.equal(inline.status, 'INFERRED');
  });
  for (const v of ['>=18', '18 || 20', '18 - 20', '*', 'lts/*', 'node', '>=18 <21', '0.12', '']) {
    it(`fails closed on engines.node "${v}"`, () => {
      assert.deepEqual(codes(ask('runtime_mismatch', 'node', [pkg(`  "engines": {\n    "node": "${v}"\n  },`), nodeCi()], [['rec_pkg', 4], ['rec_ci', CI_LINE]])), ['meaning_mismatch']);
    });
  }
  it('fails closed on a "node" key outside engines, duplicate engines, nested objects and a mismatched parsed value', () => {
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [pkg('  "engines": {\n    "node": "20"\n  },'), nodeCi()], [['rec_pkg', 7], ['rec_ci', CI_LINE]])), ['meaning_mismatch'], 'dependencies.node');
    const dup = rec('rec_pkg', 'manifest', 'package.json', '{\n  "engines": {\n    "node": "20"\n  },\n  "engines": {\n    "node": "22"\n  }\n}\n');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [dup, nodeCi('18')], [['rec_pkg', 3], ['rec_ci', CI_LINE]])), ['meaning_mismatch'], 'duplicate engines key: JSON keeps the last one');
    const twice = rec('rec_pkg', 'manifest', 'package.json', '{\n  "engines": {\n    "node": "20",\n    "node": "22"\n  }\n}\n');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [twice, nodeCi('18')], [['rec_pkg', 3], ['rec_ci', CI_LINE]])), ['meaning_mismatch']);
    const nested = rec('rec_pkg', 'manifest', 'package.json', '{\n  "x": {\n    "engines": {\n      "node": "20"\n    }\n  }\n}\n');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [nested, nodeCi()], [['rec_pkg', 4], ['rec_ci', CI_LINE]])), ['meaning_mismatch']);
    const notJson = rec('rec_pkg', 'manifest', 'package.json', '{\n  "engines": {\n    "node": "20"\n  },\n');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [notJson, nodeCi()], [['rec_pkg', 3], ['rec_ci', CI_LINE]])), ['meaning_mismatch']);
    // A second engines key spelled with a JSON escape: the raw line does not look like "engines", but JSON.parse keeps it (last key wins).
    const escaped = rec('rec_pkg', 'manifest', 'package.json', '{\n  "engines": {\n    "node": "20"\n  },\n  "engi\\u006ees": { "node": "22" }\n}\n');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [escaped, nodeCi('18')], [['rec_pkg', 3], ['rec_ci', CI_LINE]])), ['meaning_mismatch'], 'escaped duplicate key');
    const nestedInEngines = rec('rec_pkg', 'manifest', 'package.json', '{\n  "engines": {\n    "x": { "node": "18" },\n    "node": "20"\n  }\n}\n');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [nestedInEngines, nodeCi()], [['rec_pkg', 4], ['rec_ci', CI_LINE]])), ['meaning_mismatch']);
  });
  it('.nvmrc and .node-version: one non-blank line with one pinned version', () => {
    const nvm = rec('rec_pin', 'runtime_pin', '.nvmrc', 'v18.19.0\n');
    const r = ask('runtime_mismatch', 'node', [nvm, nodeCi()], [['rec_pin', 1], ['rec_ci', CI_LINE]]);
    assert.equal(r.status, 'INFERRED');
    if (r.status === 'INFERRED') assert.match(r.text, /^Inference: the runtime pin file \.nvmrc declares Node 18 \(\.nvmrc line 1\)/);
    assert.equal(ask('runtime_mismatch', 'node', [rec('rec_pin', 'runtime_pin', '.node-version', '20\n'), nodeCi()], [['rec_pin', 1], ['rec_ci', CI_LINE]]).status, 'INFERRED');
    for (const text of ['lts/*\n', 'node\n', '>=18\n', '18\n20\n', 'lts/iron\n']) {
      assert.deepEqual(codes(ask('runtime_mismatch', 'node', [rec('rec_pin', 'runtime_pin', '.nvmrc', text), nodeCi()], [['rec_pin', 1], ['rec_ci', CI_LINE]])), ['meaning_mismatch'], text);
    }
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [rec('rec_pin', 'runtime_pin', '.tool-versions', 'nodejs 18.0.0\n'), nodeCi()], [['rec_pin', 1], ['rec_ci', CI_LINE]])), ['meaning_mismatch'], '.tool-versions is not read');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [rec('rec_pin', 'runtime_pin', '.nvmrc', '22\n'), nodeCi()], [['rec_pin', 1], ['rec_ci', CI_LINE]])), ['relation_not_satisfied']);
  });
  it('two declarations without CI, or a lockfile-like record kind, are refused', () => {
    const nvm = rec('rec_pin', 'runtime_pin', '.nvmrc', '18\n');
    assert.deepEqual(codes(ask('runtime_mismatch', 'node', [nvm, pkg('  "engines": {\n    "node": "20"\n  },')], [['rec_pin', 1], ['rec_pkg', 4]])), ['incomplete_coverage']);
  });
});

describe('analyzeCollection: Python project (Chat-with-PDF shape, SYNTHETIC)', () => {
  const LOGIC = ['import os', 'from PyPDF2 import PdfReader', 'def read(p):', '    import streamlit', '    return PdfReader(p)', ''].join('\n');
  const records = [
    rec('rec_app', 'source_file', 'app.py', APP),
    rec('rec_logic', 'source_file', 'logic.py', LOGIC),
    rec('rec_readme', 'documentation', 'README.md', '# Chat with PDF\n\nRequires Python 3.9.\n'),
    rec('rec_ci', 'ci_config', '.github/workflows/ci.yml', WORKFLOW('python-version', "'3.12'")),
    rec('rec_req', 'manifest', 'requirements.txt', 'streamlit\nPyPDF2\nlangchain\npython-dotenv\nopenai\n'),
  ];
  const a = analyzeCollection({
    repositoryId: REPO, repositoryFullName: FULL, snapshotSha: SHA, records, manifestText: null,
    pythonManifests: { requirementsText: 'streamlit\nPyPDF2\nlangchain\npython-dotenv\nopenai\n', pyprojectText: null },
    coverage: { partial: true, description: 'Bounded synthetic collection.' }, notCollected: ['ci_runs'],
  });
  it('publishes STATED imports only for top-level lines, with exact citations', () => {
    const stated = a.findings.filter((f) => f.kind === 'module_import' && f.status === 'STATED').map((f) => (f.status === 'STATED' ? `${f.citations[0]!.path}:${f.citations[0]!.startLine}` : ''));
    assert.deepEqual(stated.sort(), ['app.py:5', 'app.py:6', 'app.py:7', 'logic.py:2'].sort());
    assert.deepEqual(a.subjects, ['langchain', 'openai', 'pypdf2', 'python-dotenv', 'streamlit']);
  });
  it('lists the indented, commented and string openai/streamlit lines in the audit trail, never as findings', () => {
    const lines = a.suppressed.filter((s) => s.kind === 'module_import').map((s) => `${s.subject}@${s.pointers[0]!.path}:${s.pointers[0]!.startLine}`);
    assert.ok(lines.includes(`openai@app.py:${lineOf('    import openai')}`), lines.join(' '));
    assert.ok(lines.includes('streamlit@logic.py:4'));
    assert.ok(!a.findings.some((f) => f.status === 'STATED' && f.text.includes('openai')), 'no openai import is published');
    assert.ok(a.suppressed.every((s) => s.errors.every((e) => e.code === 'meaning_mismatch')));
  });
  it('publishes the Python runtime mismatch and proposes a Python decision step', () => {
    const m = a.findings.filter((f) => f.kind === 'runtime_mismatch');
    assert.equal(m.length, 1);
    assert.equal(m[0]!.status, 'INFERRED');
    const step = a.steps.find((s) => s.id.startsWith('runtime-'));
    assert.equal(step?.title, 'Decide which Python version the project targets');
    assert.match(step?.rationale ?? '', /^The documentation \(README\.md line 3\) and the CI configuration \(\.github\/workflows\/ci\.yml line 10\) declare different versions\./);
  });
  it('rationale stays NO EVIDENCE and the reproduce step stays not available', () => {
    assert.ok(a.findings.filter((f) => f.kind === 'selection_rationale').every((f) => f.status === 'NO EVIDENCE'));
    assert.equal(a.steps.find((s) => s.id === 'reproduce')?.availability, 'not_available');
  });
  it('does not pair a Node CI line with a Python declaration', () => {
    const mixed = analyzeCollection({
      repositoryId: REPO, repositoryFullName: FULL, snapshotSha: SHA, manifestText: null, pythonManifests: { requirementsText: '', pyprojectText: null },
      records: [rec('rec_readme', 'documentation', 'README.md', '# x\n\nRequires Python 3.9.\n'), nodeCi()],
      coverage: { partial: true, description: 'Bounded synthetic collection.' }, notCollected: [],
    });
    assert.equal(mixed.findings.filter((f) => f.kind === 'runtime_mismatch').length, 0);
    assert.equal(mixed.suppressed.filter((s) => s.kind === 'runtime_mismatch').length, 0);
    assert.ok(mixed.notes.some((n) => n.startsWith('No declared runtime and CI runtime line pair')));
  });
});

describe('analyzeCollection: Node engines.node and .nvmrc (SYNTHETIC)', () => {
  it('publishes INFERRED mismatches from engines.node and .nvmrc, and suppresses an equal pair with its reason', () => {
    const manifest = PKG('  "engines": {\n    "node": "20"\n  },');
    const a = analyzeCollection({
      repositoryId: REPO, repositoryFullName: FULL, snapshotSha: SHA, manifestText: manifest,
      records: [rec('rec_pkg', 'manifest', 'package.json', manifest), rec('rec_pin', 'runtime_pin', '.nvmrc', '22\n'), nodeCi('22')],
      coverage: { partial: true, description: 'Bounded synthetic collection.' }, notCollected: [],
    });
    const m = a.findings.filter((f) => f.kind === 'runtime_mismatch');
    assert.deepEqual(m.map((f) => (f.status === 'INFERRED' ? f.citations.map((c) => `${c.path}:${c.startLine}`).join(' ') : f.status)), ['package.json:4 .github/workflows/ci.yml:10']);
    assert.ok(a.suppressed.some((s) => s.kind === 'runtime_mismatch' && s.pointers[0]!.path === '.nvmrc' && s.why === 'The declaration and CI name the same Node.js major, so there is no mismatch.'));
    const step = a.steps.find((s) => s.id.startsWith('runtime-'));
    assert.equal(step?.title, 'Decide which Node.js major the project targets');
    assert.match(step?.rationale ?? '', /^The declaration \(package\.json line 4\)/);
  });
});
