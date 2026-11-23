'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { buildTheme, themeNames } = require('../scripts/build-theme.js');

test('every theme compiles to CSS with its accent colour', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'themes-'));
  const expected = { ember: '#c2410c', moss: '#4d7c0f' };
  assert.deepEqual(themeNames(), Object.keys(expected));
  for (const [name, accent] of Object.entries(expected)) {
    const css = fs.readFileSync(buildTheme(name, out), 'utf8');
    assert.match(css, new RegExp('background-color: ' + accent + ';'));
  }
});
