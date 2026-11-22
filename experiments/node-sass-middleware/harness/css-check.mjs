// REVENANT-owned oracle and behaviour probes (C-CSS, C-ARTIFACT, FE-14). Runs inside the execution container.
// Drives the repository's middleware.js over a loopback HTTP server. Standard library only.
// Usage: node css-check.mjs <appDir> <outDir> <label>
import { cpSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { normalizeCss } from './normalize.mjs';

const [appDir, outDir, label] = process.argv.slice(2);
const require = createRequire(join(appDir, 'package.json'));
const middleware = require(join(appDir, 'middleware.js'));
const scratch = join(process.env.HOME, 'probe');
const sha = (s) => createHash('sha256').update(s).digest('hex');
mkdirSync(join(outDir, 'css'), { recursive: true });
mkdirSync(join(outDir, 'artifacts'), { recursive: true });
const results = { label, fixtures: {}, probes: {}, themes: {}, uncaught: [] };
process.on('uncaughtException', (e) => results.uncaught.push(String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')));

/** One request through the middleware. Resolves with status, body and the error passed to next, if any. */
function request(mw, path, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let nextErr = null;
    let nextCalled = false;
    const server = http.createServer((req, res) => {
      mw(req, res, (err) => {
        nextCalled = true;
        if (err) {
          nextErr = { line: err.line ?? null, column: err.column ?? null, file: err.file ? basename(String(err.file)) : null, message: String(err.message ?? '').split('\n')[0].slice(0, 300) };
          res.statusCode = 500;
        } else res.statusCode = 404;
        res.end('next');
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const timer = setTimeout(() => { server.close(); resolve({ status: 'timeout', body: '', nextErr, nextCalled }); }, timeoutMs);
      http.get({ host: '127.0.0.1', port: server.address().port, path }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { body += d; });
        res.on('end', () => { clearTimeout(timer); server.close(); resolve({ status: res.statusCode, body, nextErr, nextCalled }); });
      }).on('error', (e) => { clearTimeout(timer); server.close(); resolve({ status: 'error', body: String(e), nextErr, nextCalled }); });
    });
  });
}

function norm(css) {
  try { return { ok: true, value: normalizeCss(css) }; } catch (e) { return { ok: false, value: `unparseable: ${e.message}` }; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- C-CSS: repository fixtures through the middleware, default and compressed styles
for (const syntax of ['scss', 'sass']) {
  for (const style of ['default', 'compressed']) {
    const dir = join(scratch, `fx-${syntax}-${style}`);
    mkdirSync(dir, { recursive: true });
    for (const n of ['test', 'index']) cpSync(join(appDir, 'test', 'fixtures', `${n}.${syntax}`), join(dir, `${n}.${syntax}`));
    const opts = { src: dir, dest: dir, response: true, indentedSyntax: syntax === 'sass', log: () => {} };
    if (style === 'compressed') opts.outputStyle = 'compressed';
    for (const n of ['test', 'index']) {
      const r = await request(middleware(opts), `/${n}.css`);
      const key = `${syntax}.${n}.${style}`;
      writeFileSync(join(outDir, 'css', `${key}.css`), r.body);
      results.fixtures[key] = { status: r.status, rawSha256: sha(r.body), normalized: norm(r.body), nextErr: r.nextErr };
    }
  }
}

// ---- P-ERROR
{
  const dir = join(scratch, 'error');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'bad.scss'), readFileSync(join(appDir, 'test', 'fixtures', 'test.scss'), 'utf8') + '\nbody { background;: red; }');
  const r = await request(middleware({ src: dir, dest: dir, response: true, log: () => {} }), '/bad.css');
  results.probes.error = { status: r.status, nextCalled: r.nextCalled, nextErr: r.nextErr };
}

// ---- P-INCLUDE: partial outside src, found through includePaths
{
  const src = join(scratch, 'inc-src');
  const lib = join(scratch, 'inc-lib');
  mkdirSync(src, { recursive: true });
  mkdirSync(lib, { recursive: true });
  writeFileSync(join(lib, '_shared.scss'), '$ink: #1d4ed8;\n.shared { margin: 2px; }\n');
  writeFileSync(join(src, 'main.scss'), "@import 'shared';\n.page { color: $ink; }\n");
  const r = await request(middleware({ src, dest: src, response: true, includePaths: [lib], log: () => {} }), '/main.css');
  writeFileSync(join(outDir, 'css', 'probe.include.css'), r.body);
  results.probes.include = { status: r.status, rawSha256: sha(r.body), normalized: norm(r.body), nextErr: r.nextErr };
}

// ---- P-DEPS: includedFiles must drive recompilation when an imported partial changes
{
  const dir = join(scratch, 'deps');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '_part.scss'), '.part { color: red; }\n');
  writeFileSync(join(dir, 'main.scss'), "@import 'part';\n");
  const mw = middleware({ src: dir, dest: dir, response: false, log: () => {} });
  const first = await request(mw, '/main.css');
  const css1 = existsSync(join(dir, 'main.css')) ? readFileSync(join(dir, 'main.css'), 'utf8') : null;
  await sleep(1100);
  writeFileSync(join(dir, '_part.scss'), '.part { color: blue; }\n');
  const future = new Date(Date.now() + 2000);
  utimesSync(join(dir, '_part.scss'), future, future);
  const second = await request(mw, '/main.css');
  const css2 = existsSync(join(dir, 'main.css')) ? readFileSync(join(dir, 'main.css'), 'utf8') : null;
  results.probes.deps = {
    firstStatus: first.status, secondStatus: second.status, nextErr: second.nextErr ?? first.nextErr,
    firstHasRed: css1 !== null && /color:\s*red/.test(css1), secondHasBlue: css2 !== null && /color:\s*blue/.test(css2),
  };
}

