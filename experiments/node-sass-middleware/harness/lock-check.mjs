// REVENANT-owned lockfile checks. Standard library only.
//   single <lock> <report>          every resolved URL is on registry.npmjs.org; list install-script packages
//   derive <before> <after> <report> as single, plus: no package present in both changed version, resolved or integrity
import { readFileSync, writeFileSync } from 'node:fs';

const REGISTRY = 'https://registry.npmjs.org/';
const [mode, ...files] = process.argv.slice(2);

function load(path) {
  const lock = JSON.parse(readFileSync(path, 'utf8'));
  if (lock.lockfileVersion !== 3 && lock.lockfileVersion !== 2) throw new Error(`unexpected lockfileVersion ${lock.lockfileVersion}`);
  return lock.packages;
}

function inspect(pkgs) {
  const offRegistry = [];
  const installScripts = [];
  let count = 0;
  for (const [key, p] of Object.entries(pkgs)) {
    if (key === '') continue;
    count += 1;
    if (p.link) continue;
    if (typeof p.resolved !== 'string' || !p.resolved.startsWith(REGISTRY)) offRegistry.push({ key, resolved: p.resolved ?? null });
    if (typeof p.integrity !== 'string' || !p.integrity.startsWith('sha512-')) offRegistry.push({ key, integrity: p.integrity ?? null });
    if (p.hasInstallScript) installScripts.push(`${key.replace(/^node_modules\//, '')}@${p.version}`);
  }
  return { count, offRegistry, installScripts: installScripts.sort() };
}

const report = {};
let ok = true;
if (mode === 'single') {
  const [lockPath, out] = files;
  const r = inspect(load(lockPath));
  Object.assign(report, { mode, packages: r.count, offRegistry: r.offRegistry, installScripts: r.installScripts });
  ok = r.offRegistry.length === 0;
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
} else if (mode === 'derive') {
  const [beforePath, afterPath, out] = files;
  const before = load(beforePath);
  const after = load(afterPath);
  const r = inspect(after);
  const changed = [];
  const removed = [];
  const added = [];
  for (const [key, p] of Object.entries(before)) {
    if (key === '') continue;
    const q = after[key];
    if (q === undefined) removed.push(`${key.replace(/^node_modules\//, '')}@${p.version}`);
    else if (q.version !== p.version || q.resolved !== p.resolved || q.integrity !== p.integrity) {
      changed.push({ key, before: p.version, after: q.version });
    }
  }
  for (const [key, q] of Object.entries(after)) if (key !== '' && before[key] === undefined) added.push(`${key.replace(/^node_modules\//, '')}@${q.version}`);
  Object.assign(report, {
    mode,
    packagesBefore: Object.keys(before).length - 1,
    packagesAfter: r.count,
    changed,
    removed: removed.sort(),
    added: added.sort(),
    offRegistry: r.offRegistry,
    installScriptsAfter: r.installScripts,
    rootDependenciesBefore: before[''].dependencies ?? {},
    rootDependenciesAfter: after[''].dependencies ?? {},
  });
  ok = changed.length === 0 && r.offRegistry.length === 0;
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
} else {
  console.error('usage: lock-check.mjs single|derive ...');
  process.exit(2);
}
console.log(JSON.stringify({ ok, ...report }, null, 2).slice(0, 4000));
process.exit(ok ? 0 : 1);
