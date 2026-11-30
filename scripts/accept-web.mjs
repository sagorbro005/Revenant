// Manual acceptance checks in a real headless browser (Edge or Chrome), driven by the keyboard only, through the
// Chrome DevTools Protocol. No new dependencies (Node's built-in WebSocket). Not part of npm test.
//
// It runs against an already started server and does REAL work:
//   - a live import through the form (read-only GitHub requests, about 6 to 36 of the 60 per hour without a token);
//   - the controlled repair demo (real containers; needs Docker Desktop and the pinned image).
//
// Usage: node scripts/accept-web.mjs [--base http://127.0.0.1:4180] [--repo https://github.com/owner/name]
//                                    [--out results.json] [--shots <dir>] [--skip-import] [--skip-demo]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? dflt : process.argv[i + 1];
};
const BASE = arg('--base', 'http://127.0.0.1:4180');
const REPO = arg('--repo', 'https://github.com/sass/node-sass-middleware');
const OUT = arg('--out', null);
const SHOTS = arg('--shots', null);
const SKIP_IMPORT = process.argv.includes('--skip-import');
const SKIP_DEMO = process.argv.includes('--skip-demo');
const browser = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((b) => existsSync(b));
if (browser === undefined) {
  console.error('No Edge or Chrome found. Acceptance checks not run.');
  process.exit(2);
}
if (SHOTS !== null) mkdirSync(resolve(SHOTS), { recursive: true });

