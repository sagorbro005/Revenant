// The adapter_mismatch gate rule and its analyzer pairing (milestone 2, HB-5). All records are SYNTHETIC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyzeCollection, computeContentDigest, createClaimReport, readDocumentedAdapter } from '../src/index.ts';
import type { ClaimResult, EvidenceItem, ReportScope, SourceRecord, TrustedManifest } from '../src/index.ts';

const SHA = 'c'.repeat(40);
const REPO = 'github:5150';
const FULL = 'synthetic/adapter-demo';
function rec(id: string, kind: SourceRecord['kind'], path: string, content: string, over: Partial<SourceRecord> = {}): SourceRecord {
  return { id, repositoryId: REPO, snapshotSha: SHA, kind, path, author: null, content, contentDigest: computeContentDigest(content), ...over };
}
const README = ['# demo', '', 'This project uses node-sass to compile its theme.', '', '```sh', 'npm install sass', '```', ''].join('\n');
const BUILD = ["'use strict';", "const sass = require('sass');", '', 'module.exports = (file) => sass.compile(file);', ''].join('\n');
const SCOPE: ReportScope = { repositoryId: REPO, repositoryFullName: FULL, snapshotSha: SHA, subjectModule: 'sass', coverage: { partial: true, description: 'Bounded synthetic collection.' } };
const MANIFEST: TrustedManifest = { dependencies: ['sass'], declared: ['eslint', 'sass'] };
const DOC_EV: EvidenceItem = { id: 'ev_doc', recordId: 'rec_readme', startLine: 3, endLine: 3 };
const IMP_EV: EvidenceItem = { id: 'ev_imp', recordId: 'rec_build', startLine: 2, endLine: 2 };

function ask(extra: SourceRecord[] = [], opts: { manifest?: TrustedManifest | null; readme?: string; build?: string; evidence?: EvidenceItem[]; ids?: string[] } = {}): ClaimResult {
  const records = [rec('rec_readme', 'documentation', 'README.md', opts.readme ?? README), rec('rec_build', 'source_file', 'lib/build.js', opts.build ?? BUILD), ...extra];
  const evidence = [DOC_EV, IMP_EV, ...(opts.evidence ?? [])];
  const manifest = 'manifest' in opts ? opts.manifest : MANIFEST;
  return createClaimReport(SCOPE, { records, evidence, manifest }, { kind: 'adapter_mismatch', evidenceIds: opts.ids ?? ['ev_doc', 'ev_imp'] });
}
const codes = (r: ClaimResult): string[] => (r.status === 'REJECTED' ? r.errors.map((e) => e.code) : []);
const detail = (r: ClaimResult): string => (r.status === 'REJECTED' ? r.errors.map((e) => e.detail).join(' | ') : '');

describe('adapter_mismatch: positive case', () => {
  const r = ask();
  it('infers that the documentation names one adapter while the code imports another, with its limits', () => {
    assert.equal(r.status, 'INFERRED');
    if (r.status !== 'INFERRED') return;
    assert.equal(r.relation, 'documented_adapter_differs');
    assert.deepEqual(r.citations.map((c) => [c.path, c.startLine, c.excerpt]), [
      ['README.md', 3, 'This project uses node-sass to compile its theme.'],
      ['lib/build.js', 2, "const sass = require('sass');"],
    ]);
    assert.match(r.text, /documentation names node-sass .* while the code imports sass/);
    assert.match(r.text, /do not show which one runs/);
    assert.match(r.uncertainty.doesNotEstablish, /Which adapter actually runs/);
    assert.ok(r.uncertainty.weakenedBy.some((w) => /not collected/.test(w)));
    assert.equal(r.citations[0]!.url, `https://github.com/${FULL}/blob/${SHA}/README.md#L3`);
  });
  it('accepts an ES module import and the other affirmative verbs', () => {
    const esm = ask([], { build: "import fs from 'node:fs';\nimport * as sass from 'sass';\n" });
    assert.equal(esm.status, 'INFERRED');
    for (const verb of ['requires', 'is built with', 'compiles with', 'depends on', 'Uses']) {
      assert.equal(ask([], { readme: `# demo\n\nThe theme ${verb} \`node-sass\`.\n` }).status, 'INFERRED', verb);
    }
  });
});