// ---- P-SOURCEMAP
{
  const dir = join(scratch, 'map');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '_part.scss'), '.m { color: red; }\n');
  writeFileSync(join(dir, 'index.scss'), "@import 'part';\n");
  const logged = [];
  const r = await request(middleware({ src: dir, dest: dir, response: false, sourceMap: true, log: (sev, key, val) => logged.push([sev, key, String(val)]) }), '/index.css');
  const mapPath = join(dir, 'index.css.map');
  let map = null;
  try { map = JSON.parse(readFileSync(mapPath, 'utf8')); } catch { map = null; }
  results.probes.sourcemap = {
    status: r.status, nextErr: r.nextErr, mapExists: existsSync(mapPath),
    version: map?.version ?? null, sources: map?.sources ?? null,
    renderLogValues: logged.filter((l) => l[1] === 'render').map((l) => l[2].replace(dir, '<dir>')),
  };
  if (map) writeFileSync(join(outDir, 'css', 'probe.sourcemap.json'), JSON.stringify(map, null, 2));
}

// ---- C-ARTIFACT: a selectable input that changes visible output
{
  const dir = join(scratch, 'themes');
  cpSync('/harness/themes', dir, { recursive: true });
  const expected = JSON.parse(readFileSync('/harness/themes/expected.json', 'utf8'));
  const template = readFileSync('/harness/themes/preview.html.tmpl', 'utf8');
  for (const [name, want] of Object.entries(expected)) {
    const r = await request(middleware({ src: dir, dest: dir, response: true, log: () => {} }), `/${name}.css`);
    const n = norm(r.body);
    writeFileSync(join(outDir, 'artifacts', `${name}.css`), r.body);
    const safeCss = r.body.replace(/</g, '\\3C ');
    writeFileSync(join(outDir, 'artifacts', `preview-${name}.html`), template.replaceAll('{{THEME}}', name).replace('{{CSS}}', safeCss).replace('{{LABEL}}', label));
    results.themes[name] = { status: r.status, rawSha256: sha(r.body), normalized: n, containsExpected: n.ok && want.every((w) => n.value.includes(w)) };
  }
}

writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify({ fixtures: Object.keys(results.fixtures).length, probes: Object.keys(results.probes), themes: Object.keys(results.themes), uncaught: results.uncaught.length }));
process.exit(0);