const results = { base: BASE, browser: browser.split('/').pop(), startedAt: new Date().toISOString(), checks: [], issues: [], facts: {} };
const check = (name, ok, detail = '') => {
  results.checks.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
};
const issue = (page, kind, detail) => results.issues.push({ page, kind, detail });
const note = (page, kind, detail) => (results.notes ??= []).push({ page, kind, detail });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- browser and protocol --------------------------------------------------------------------------------------
const PORT = 9333;
const profile = mkdtempSync(join(tmpdir(), 'revenant-accept-'));
const proc = spawn(browser, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, 'about:blank'], { stdio: 'ignore' });
let target = null;
for (let i = 0; i < 60 && target === null; i += 1) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page') ?? null;
  } catch { /* not up yet */ }
  if (target === null) await sleep(250);
}
if (target === null) throw new Error('browser did not expose a page target');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id !== undefined && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message));
    else p.resolve(m.result);
  }
};
const send = (method, params = {}) => new Promise((ok, fail) => {
  const id = ++seq;
  pending.set(id, { resolve: ok, reject: fail });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expression, ms, label) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await evaluate(expression);
      if (v) return v;
    } catch { /* page navigating */ }
    await sleep(250);
  }
  throw new Error(`timed out after ${ms} ms: ${label}`);
};
const KEYS = {
  Tab: { code: 'Tab', vk: 9 },
  Enter: { code: 'Enter', vk: 13, text: '\r' },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
};
const press = async (key, shift = false) => {
  const k = KEYS[key];
  const base = { key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: shift ? 8 : 0 };
  await send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...base, ...(k.text ? { text: k.text, unmodifiedText: k.text } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
};
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
const desktop = () => send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
const narrow = () => send('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, deviceScaleFactor: 2, mobile: true });
await desktop();

const go = async (path) => {
  await send('Page.navigate', { url: `${BASE}${path}` });
  await waitFor(`document.readyState === 'complete' && document.querySelector('main h1') !== null`, 20_000, `load ${path}`);
  await sleep(600);
};
const settle = (ms = 20_000) => waitFor(`!/Loading/.test(document.querySelector('main').innerText)`, ms, 'content loaded').catch(() => false);
const shot = async (name) => {
  if (SHOTS === null) return;
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  writeFileSync(join(resolve(SHOTS), name), Buffer.from(r.data, 'base64'));
};

// ---- page probes -----------------------------------------------------------------------------------------------
const ACTIVE = `(() => {
  const e = document.activeElement;
  if (!e || e === document.body || e === document.documentElement) return null;
  const r = e.getBoundingClientRect();
  const cs = getComputedStyle(e);
  const name = (e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].textContent) || e.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 90);
  return {
    tag: e.tagName.toLowerCase(), type: e.getAttribute('type'), id: e.id || null, inputName: e.getAttribute('name'), name, href: e.getAttribute('href'),
    section: e.closest('section') ? e.closest('section').getAttribute('aria-labelledby') : null,
    outline: cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) === 0 ? 'none' : cs.outlineStyle + ' ' + cs.outlineWidth,
    // WCAG 2.4.11 (AA): the focused element must not be entirely hidden. Partly outside the viewport is noted, not failed.
    onScreen: r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight,
    partial: !(r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1),
    rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(','),
  };
})()`;
const describe = (a) => (a === null ? '(body)' : `${a.tag}${a.type ? `[${a.type}]` : ''} "${a.name.slice(0, 50)}"`);

/** Presses Tab until `pred(active)` holds. Every focus stop is checked for a visible indicator and on-screen position. */
async function tabTo(page, pred, max = 400) {
  for (let i = 0; i < max; i += 1) {
    await press('Tab');
    const a = await evaluate(ACTIVE);
    if (a !== null && a.outline === 'none') issue(page, 'focus_without_indicator', describe(a));
    if (a !== null && !a.onScreen) issue(page, 'focus_off_screen', `${describe(a)} rect=${a.rect}`);
    else if (a !== null && a.partial) note(page, 'focus_partly_outside_viewport', `${describe(a)} rect=${a.rect}`);
    if (a !== null && pred(a)) return a;
  }
  return null;
}

/** One full Tab cycle from the top. Reports the number of stops and whether focus came back to the start (no trap). */
async function tabCycle(page) {
  await evaluate(`document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); true`);
  const stops = [];
  let first = null;
  for (let i = 0; i < 600; i += 1) {
    await press('Tab');
    const a = await evaluate(ACTIVE);
    const key = a === null ? '(body)' : `${a.tag}|${a.name}|${a.href}|${a.id}|${a.inputName}`;
    if (first === null) first = key;
    else if (key === first) return { stops, returned: true };
    if (a !== null && a.outline === 'none') issue(page, 'focus_without_indicator', describe(a));
    if (a !== null && !a.onScreen) issue(page, 'focus_off_screen', `${describe(a)} rect=${a.rect}`);
    else if (a !== null && a.partial) note(page, 'focus_partly_outside_viewport', `${describe(a)} rect=${a.rect}`);
    stops.push(describe(a));
  }
  return { stops, returned: false };
}

const HEADINGS = `[...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((h) => h.getClientRects().length > 0).map((h) => [Number(h.tagName[1]), h.textContent.trim().slice(0, 60)])`;
const OVERFLOW = `(() => {
  const w = document.documentElement.clientWidth;
  const clipped = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
  const off = [];
  for (const e of document.querySelectorAll('main *, header *')) {
    const r = e.getBoundingClientRect();
    if (r.width > 0 && r.right > w + 1 && !clipped(e) && !e.classList.contains('skip')) off.push(e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ').join('.') : '') + ' right=' + Math.round(r.right) + ' "' + e.textContent.trim().slice(0, 50) + '" in ' + e.parentElement.tagName.toLowerCase() + '.' + String(e.parentElement.className).split(' ').join('.'));
  }
  return { viewport: w, scrollWidth: document.documentElement.scrollWidth, offenders: off.slice(0, 6) };
})()`;
const CONTRAST = `(() => {
  const parse = (s) => { const m = /rgba?\\(([^)]+)\\)/.exec(s); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (t, b) => { const a = t[3] + b[3] * (1 - t[3]); return a === 0 ? [0, 0, 0, 0] : [0, 1, 2].map((i) => (t[i] * t[3] + b[i] * b[3] * (1 - t[3])) / a).concat(a); };
  const bgOf = (el) => { const st = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) st.push(c); if (c && c[3] >= 1) break; } let col = [255, 255, 255, 1]; for (let i = st.length - 1; i >= 0; i--) col = over(st[i], col); return col; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const out = []; const seen = new Set(); let checked = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (el.closest(':disabled') || el.classList.contains('skip')) continue;
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const fg0 = parse(cs.color); if (!fg0) continue;
    checked++;
    const bg = bgOf(el); const fg = over(fg0, bg);
    const a = lum(fg), b = lum(bg); const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(cs.fontSize); const need = size >= 24 || (Number(cs.fontWeight) >= 700 && size >= 18.66) ? 3 : 4.5;
    if (ratio < need) { const key = cs.color + '|' + bg.join(','); if (seen.has(key)) continue; seen.add(key); out.push({ text: el.textContent.trim().slice(0, 40), tag: el.tagName.toLowerCase(), color: cs.color, bg: 'rgb(' + bg.slice(0, 3).map(Math.round).join(',') + ')', ratio: Math.round(ratio * 100) / 100, need }); }
  }
  return { checked, failures: out };
})()`;

async function audit(page) {
  const h = await evaluate(HEADINGS);
  const h1 = h.filter(([l]) => l === 1).length;
  const jumps = h.filter(([l], i) => i > 0 && l > h[i - 1][0] + 1).map(([l, t]) => `h${l} "${t}"`);
  check(`${page}: one h1 and no skipped heading levels`, h1 === 1 && jumps.length === 0, `h1=${h1}${jumps.length ? `; jumps: ${jumps.join(', ')}` : ''}`);
  await send('Accessibility.enable');
  const { nodes } = await send('Accessibility.getFullAXTree');
  const unnamed = nodes
    .filter((n) => !n.ignored && ['button', 'link', 'textbox', 'radio', 'checkbox', 'combobox', 'img', 'heading'].includes(n.role?.value) && !(n.name?.value ?? '').trim())
    .map((n) => n.role.value);
  check(`${page}: every control, link, image and heading has an accessible name`, unnamed.length === 0, unnamed.length ? `unnamed: ${unnamed.join(', ')}` : `${nodes.length} AX nodes`);
  const c = await evaluate(CONTRAST);
  check(`${page}: text contrast meets WCAG AA (computed)`, c.failures.length === 0, `${c.checked} text elements${c.failures.length ? `; ${JSON.stringify(c.failures)}` : ''}`);
  const lang = await evaluate(`document.documentElement.lang`);
  if (lang !== 'en') issue(page, 'lang', String(lang));
}

// ---- A: live import through the form, keyboard only ------------------------------------------------------------
let collectionPath = null;
let recordPath = null;
try {
  await go('/');
  const h1Focused = await evaluate(`document.activeElement === document.querySelector('main h1')`);
  check('home: after navigation, focus is on the page heading', h1Focused);
  // Start sequential navigation from the top of the document, as on a fresh page load.
  await evaluate(`document.activeElement.blur(); const d = document.documentElement; d.setAttribute('tabindex', '-1'); d.focus(); d.removeAttribute('tabindex'); true`);
  await press('Tab');
  const skip = await evaluate(ACTIVE);
  check('home: from the top, the first Tab stop is the skip link, visible when focused', skip?.name === 'Skip to content' && skip.onScreen && skip.outline !== 'none', describe(skip));
  await press('Enter');
  await sleep(200);
  await press('Tab');
  const afterSkip = await evaluate(ACTIVE);
  check('home: after the skip link, the next Tab stop is inside main (header links skipped)', afterSkip !== null && (await evaluate(`document.querySelector('main').contains(document.activeElement)`)), describe(afterSkip));
  await audit('home');
  const cyc = await tabCycle('home');
  check('home: Tab cycle returns to the start (no keyboard trap)', cyc.returned, `${cyc.stops.length} stops`);

  if (!SKIP_IMPORT) {
    await go('/');
    const input = await tabTo('home', (a) => a.id === 'repo-url');
    check('import: URL field reachable by Tab', input !== null, describe(input));
    await send('Input.insertText', { text: REPO });
    const button = await tabTo('home', (a) => a.tag === 'button', 3);
    check('import: next Tab stop is the enabled Import button', button?.name === 'Import repository', describe(button));
    const t0 = Date.now();
    await press('Enter');
    const outcome = await waitFor(
      `location.pathname.startsWith('/collections/') ? 'ok ' + location.pathname : (/failed|not accepted|still running/.test(document.querySelector('form [role=status]')?.textContent || '') ? 'msg ' + document.querySelector('form [role=status]').textContent : '')`,
      180_000, 'import to finish',
    );
    check('import: Enter submits and the browser lands on the collection page', outcome.startsWith('ok '), `${outcome} after ${Math.round((Date.now() - t0) / 1000)} s`);
    if (outcome.startsWith('ok ')) {
      collectionPath = outcome.slice(3);
      const id = collectionPath.split('/').pop();
      await settle(30_000);
      const view = await evaluate(`fetch('/api/collections/${id}').then((r) => r.json())`);
      const f = await evaluate(`fetch('/api/collections/${id}/findings').then((r) => r.json())`);
      results.facts.import = { collectionId: id, repository: view.repository, status: view.status, dataOrigin: view.dataOrigin, pinnedSha: view.pinnedSha, findings: (f.findings ?? []).map((x) => `${x.status}:${x.kind}`) };
      check('import: collection completed from live GitHub', view.status === 'completed' && view.dataOrigin === 'live_github', `${view.repository} ${view.status} ${view.dataOrigin} ${view.pinnedSha}`);
      const shownNone = await evaluate(`/The gate published no findings for this collection/.test(document.querySelector('main').innerText)`);
      if (results.facts.import.findings.length === 0) check('import: a collection without findings says so instead of showing none silently', shownNone);
      await shot('collection.png');
      await audit('collection');
    }
  }

  // Citation flow: on the live collection if it has findings, otherwise on a stored recorded capture (labelled).
  const all = await evaluate(`fetch('/api/collections').then((r) => r.json()).then((j) => j.collections)`);
  let live = (results.facts.import?.findings.length ?? 0) > 0 ? results.facts.import.collectionId : null;
  for (const c of all) {
    if (live !== null) break;
    if (c.dataOrigin !== 'live_github' || c.status !== 'completed') continue;
    const n = await evaluate(`fetch('/api/collections/${c.id}/findings').then((r) => r.json()).then((f) => f.findings.length)`);
    if (n > 0) live = c.id;
  }
  const citeId = live ?? all.find((c) => c.dataOrigin === 'recorded_github' && c.status === 'completed')?.id ?? null;
  results.facts.citationCollection = citeId === null ? null : { id: citeId, origin: live !== null ? 'live_github' : 'recorded_github' };
  if (citeId === null) {
    check('findings: a collection with findings is available for the citation flow', false, 'none stored');
  } else {
    await go(`/collections/${citeId}`);
    await settle(30_000);
    const FINDING_SECTIONS = ['findings-title', 'last-known-good', 'drift-title', 'other-findings-title'];
    const link = await tabTo('collection', (a) => a.tag === 'a' && (a.href ?? '').includes('/records/') && FINDING_SECTIONS.includes(a.section), 600);
    check(`findings (${results.facts.citationCollection.origin}): a citation is reachable by Tab`, link !== null, describe(link));
    if (link !== null) {
      await press('Enter');
      await waitFor(`location.pathname.startsWith('/records/') && document.querySelector('tr.selected') !== null`, 20_000, 'source view with selected lines');
      recordPath = await evaluate(`location.pathname + location.search + location.hash`);
      const src = await evaluate(`({ selected: [...document.querySelectorAll('tr.selected .ln')].map((t) => t.textContent.trim()), verified: /Verified/.test(document.querySelector('main').innerText), h1: document.querySelector('main h1').textContent })`);
      check('source: Enter on the citation opens the cited lines with integrity verified', src.verified && src.selected.length > 0, `${src.h1} lines ${src.selected.join(',')}`);
      await shot('source.png');
      await audit('source');
      const c2 = await tabCycle('source');
      check('source: Tab cycle returns to the start', c2.returned, `${c2.stops.length} stops`);
    }
    if (collectionPath === null) collectionPath = `/collections/${citeId}`;
  }

  // ---- A2: milestone 2 lead sections and project history, keyboard only ------------------------------------------
  let historyId = null;
  for (const c of all) {
    if (c.status !== 'completed') continue;
    const h = await evaluate(`fetch('/api/collections/${c.id}/history').then((r) => r.ok ? r.json() : null)`);
    if (h !== null && h.chain.length > 1) { historyId = c.id; results.facts.history = { id: c.id, origin: c.dataOrigin, chain: h.chain.length, other: h.otherCommits.length, stop: h.stop, mergedLinks: h.counts.mergedPullRequestsInWindow }; break; }
  }
  if (historyId === null) {
    check('history: a completed collection with a first-parent chain is available', false, 'none stored');
  } else {
    await go(`/collections/${historyId}`);
    await waitFor(`document.querySelector('ol.timeline') !== null && !/Checking stored records/.test(document.querySelector('main').innerText)`, 30_000, 'timeline rendered');
    const order = await evaluate(`[...document.querySelectorAll('main h2, main h3')].map((h) => h.textContent.trim()).filter((t) => ['Last known good', 'Drift', 'Other findings', 'Project history'].includes(t))`);
    check('collection: Last known good, Drift, Other findings, then Project history', JSON.stringify(order) === JSON.stringify(['Last known good', 'Drift', 'Other findings', 'Project history']), order.join(' > '));
    const statuses = await evaluate(`[...document.querySelectorAll('.run-status, .status-badge, .state')].filter((e) => e.textContent.trim() === '').length`);
    check('collection: every status is shown as text, not colour alone', statuses === 0, `${statuses} empty status element(s)`);
    await audit('collection (history)');
    await evaluate(`document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); true`);
    const skip = await tabTo('collection (history)', (a) => a.tag === 'a' && a.name === 'Skip project history', 600);
    check('history: the Skip project history link is reachable by Tab', skip !== null, describe(skip));
    if (skip !== null) {
      await press('Enter');
      await sleep(300);
      const at = await evaluate(`document.activeElement ? document.activeElement.id : null`);
      check('history: Enter on the skip link moves focus past the timeline', at === 'after-history', String(at));
      await press('Tab');
      const next = await evaluate(`(() => { const e = document.activeElement; const list = document.querySelector('ol.timeline'); return e && list ? !list.contains(e) && !!(list.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) : false; })()`);
      check('history: the next Tab stop after skipping is after the timeline', next);
    }
    await evaluate(`document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); true`);
    const parent = await tabTo('collection (history)', (a) => a.tag === 'a' && /^parent 1, /.test(a.name), 600);
    check('history: a parent link (descriptive name) is reachable by Tab', parent !== null, describe(parent));
    if (parent !== null) {
      await press('Enter');
      await sleep(300);
      const landed = await evaluate(`({ id: document.activeElement ? document.activeElement.id : null, hash: location.hash })`);
      check('history: Enter on a parent link focuses that commit in the timeline', landed.id !== null && `#${landed.id}` === parent.href && landed.hash === parent.href, `${parent.href} -> ${landed.id}`);
    }
    const cyc = await tabCycle('collection (history)');
    results.facts.historyTabStops = cyc.stops.length;
    check('collection (history): Tab cycle returns to the start (no keyboard trap)', cyc.returned, `${cyc.stops.length} stops`);
    await shot('collection-history.png');
    if (collectionPath === null) collectionPath = `/collections/${historyId}`;
    results.facts.narrowHistoryPath = `/collections/${historyId}`;
  }

  // ---- B: controlled repair demo, keyboard only ----------------------------------------------------------------
  await go('/demo');
  await settle();
  if (!SKIP_DEMO) {
    const previous = await evaluate(`fetch('/api/demo').then((r) => r.json()).then((i) => (i.current ?? i.latest)?.id ?? null)`);
    const run = await tabTo('demo', (a) => a.tag === 'button' && a.name === 'Run sample repair', 600);
    check('demo: Run sample repair reachable by Tab', run !== null, describe(run));
    const t0 = Date.now();
    await press('Enter');
    // Wait for THIS verification: its ID must differ from the one shown before the click, and it must be done.
    const newId = await waitFor(`fetch('/api/demo').then((r) => r.json()).then((i) => { const v = i.current ?? i.latest; return v && v.id !== ${JSON.stringify(previous)} ? v.id : null; })`, 30_000, 'new verification started');
    const phases = new Set();
    let verdict = null;
    while (Date.now() - t0 < 20 * 60_000) {
      const s = await evaluate(`({ status: document.querySelector('#run-title')?.parentElement.querySelector('[role=status]')?.textContent ?? '', verdict: document.querySelector('#verdict-title')?.textContent ?? null })`).catch(() => ({ status: '', verdict: null }));
      if (s.status) phases.add(s.status.replace(/ver_[0-9a-f]+.*/, 'ver_…'));
      if (s.verdict !== null && s.status.includes(newId)) { verdict = s.verdict; break; }
      await sleep(1000);
    }
    results.facts.demoPhases = [...phases];
    check('demo: the new verification finishes with RESTORED', verdict === 'Verdict: RESTORED', `${newId}: ${verdict} after ${Math.round((Date.now() - t0) / 1000)} s; phases seen: ${[...phases].join(' | ')}`);
    await sleep(500);
    const v = await evaluate(`fetch('/api/demo/verifications/${newId}').then((r) => r.json())`);
    results.facts.demo = { id: v.id, verdict: v.verdict, cache: v.cache, before: v.before?.runId, after: v.after?.runId, observedFailure: v.observedFailure?.status };
    if (process.argv.includes('--expect-fresh-cache')) check('demo: npm cache was acquired fresh (empty data directory)', v.cache?.reused === false && v.cache?.runId !== null, JSON.stringify(v.cache));
    else console.log(`INFO  demo cache: ${JSON.stringify(v.cache)}`);
    const logs = await evaluate(`(async () => {
      const out = [];
      for (const a of document.querySelectorAll('a[href*="/logs/"]')) {
        const bytes = new Uint8Array(await (await fetch(a.getAttribute('href'))).arrayBuffer());
        const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
        out.push({ href: a.getAttribute('href'), ok: hex === a.getAttribute('title'), bytes: bytes.length });
      }
      return out;
    })()`);
    check('demo: every retained log link serves bytes matching its advertised SHA-256', logs.length > 0 && logs.every((l) => l.ok), `${logs.filter((l) => l.ok).length}/${logs.length}`);
    const receipt = await evaluate(`(async () => {
      const b = await (await fetch('/api/demo/verifications/${v.id}/receipt')).json();
      const hex = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(b.receipt))))].map((x) => x.toString(16).padStart(2, '0')).join('');
      return { version: b.receipt.version, ok: hex === b.receiptSha256, synthetic: b.receipt.synthetic };
    })()`);
    check('demo: receipt is version 3, synthetic, and its SHA-256 recomputes in the browser', receipt.version === 3 && receipt.ok && receipt.synthetic === true, JSON.stringify(receipt));
    await shot('demo.png');
  }
  await audit('demo');
  // The theme selector and the receipt link exist only once a verification exists. With --skip-demo on a server that
  // has none, these two checks are reported as skipped (not passed).
  const hasVerification = await evaluate(`fetch('/api/demo').then((r) => r.json()).then((i) => (i.current ?? i.latest) != null)`);
  if (!hasVerification) {
    for (const name of ['demo: theme selector reachable by Tab', 'demo: receipt link reachable by Tab']) {
      (results.skipped ??= []).push({ name, reason: 'no verification exists on this server' });
      console.log(`SKIP  ${name} (no verification exists on this server)`);
    }
  }
  const radio = hasVerification ? await tabTo('demo', (a) => a.inputName === 'theme', 600) : null;
  if (hasVerification) check('demo: theme selector reachable by Tab', radio !== null, describe(radio));
  if (radio !== null) {
    const before = await evaluate(`document.querySelector('.swatch-preview')?.getAttribute('aria-label') ?? null`);
    await press('ArrowDown');
    await sleep(200);
    const after = await evaluate(`document.querySelector('.swatch-preview')?.getAttribute('aria-label') ?? null`);
    check('demo: arrow key changes the theme and its swatch', before !== null && after !== null && before !== after, `${before} -> ${after}`);
  }
  if (hasVerification) {
    const rec = await tabTo('demo', (a) => a.tag === 'a' && a.name === 'Download the verification receipt', 600);
    check('demo: receipt link reachable by Tab', rec !== null);
  }
  const c3 = await tabCycle('demo');
  check('demo: Tab cycle returns to the start', c3.returned, `${c3.stops.length} stops`);

  // ---- C: 360 px viewport --------------------------------------------------------------------------------------
  await narrow();
  for (const [page, path] of [['home', '/'], ['collection', collectionPath], ['collection (history)', results.facts.narrowHistoryPath ?? null], ['source', recordPath], ['demo', '/demo']]) {
    if (path === null) continue;
    await go(path);
    await settle();
    const o = await evaluate(OVERFLOW);
    check(`360px ${page}: no horizontal page scroll`, o.scrollWidth <= o.viewport && o.offenders.length === 0, `viewport ${o.viewport}, scrollWidth ${o.scrollWidth}${o.offenders.length ? `, offenders: ${o.offenders.join('; ')}` : ''}`);
    await shot(`narrow-${page}.png`);
    const c4 = await tabCycle(`360px ${page}`);
    check(`360px ${page}: Tab cycle returns to the start`, c4.returned, `${c4.stops.length} stops`);
  }
  await desktop();
} catch (e) {
  check('acceptance run completed without an exception', false, String(e?.message ?? e).slice(0, 300));
} finally {
  ws.close();
  proc.kill();
}

const byKind = {};
for (const i of results.issues) (byKind[`${i.page}: ${i.kind}`] ??= new Set()).add(i.detail);
for (const [k, s] of Object.entries(byKind)) console.log(`ISSUE ${k}: ${[...s].slice(0, 8).join(' | ')}`);
const notesByKind = {};
for (const i of results.notes ?? []) (notesByKind[`${i.page}: ${i.kind}`] ??= new Set()).add(i.detail);
for (const [k, s] of Object.entries(notesByKind)) console.log(`NOTE  ${k}: ${s.size} element(s), e.g. ${[...s].slice(0, 3).join(' | ')}`);
results.finishedAt = new Date().toISOString();
const failed = results.checks.filter((c) => !c.ok).length;
console.log(`\n${results.checks.length - failed}/${results.checks.length} acceptance checks passed, ${(results.skipped ?? []).length} skipped, ${results.issues.length} focus issues, using ${results.browser}`);
if (OUT !== null) writeFileSync(resolve(OUT), JSON.stringify(results, null, 2) + '\n');
process.exit(failed === 0 && results.issues.length === 0 ? 0 : 1);