describe('adapter_mismatch: ambiguity is never published', () => {
  it('both members imported', () => {
    const r = ask([rec('rec_other', 'source_file', 'lib/legacy.js', "const old = require('node-sass');\n")]);
    assert.deepEqual(codes(r), ['relation_not_satisfied']);
    assert.match(detail(r), /both members are imported/);
  });
  it('both members declared (in any dependency field)', () => {
    assert.deepEqual(codes(ask([], { manifest: { dependencies: ['sass'], declared: ['node-sass', 'sass'] } })), ['relation_not_satisfied']);
  });
  it('the imported member is not a declared runtime dependency', () => {
    assert.deepEqual(codes(ask([], { manifest: { dependencies: [], declared: ['sass'] } })), ['relation_not_satisfied']);
  });
  it('a conditional or try import of a family member elsewhere', () => {
    const tryImport = ['let sass;', 'try {', "  sass = require('sass-embedded');", '} catch {}', ''].join('\n');
    const r = ask([rec('rec_try', 'source_file', 'lib/optional.js', tryImport)]);
    assert.deepEqual(codes(r), ['relation_not_satisfied']);
    assert.match(detail(r), /context the gate cannot establish/);
    const cond = ask([rec('rec_if', 'source_file', 'lib/pick.js', "if (process.env.X) {\n  const s = require('sass');\n}\n")]);
    assert.deepEqual(codes(cond), ['relation_not_satisfied']);
  });
  it('a cited import inside a block is not an established import', () => {
    const nested = ['function load() {', "  const sass = require('sass');", '  return sass;', '}', ''].join('\n');
    assert.deepEqual(codes(ask([], { build: nested })), ['meaning_mismatch']);
  });
  it('two documentation lines naming different members', () => {
    const r = ask([rec('rec_guide', 'documentation', 'docs/guide.md', '# Guide\n\nThe build requires sass.\n')]);
    assert.deepEqual(codes(r), ['meaning_mismatch']);
    assert.match(detail(r), /documentation is ambiguous/);
  });
  it('a missing or failed manifest', () => {
    assert.deepEqual(codes(ask([], { manifest: null })), ['incomplete_coverage']);
    const r = createClaimReport(SCOPE, { records: [rec('rec_readme', 'documentation', 'README.md', README), rec('rec_build', 'source_file', 'lib/build.js', BUILD)], evidence: [DOC_EV, IMP_EV] }, { kind: 'adapter_mismatch', evidenceIds: ['ev_doc', 'ev_imp'] });
    assert.deepEqual(codes(r), ['incomplete_coverage']);
  });
  it('a member only in a comment or a string elsewhere fails closed', () => {
    assert.deepEqual(codes(ask([rec('rec_c', 'source_file', 'lib/c.js', "// const s = require('node-sass');\n")])), ['relation_not_satisfied']);
    assert.deepEqual(codes(ask([rec('rec_s', 'source_file', 'lib/s.js', "const hint = \"require('node-sass')\";\n")])), ['relation_not_satisfied']);
  });
  it('an import cited from a test file', () => {
    const r = createClaimReport(
      SCOPE,
      { records: [rec('rec_readme', 'documentation', 'README.md', README), rec('rec_t', 'source_file', 'test/build.test.js', BUILD)], evidence: [DOC_EV, { id: 'ev_t', recordId: 'rec_t', startLine: 2, endLine: 2 }], manifest: MANIFEST },
      { kind: 'adapter_mismatch', evidenceIds: ['ev_doc', 'ev_t'] },
    );
    assert.deepEqual(codes(r), ['meaning_mismatch']);
    assert.match(detail(r), /test file/);
  });
  it('another family', () => {
    const r = ask([], { readme: '# demo\n\nThe service uses pg for storage.\n', manifest: { dependencies: ['sass'], declared: ['sass'] } });
    assert.deepEqual(codes(r), ['relation_not_satisfied']);
    assert.match(detail(r), /not members of the same adapter family/);
  });
  it('the same member on both sides', () => {
    assert.deepEqual(codes(ask([], { readme: '# demo\n\nThis project uses sass.\n' })), ['relation_not_satisfied']);
  });
  it('a documentation line that is not prose (a fenced code block)', () => {
    const inside = ask([], { readme: '# demo\n```\nThis project uses node-sass.\n```\n' });
    assert.deepEqual(codes(inside), ['meaning_mismatch']);
    assert.match(detail(inside), /not ordinary documentation prose/);
  });
  it('a tampered record anywhere in scope', () => {
    const other = rec('rec_x', 'source_file', 'lib/x.js', "const x = 1;\n");
    assert.deepEqual(codes(ask([{ ...other, content: "const x = require('node-sass');\n" }])), ['incomplete_coverage']);
    const readme = rec('rec_readme', 'documentation', 'README.md', README);
    const r = createClaimReport(SCOPE, { records: [{ ...readme, content: README.replace('node-sass', 'sass-embedded') }, rec('rec_build', 'source_file', 'lib/build.js', BUILD)], evidence: [DOC_EV, IMP_EV], manifest: MANIFEST }, { kind: 'adapter_mismatch', evidenceIds: ['ev_doc', 'ev_imp'] });
    assert.ok(codes(r).includes('digest_mismatch'));
  });
  it('a record from another snapshot', () => {
    const r = createClaimReport(SCOPE, { records: [rec('rec_readme', 'documentation', 'README.md', README, { snapshotSha: 'd'.repeat(40) }), rec('rec_build', 'source_file', 'lib/build.js', BUILD)], evidence: [DOC_EV, IMP_EV], manifest: MANIFEST }, { kind: 'adapter_mismatch', evidenceIds: ['ev_doc', 'ev_imp'] });
    assert.deepEqual(codes(r), ['wrong_snapshot']);
  });
  it('one evidence ID is not enough', () => {
    assert.deepEqual(codes(ask([], { ids: ['ev_doc'] })), ['incomplete_coverage']);
  });
});

