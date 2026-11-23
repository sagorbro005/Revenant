// REVENANT-owned CSS oracle for the SYNTHETIC fixture. Independent of the fixture's own tests.
// Usage: node css-oracle.mjs <cssDir> <expected.json> <report.json>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { normalizeCss } from './normalize.mjs';

const [dir, expectedPath, out] = process.argv.slice(2);
const expected = JSON.parse(readFileSync(expectedPath, 'utf8'));
const themes = {};
let ok = true;
for (const [name, want] of Object.entries(expected)) {
  const file = join(dir, `${name}.css`);
  if (!existsSync(file)) { themes[name] = { present: false }; ok = false; continue; }
  const raw = readFileSync(file, 'utf8');
  let normalized = null;
  let error = null;
  try { normalized = normalizeCss(raw); } catch (e) { error = String(e.message); }
  const missing = normalized === null ? want : want.filter((w) => !normalized.includes(w));
  themes[name] = { present: true, sha256: createHash('sha256').update(raw).digest('hex'), normalized, error, missing };
  if (missing.length > 0) ok = false;
}
const digests = Object.values(themes).map((t) => t.sha256).filter(Boolean);
const distinct = new Set(digests).size === Object.keys(expected).length;
if (!distinct) ok = false;
writeFileSync(out, JSON.stringify({ ok, distinct, themes }, null, 2) + '\n');
console.log(JSON.stringify({ ok, distinct, themes: Object.fromEntries(Object.entries(themes).map(([k, v]) => [k, v.missing ?? 'absent'])) }));
process.exit(ok ? 0 : 1);
