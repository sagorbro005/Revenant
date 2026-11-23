'use strict';
// SYNTHETIC FIXTURE for REVENANT. Written against the Node.js 20 API on purpose.
const fs = require('fs');
const path = require('path');
const util = require('util');
const sass = require('sass');

function buildTheme(name, outDir) {
  if (!util.isString(name)) {
    throw new TypeError('theme name must be a string');
  }
  const input = path.join(__dirname, '..', 'themes', name + '.scss');
  const result = sass.compile(input, { style: 'expanded' });
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, name + '.css');
  fs.writeFileSync(out, result.css + '\n');
  return out;
}

function themeNames() {
  return fs
    .readdirSync(path.join(__dirname, '..', 'themes'))
    .filter((f) => f.endsWith('.scss') && !f.startsWith('_'))
    .map((f) => f.slice(0, -5))
    .sort();
}

module.exports = { buildTheme, themeNames };

if (require.main === module) {
  const outDir = path.join(__dirname, '..', 'dist');
  for (const name of themeNames()) {
    console.log('built', path.relative(process.cwd(), buildTheme(name, outDir)));
  }
}