describe('readDocumentedAdapter', () => {
  const yes: Array<[string, string]> = [
    ['This project uses node-sass to compile its theme.', 'node-sass'],
    ['- Requires `better-sqlite3`.', 'better-sqlite3'],
    ['The CLI depends on the mysql2 driver.', 'mysql2'],
  ];
  const no = [
    'This project no longer uses node-sass.',
    'It does not use node-sass.',
    'Uses node-sass or sass, depending on the platform.',
    'Uses node-sass and sass.',
    'Uses Sass for styles.',
    'Thanks to node-sass for years of service.',
    'Uses node-sass-middleware to serve styles.',
    'Optionally uses sass-embedded.',
    'We migrated from node-sass, and now use sass.',
  ];
  for (const [line, m] of yes) it(`reads "${line}" as ${m}`, () => assert.equal(readDocumentedAdapter(line), m));
  for (const line of no) it(`does not read "${line}"`, () => assert.equal(readDocumentedAdapter(line), null));
});

describe('analyzeCollection: adapter pairing', () => {
  const manifestText = JSON.stringify({ dependencies: { sass: '^1.0.0' }, devDependencies: { eslint: '^9.0.0' } });
  const base = (records: SourceRecord[]) =>
    analyzeCollection({ repositoryId: REPO, repositoryFullName: FULL, snapshotSha: SHA, records, manifestText, coverage: SCOPE.coverage, notCollected: [] });
  it('publishes the INFERRED finding exactly as the gate returns it, and proposes a decision step', () => {
    const a = base([rec('rec_readme', 'documentation', 'README.md', README), rec('rec_build', 'source_file', 'lib/build.js', BUILD)]);
    const found = a.findings.filter((f) => f.kind === 'adapter_mismatch');
    assert.equal(found.length, 1);
    assert.equal(found[0]!.status, 'INFERRED');
    assert.ok(a.steps.some((s) => s.id.startsWith('adapter-') && s.availability === 'proposed'));
  });
  it('lists an ambiguous pair under "checked but not published" with its reason code', () => {
    const a = base([
      rec('rec_readme', 'documentation', 'README.md', README),
      rec('rec_build', 'source_file', 'lib/build.js', BUILD),
      rec('rec_legacy', 'source_file', 'lib/legacy.js', "const old = require('node-sass');\n"),
    ]);
    assert.equal(a.findings.filter((f) => f.kind === 'adapter_mismatch').length, 0);
    const s = a.suppressed.filter((x) => x.kind === 'adapter_mismatch');
    assert.equal(s.length, 1);
    assert.equal(s[0]!.subject, 'sass');
    assert.match(s[0]!.why, /relation_not_satisfied/);
  });
  it('asks nothing when the documentation names only the imported member', () => {
    const a = base([rec('rec_readme', 'documentation', 'README.md', '# demo\n\nThis project uses sass.\n'), rec('rec_build', 'source_file', 'lib/build.js', BUILD)]);
    assert.equal(a.findings.filter((f) => f.kind === 'adapter_mismatch').length, 0);
    assert.equal(a.suppressed.filter((x) => x.kind === 'adapter_mismatch').length, 0);
  });
});

