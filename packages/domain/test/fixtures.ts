// Synthetic records for the labeled fixture repository `revival-sass-demo`.
// Digests are computed here independently of the domain module, as ingestion would.

import { createHash } from 'node:crypto';
import type { EvidenceItem, ReportScope, SourceRecord, TrustedEvidenceStore } from '../src/index.ts';

export const REPO_ID = 'R_kgDOrevival';
export const OTHER_REPO_ID = 'R_kgDOunrelated';
export const FULL_NAME = 'revenant-fixtures/revival-sass-demo';

/** Broken head: Node 24 in CI, node-sass import, no recorded reason for the compiler. */
export const HEAD_SHA = '3f9c2d7e8b1a4c6f0e5d9a2b7c8e1f4a6d3b9c0e';
/** Older revision of the same repository. */
export const BASELINE_SHA = '1b2c3d4e5f60718293a4b5c6d7e8f90112233445';
/** Variant revision that contains an accepted decision record for the compiler. */
export const RATIONALE_SHA = '9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a291807';

export const BUILD_JS = [
  "import fs from 'node:fs';",
  "import sass from 'node-sass';",
  "import postcss from 'postcss';",
  '',
  'export function buildTheme(input, output) {',
  '  const result = sass.renderSync({ file: input });',
  '  fs.writeFileSync(output, result.css);',
  '}',
  '',
].join('\n');

export const README = [
  '# revival-sass-demo',
  '',
  'Fixture repository for REVENANT. Its broken state is deliberate.',
  '',
  'Requires Node.js 20.',
  '',
  'Run `npm run build` to compile the theme.',
  '',
].join('\n');

export const CI_YML = [
  'name: ci',
  'on: [push]',
  'jobs:',
  '  build:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - uses: actions/setup-node@v4',
  '        with:',
  '          node-version: 24',
  '      - run: npm ci',
  '      - run: npm test',
  '',
].join('\n');

export const ADR_POSTCSS = [
  '# ADR 0001: CSS post-processor',
  '',
  'Subject: postcss',
  'Status: Accepted',
  '',
  '## Rationale',
  '',
  'We use postcss to add vendor prefixes after compilation.',
  '',
].join('\n');

export const RATIONALE_EXCERPT = [
  'We chose node-sass because the theme build must run without a Dart VM on CI agents.',
  'LibSass compiled our existing partials faster than the alternatives we measured.',
].join('\n');

export const ADR_COMPILER = [
  '# ADR 0002: Sass compiler',
  '',
  'Subject: node-sass',
  'Status: Accepted',
  '',
  '## Rationale',
  '',
  RATIONALE_EXCERPT,
  '',
  '## Consequences',
  '',
  'The build depends on a native binding per Node.js version.',
  '',
].join('\n');

function digest(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function record(fields: Omit<SourceRecord, 'contentDigest'>): SourceRecord {
  return { ...fields, contentDigest: digest(fields.content) };
}

export const COMPLETE_COVERAGE = { partial: false, description: '4 of 4 selected files at this revision were read.' };

export const HEAD_SCOPE: ReportScope = {
  repositoryId: REPO_ID,
  repositoryFullName: FULL_NAME,
  snapshotSha: HEAD_SHA,
  subjectModule: 'node-sass',
  coverage: COMPLETE_COVERAGE,
};

export const RATIONALE_SCOPE: ReportScope = {
  ...HEAD_SCOPE,
  snapshotSha: RATIONALE_SHA,
  coverage: { partial: false, description: '1 of 1 selected files at this revision were read.' },
};

const author = 'Mira Okafor';

export const RECORDS: readonly SourceRecord[] = [
  record({ id: 'rec_head_build', repositoryId: REPO_ID, snapshotSha: HEAD_SHA, kind: 'source_file', path: 'src/build.js', author, content: BUILD_JS }),
  record({ id: 'rec_head_readme', repositoryId: REPO_ID, snapshotSha: HEAD_SHA, kind: 'documentation', path: 'README.md', author, content: README }),
  record({ id: 'rec_head_ci', repositoryId: REPO_ID, snapshotSha: HEAD_SHA, kind: 'ci_config', path: '.github/workflows/ci.yml', author, content: CI_YML }),
  record({ id: 'rec_head_adr_postcss', repositoryId: REPO_ID, snapshotSha: HEAD_SHA, kind: 'decision_record', path: 'docs/adr/0001-css-postprocessor.md', author, content: ADR_POSTCSS }),
  record({ id: 'rec_baseline_build', repositoryId: REPO_ID, snapshotSha: BASELINE_SHA, kind: 'source_file', path: 'src/build.js', author, content: BUILD_JS }),
  record({ id: 'rec_other_build', repositoryId: OTHER_REPO_ID, snapshotSha: HEAD_SHA, kind: 'source_file', path: 'src/build.js', author, content: BUILD_JS }),
  record({ id: 'rec_variant_adr_compiler', repositoryId: REPO_ID, snapshotSha: RATIONALE_SHA, kind: 'decision_record', path: 'docs/adr/0002-sass-compiler.md', author, content: ADR_COMPILER }),
];

export const EVIDENCE: readonly EvidenceItem[] = [
  { id: 'ev_build_import_node_sass', recordId: 'rec_head_build', startLine: 2, endLine: 2 },
  { id: 'ev_build_import_postcss', recordId: 'rec_head_build', startLine: 3, endLine: 3 },
  { id: 'ev_build_import_fs', recordId: 'rec_head_build', startLine: 1, endLine: 1 },
  { id: 'ev_readme_runtime', recordId: 'rec_head_readme', startLine: 5, endLine: 5 },
  { id: 'ev_readme_intro', recordId: 'rec_head_readme', startLine: 3, endLine: 3 },
  { id: 'ev_ci_runtime', recordId: 'rec_head_ci', startLine: 10, endLine: 10 },
  { id: 'ev_adr_postcss_rationale', recordId: 'rec_head_adr_postcss', startLine: 8, endLine: 8 },
  { id: 'ev_baseline_import', recordId: 'rec_baseline_build', startLine: 2, endLine: 2 },
  { id: 'ev_other_repo_import', recordId: 'rec_other_build', startLine: 2, endLine: 2 },
  { id: 'ev_adr_compiler_rationale', recordId: 'rec_variant_adr_compiler', startLine: 8, endLine: 9 },
];

export const STORE: TrustedEvidenceStore = { records: RECORDS, evidence: EVIDENCE };

/** Returns a store where one record's fields are replaced without recomputing its digest. */
export function withAlteredRecord(id: string, changes: Partial<SourceRecord>): TrustedEvidenceStore {
  return { records: RECORDS.map((r) => (r.id === id ? { ...r, ...changes } : r)), evidence: EVIDENCE };
}

/** Returns a store with extra server-issued evidence items. */
export function withEvidence(...items: EvidenceItem[]): TrustedEvidenceStore {
  return { records: RECORDS, evidence: [...EVIDENCE, ...items] };
}
