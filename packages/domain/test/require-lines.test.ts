// CommonJS require lines (deliverable B). SYNTHETIC records shaped like real repository files.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeContentDigest, createClaimReport } from '../src/index.ts';
import type { ClaimResult, SourceRecord } from '../src/index.ts';

const SHA = 'a'.repeat(40);
const CONTENT = [
  "'use strict';",
  '',
  "var sass = require('node-sass'),",
  "    util = require('util'),",
  "    fs = require('fs');",
  "const path = require('path')",
  "// var old = require('node-sass'),",
  "var later = require('node-sass'), extra = 1;",
  "var nested = (require('node-sass'));",
  '',
].join('\n');

function claim(line: number, subject: string, content = CONTENT, kind: SourceRecord['kind'] = 'source_file'): ClaimResult {
  const record: SourceRecord = { id: 'rec_mw', repositoryId: 'github:1', snapshotSha: SHA, kind, path: 'middleware.js', author: null, content, contentDigest: computeContentDigest(content) };
  return createClaimReport(
    { repositoryId: 'github:1', repositoryFullName: 'o/r', snapshotSha: SHA, subjectModule: subject, coverage: { partial: true, description: 'test' } },
    { records: [record], evidence: [{ id: 'ev_line', recordId: 'rec_mw', startLine: line, endLine: line }] },
    { kind: 'module_import', evidenceIds: ['ev_line'] },
  );
}
const codes = (r: ClaimResult) => (r.status === 'REJECTED' ? r.errors.map((e) => e.code) : []);

describe('module_import: require lines', () => {
  it('accepts the first declarator of a comma-continued var list', () => {
    const r = claim(3, 'node-sass');
    assert.equal(r.status, 'STATED');
    if (r.status === 'STATED') {
      assert.equal(r.citations[0]?.excerpt, "var sass = require('node-sass'),");
      assert.match(r.text, /middleware\.js line 3 imports "node-sass"/);
    }
  });

  it('accepts a require without a semicolon', () => {
    assert.equal(claim(6, 'path').status, 'STATED');
  });

  it('rejects continuation declarators, which do not start a declaration (conservative)', () => {
    assert.deepEqual(codes(claim(4, 'util')), ['meaning_mismatch']);
    assert.deepEqual(codes(claim(5, 'fs')), ['meaning_mismatch']);
  });

  it('rejects a genuine require line offered for a different module', () => {
    assert.deepEqual(codes(claim(3, 'sass')), ['meaning_mismatch']);
  });

  it('rejects a commented-out require, trailing code after the comma, and wrapped requires', () => {
    assert.deepEqual(codes(claim(7, 'node-sass')), ['meaning_mismatch']);
    assert.deepEqual(codes(claim(8, 'node-sass')), ['meaning_mismatch']);
    assert.deepEqual(codes(claim(9, 'node-sass')), ['meaning_mismatch']);
  });

  it('rejects the same line in a non-source record', () => {
    assert.deepEqual(codes(claim(3, 'node-sass', CONTENT, 'documentation')), ['wrong_source_kind']);
  });

  it('rejects a require inside a block comment even with a trailing comma', () => {
    const content = ['/*', "var sass = require('node-sass'),", '*/', ''].join('\n');
    assert.deepEqual(codes(claim(2, 'node-sass', content)), ['meaning_mismatch']);
  });
});