describe('adapter_mismatch regressions (session 24 review)', () => {
  const withLine = (extra: string) => `# demo\n\nThis project uses node-sass to compile its theme.\n\n${extra}\n`;
  it('bug 1: any prose line that mentions another family member blocks the inference, affirmative or not', () => {
    for (const extra of ['We migrated the build to sass in v3.', 'Both node-sass and sass are supported.', 'The build runs on sass.', 'See the sass docs for options.']) {
      const r = ask([], { readme: withLine(extra) });
      assert.deepEqual(codes(r), ['meaning_mismatch'], extra);
      assert.match(detail(r), /README\.md line 5 mentions "sass"/, extra);
    }
  });
  it('bug 1: the other mention may be in another documentation file', () => {
    const r = ask([rec('rec_guide', 'documentation', 'docs/guide.md', '# Guide\n\nWe switched to sass last year.\n')]);
    assert.deepEqual(codes(r), ['meaning_mismatch']);
    assert.match(detail(r), /docs\/guide\.md line 3 mentions "sass"/);
  });
  it('bug 1: mentions in code blocks are not prose and do not block, and mentions of the same member are fine', () => {
    assert.equal(ask([], { readme: withLine('```sh\nnpm install sass\n```') }).status, 'INFERRED');
    assert.equal(ask([], { readme: withLine('node-sass compiles the theme files.') }).status, 'INFERRED');
    assert.equal(ask([], { readme: withLine('Works with node-sass-middleware.') }).status, 'INFERRED', 'a package that only contains a member name is not a member');
  });
  it('bug 2: conditional or qualified lines are not affirmative', () => {
    for (const line of [
      'If you build the legacy theme, it requires node-sass.',
      'When targeting IE11 the theme uses node-sass.',
      'Older releases of this package depends on node-sass.',
      'The theme can use node-sass.',
      'Some builds use node-sass.',
      'Only the docs site uses node-sass.',
    ]) {
      assert.equal(readDocumentedAdapter(line), null, line);
      assert.deepEqual(codes(ask([], { readme: `# demo\n\n${line}\n` })), ['meaning_mismatch'], line);
    }
    assert.equal(readDocumentedAdapter('This project uses node-sass to compile its theme.'), 'node-sass');
  });
  it('bug 3: any load of the documented member, including subpaths, require.resolve and template literals, blocks the inference', () => {
    for (const load of [
      "const pkg = require('node-sass/package.json');",
      "const where = require.resolve('node-sass');",
      'const s = require(`node-sass`);',
      "import render from 'node-sass/lib/render.js';",
      "const lazy = import('node-sass');",
    ]) {
      const r = ask([rec('rec_extra', 'source_file', 'lib/extra.js', `${load}\n`)]);
      assert.deepEqual(codes(r), ['relation_not_satisfied'], load);
      assert.match(detail(r), /lib\/extra\.js line 1 also loads "node-sass/, load);
    }
  });
  it('bug 3: a subpath load of the imported member elsewhere is a context the gate cannot establish', () => {
    const r = ask([rec('rec_extra', 'source_file', 'lib/extra.js', "const pkg = require('sass/package.json');\n")]);
    assert.deepEqual(codes(r), ['relation_not_satisfied']);
    assert.match(detail(r), /context the gate cannot establish/);
  });
  it('a dynamic template literal is not read as a load of any package', () => {
    assert.equal(ask([rec('rec_extra', 'source_file', 'lib/extra.js', 'const x = require(`${base}/node-sass`);\n')]).status, 'INFERRED');
  });
});

describe('analyzeCollection: suppressed adapter entries (bug 5)', () => {
  const manifestText = JSON.stringify({ dependencies: { sass: '^1.0.0' } });
  it('each suppressed entry pairs its own pointer with its own errors', () => {
    const a = analyzeCollection({
      repositoryId: REPO, repositoryFullName: FULL, snapshotSha: SHA, manifestText, coverage: SCOPE.coverage, notCollected: [],
      records: [
        rec('rec_readme', 'documentation', 'README.md', README),
        rec('rec_a', 'source_file', 'lib/a.js', "const sass = require('sass');\n"),
        rec('rec_b', 'source_file', 'lib/b.js', "let s;\ntry {\n  s = require('sass');\n} catch {}\n"),
      ],
    });
    const s = a.suppressed.filter((x) => x.kind === 'adapter_mismatch');
    assert.equal(s.length, 1);
    const entry = s[0]!;
    const fresh = createClaimReport(
      { ...SCOPE, subjectModule: 'sass' },
      { records: [rec('rec_readme', 'documentation', 'README.md', README), rec('rec_a', 'source_file', 'lib/a.js', "const sass = require('sass');\n"), rec('rec_b', 'source_file', 'lib/b.js', "let s;\ntry {\n  s = require('sass');\n} catch {}\n")],
        evidence: entry.pointers.map((p, i) => ({ id: entry.evidenceIds[i]!, recordId: p.recordId, startLine: p.startLine, endLine: p.endLine })), manifest: { dependencies: ['sass'], declared: ['sass'] } },
      { kind: 'adapter_mismatch', evidenceIds: [...entry.evidenceIds] },
    );
    assert.equal(fresh.status, 'REJECTED');
    assert.deepEqual(entry.errors, fresh.status === 'REJECTED' ? fresh.errors : null, 'the listed errors are exactly what the gate returns for the listed pointers');
  });
});
