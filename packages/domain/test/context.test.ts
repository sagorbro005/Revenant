// Context rules added after review (require identity; documentation and workflow structure).
// Every case goes through createClaimReport, and the key probes also through analyzeCollection. Records are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCollection, computeContentDigest, createClaimReport } from '../src/index.ts';
import type { ClaimResult, SourceRecord } from '../src/index.ts';

const SHA = 'c'.repeat(40);
const REPO = 'github:9';
const SCOPE = (subject: string) => ({ repositoryId: REPO, repositoryFullName: 'o/r', snapshotSha: SHA, subjectModule: subject, coverage: { partial: true, description: 'test' } });
let n = 0;
function rec(kind: SourceRecord['kind'], path: string, lines: string[]): SourceRecord {
  const content = `${lines.join('\n')}\n`;
  n += 1;
  return { id: `rec_${String(n).padStart(24, '0')}`, repositoryId: REPO, snapshotSha: SHA, kind, path, author: null, content, contentDigest: computeContentDigest(content) };
}
const codes = (r: ClaimResult) => (r.status === 'REJECTED' ? r.errors.map((e) => e.code) : []);
const detail = (r: ClaimResult) => (r.status === 'REJECTED' ? r.errors.map((e) => e.detail).join(' ') : '');

function importAt(path: string, lines: string[], line: number, subject: string): ClaimResult {
  const r = rec('source_file', path, lines);
  return createClaimReport(SCOPE(subject), { records: [r], evidence: [{ id: 'ev_l', recordId: r.id, startLine: line, endLine: line }] }, { kind: 'module_import', evidenceIds: ['ev_l'] });
}
function analyzeImports(lines: string[], deps: string[], path = 'index.js') {
  return analyzeCollection({
    repositoryId: REPO, repositoryFullName: 'o/r', snapshotSha: SHA,
    records: [rec('source_file', path, lines)],
    manifestText: JSON.stringify({ dependencies: Object.fromEntries(deps.map((d) => [d, '1'])) }),
    coverage: { partial: true, description: 'test' }, notCollected: [],
  });
}

describe('module_import: require must be Node\'s loader', () => {
  it('rejects the reviewer probe: a local function named require', () => {
    const probe = ['const require = (name) => name;', "const x = require('foo');"];
    const r = importAt('index.js', probe, 2, 'foo');
    assert.deepEqual(codes(r), ['meaning_mismatch']);
    assert.match(detail(r), /line 1 declares a variable named require/);
    const a = analyzeImports(probe, ['foo']);
    assert.equal(a.findings.filter((f) => f.kind === 'module_import').length, 0);
    assert.deepEqual(a.suppressed.map((s) => s.errors.map((e) => e.code)), [['meaning_mismatch']]);
  });

  const shadowed: Array<[string, string[]]> = [
    ['let declaration', ['let require = global.require;']],
    ['var declaration after use', ["const x = require('foo');", 'var require = 1;']],
    ['function declaration', ['function require(n) { return n; }']],
    ['generator declaration', ['function* require() {}']],
    ['class declaration', ['class require {}']],
    ['reassignment', ['require = function (n) { return n; };']],
    ['compound assignment', ['require ||= () => 1;']],
    ['property assignment', ['module.require = () => 1;']],
    ['arrow parameter', ['const f = require => require;']],
    ['function parameter', ['function load(require) { return require; }']],
    ['destructured parameter', ['function load({ require }) { return require; }']],
    ['destructuring declaration', ['const { require } = loaders;']],
    ['ES import of a binding', ["import { require } from 'loader';"]],
    ['ES import renamed', ["import { load as require } from 'loader';"]],
    ['ES module syntax elsewhere', ["import fs from 'node:fs';"]],
    ['export statement', ['export const y = 1;']],
    ['createRequire', ["const req = createRequire(import.meta.url);"]],
    ['with statement', ['with (scope) { }']],
    ['code inside a string (could be evaluated)', ["eval('var require = 1');"]],
    ['require passed as a value', ['wrap(require);']],
  ];
  for (const [label, extra] of shadowed) {
    it(`rejects when the file has ${label}`, () => {
      const lines = ["const x = require('foo');", ...extra];
      assert.deepEqual(codes(importAt('index.js', lines, 1, 'foo')), ['meaning_mismatch'], label);
    });
  }

  it('rejects require in an .mjs file', () => {
    assert.deepEqual(codes(importAt('lib/x.mjs', ["const x = require('foo');"], 1, 'foo')), ['meaning_mismatch']);
  });

  it('keeps valid CommonJS imports, including the real middleware.js shape', () => {
    const middleware = [
      "'use strict';", '', "var sass = require('node-sass'),", "    util = require('util'),", "    fs = require('fs'),",
      "    dirname = require('path').dirname;", '', 'module.exports = function(options) {', '  var imports = {};',
      '  imports[sassPath] = result.stats.includedFiles;', "  var r = require.resolve('x');", '};',
    ];
    const r = importAt('middleware.js', middleware, 3, 'node-sass');
    assert.equal(r.status, 'STATED', detail(r));
    const a = analyzeImports(middleware, ['node-sass']);
    assert.deepEqual(a.findings.filter((f) => f.kind === 'module_import').map((f) => f.status), ['STATED']);
    assert.equal(importAt('a.js', ["const path = require('path');", 'const importsDone = true;', 'const exported = 1;'], 1, 'path').status, 'STATED');
    assert.equal(importAt('a.cjs', ["const lodash = require('lodash')", "const t = typeof window;"], 1, 'lodash').status, 'STATED');
  });

  it('keeps ES module imports, which cannot be shadowed', () => {
    assert.equal(importAt('a.mjs', ["import sass from 'node-sass';", 'const require = 1;'], 1, 'node-sass').status, 'STATED');
  });
});

