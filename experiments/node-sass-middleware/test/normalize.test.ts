import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// @ts-expect-error plain .mjs harness module without types
import { normalizeCss } from '../harness/normalize.mjs';

// Hand-written in the documented node-sass "nested" and Dart Sass "expanded" shapes. Not compiler output.
const NESTED = `body {
  margin: 0; }
  body ul {
    margin: 0;
    /* toss in a comment here */ }
    body ul li a:hover {
      color: green; }
`;
const EXPANDED = `body {
  margin: 0;
}
body ul {
  margin: 0;
  /* toss in a comment here */
}
body ul li a:hover {
  color: green;
}
`;
const COMPRESSED_A = 'body{margin:0}body ul{margin:0}body ul li a:hover{color:green}\n';
const COMPRESSED_B = 'body{margin:0;}body ul{margin:0;}body ul li a:hover{color:green;}';

describe('normalizeCss (FE-15)', () => {
  it('treats nested and expanded formatting as equal', () => {
    assert.equal(normalizeCss(NESTED), normalizeCss(EXPANDED));
    assert.equal(normalizeCss(NESTED), 'body{margin:0}body ul{margin:0;/*toss in a comment here*/}body ul li a:hover{color:green}');
  });
  it('treats a final semicolon and trailing newline as formatting', () => {
    assert.equal(normalizeCss(COMPRESSED_A), normalizeCss(COMPRESSED_B));
  });
  it('keeps meaningful differences', () => {
    const base = normalizeCss(EXPANDED);
    for (const changed of [
      EXPANDED.replace('green', '#008000'), // color rewriting is a difference
      EXPANDED.replace('margin: 0;\n}', 'margin: 0px;\n}'), // unit change
      EXPANDED.replace('a:hover', 'a:focus'), // selector change
      EXPANDED.replace('body ul li', 'body  ul>li'), // combinator change
      EXPANDED.replace('/* toss in a comment here */\n', ''), // dropped comment
      EXPANDED.replace('color: green;', 'color: green !important;'),
      'body ul {\n  margin: 0;\n}\nbody {\n  margin: 0;\n}\nbody ul li a:hover {\n  color: green;\n}\n', // rule order
    ]) {
      assert.notEqual(normalizeCss(changed), base, changed.slice(0, 80));
    }
  });
  it('keeps string contents exactly', () => {
    assert.equal(normalizeCss('.a::after { content: "two  spaces"; }'), '.a::after{content:"two  spaces"}');
    assert.notEqual(normalizeCss('.a{content:"x"}'), normalizeCss(".a{content:'x'}"));
  });
  it('rejects input it does not understand', () => {
    for (const bad of ['@charset "UTF-8"; a{b:c}', '@media print { a { b: c } }', 'a { b: c', 'a { b }', 'a { b: c } }', 'a { /* x', 'stray']) {
      assert.throws(() => normalizeCss(bad), Error, bad);
    }
  });
});