describe('runtime_mismatch: documentation must be prose, CI must be a setup-node input', () => {
  const GOOD_CI = ['name: ci', 'on: [push]', 'jobs:', '  build:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4',
    '      - uses: actions/setup-node@v4', '        with:', '          node-version: 24', '      - run: npm test'];
  const GOOD_DOC = ['# demo', '', 'Requires Node.js 20.', ''];

  function runtime(docPath: string, doc: string[], docLine: number, ciPath: string, ci: string[], ciLine: number): ClaimResult {
    const d = rec('documentation', docPath, doc);
    const c = rec('ci_config', ciPath, ci);
    return createClaimReport(SCOPE('node'), {
      records: [d, c],
      evidence: [{ id: 'ev_d', recordId: d.id, startLine: docLine, endLine: docLine }, { id: 'ev_c', recordId: c.id, startLine: ciLine, endLine: ciLine }],
    }, { kind: 'runtime_mismatch', evidenceIds: ['ev_d', 'ev_c'] });
  }
  const CI_PATH = '.github/workflows/ci.yml';

  it('keeps the valid positive example', () => {
    assert.equal(runtime('README.md', GOOD_DOC, 3, CI_PATH, GOOD_CI, 10).status, 'INFERRED');
  });

  it('rejects the reviewer probe: an HTML comment paired with a run: | shell block', () => {
    const doc = ['# x', '', '<!--', 'Requires Node.js 18', '-->'];
    const ci = ['jobs:', '  build:', '    steps:', '      - run: |', '          echo setup', '          node-version: 24'];
    const r = runtime('README.md', doc, 4, CI_PATH, ci, 6);
    assert.deepEqual(codes(r), ['meaning_mismatch', 'meaning_mismatch']);
    assert.match(detail(r), /not ordinary documentation prose/);
    assert.match(detail(r), /inside a multi-line string/);
    const a = analyzeCollection({
      repositoryId: REPO, repositoryFullName: 'o/r', snapshotSha: SHA, manifestText: null,
      records: [rec('documentation', 'README.md', doc), rec('ci_config', CI_PATH, ci)],
      coverage: { partial: true, description: 'test' }, notCollected: [],
    });
    assert.equal(a.findings.length, 0);
  });

  const badDocs: Array<[string, string, string[], number]> = [
    ['a one-line HTML comment', 'README.md', ['<!-- Requires Node.js 18 -->', 'text'], 1],
    ['a comment opened mid-line', 'README.md', ['Intro <!--', 'Requires Node.js 18', 'end -->'], 2],
    ['a fenced code block', 'README.md', ['```', 'Requires Node.js 18', '```'], 2],
    ['a tilde fence', 'README.md', ['~~~md', 'Requires Node.js 18', '~~~'], 2],
    ['an unterminated fence', 'README.md', ['```', '', 'Requires Node.js 18'], 3],
    ['an indented code block', 'README.md', ['Example:', '', '    Requires Node.js 18'], 3],
    ['front matter', 'README.md', ['---', 'Requires Node.js 18', '---', 'text'], 2],
    ['a <pre> block', 'README.md', ['<pre>', 'Requires Node.js 18', '</pre>'], 2],
    ['a non-Markdown README', 'README.rst', ['Requires Node.js 18'], 1],
    ['a plain README with no extension', 'README', ['Requires Node.js 18'], 1],
  ];
  for (const [label, path, doc, line] of badDocs) {
    it(`rejects a documentation line in ${label}`, () => {
      const r = runtime(path, doc, line, CI_PATH, GOOD_CI, 10);
      assert.deepEqual(codes(r), ['meaning_mismatch'], label);
    });
  }

  it('accepts prose after a closed comment and a closed fence', () => {
    const doc = ['<!-- note -->', '```', 'code', '```', '', 'Requires Node.js 18'];
    assert.equal(runtime('README.md', doc, 6, CI_PATH, GOOD_CI, 10).status, 'INFERRED');
  });

  const badCi: Array<[string, string, string[], number]> = [
    ['a run: | block', CI_PATH, ['jobs:', '  b:', '    steps:', '      - run: |', '          node-version: 24'], 5],
    ['a folded > block', CI_PATH, ['jobs:', '  b:', '    steps:', '      - name: x', '        run: >-', '          node-version: 24'], 6],
    ['env, not with', CI_PATH, ['jobs:', '  b:', '    env:', '      node-version: 24', '    steps:', '      - uses: actions/setup-node@v4'], 4],
    ['the with: of another action', CI_PATH, ['jobs:', '  b:', '    steps:', '      - uses: actions/cache@v4', '        with:', '          node-version: 24'], 6],
    ['a strategy matrix', CI_PATH, ['jobs:', '  b:', '    strategy:', '      matrix:', '        node-version: 24', '    steps:', '      - uses: actions/setup-node@v4'], 5],
    ['a top-level key', CI_PATH, ['node-version: 24', 'jobs: {}'], 1],
    ['a with: outside jobs.<id>.steps', CI_PATH, ['steps:', '  - uses: actions/setup-node@v4', '    with:', '      node-version: 24'], 4],
    ['a comment line', CI_PATH, ['jobs:', '  b:', '    steps:', '      - uses: actions/setup-node@v4', '        with:', '          # node-version: 24', '          node-version: 20'], 6],
    ['a non-workflow CI file', '.travis.yml', ['node-version: 24'], 1],
    ['a workflow with an anchor', CI_PATH, ['jobs:', '  b: &job', '    steps:', '      - uses: actions/setup-node@v4', '        with:', '          node-version: 24'], 6],
    ['a workflow with a multi-line flow collection', CI_PATH, ['on: [push,', '  pull_request]', 'jobs:', '  b:', '    steps:', '      - uses: actions/setup-node@v4', '        with:', '          node-version: 24'], 8],
    ['tab indentation', CI_PATH, ['jobs:', '\tb:', '    steps:', '      - uses: actions/setup-node@v4', '        with:', '          node-version: 24'], 6],
  ];
  for (const [label, path, ci, line] of badCi) {
    it(`rejects a CI line in ${label}`, () => {
      const r = runtime('README.md', GOOD_DOC, 3, path, ci, line);
      assert.ok(codes(r).includes('meaning_mismatch'), `${label}: ${JSON.stringify(codes(r))}`);
      assert.notEqual(r.status, 'INFERRED');
    });
  }

  it('accepts other valid workflow shapes: compact steps list, quoted action, a name before uses, trailing comment', () => {
    const compact = ['jobs:', '  test:', '    steps:', '    - name: Setup', "      uses: 'actions/setup-node@v4'", '      with:', '        cache: npm', '        node-version: 24  # LTS'];
    assert.equal(runtime('README.md', GOOD_DOC, 3, CI_PATH, compact, 8).status, 'INFERRED');
    const withFirst = ['jobs:', '  test:', '    steps:', '      - with:', '          node-version: "24"', '        uses: actions/setup-node@v4'];
    assert.equal(runtime('README.md', GOOD_DOC, 3, '.github/workflows/test.yaml', withFirst, 5).status, 'INFERRED');
  });
});
