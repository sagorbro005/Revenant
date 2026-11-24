// Negative control for the controlled repair demo (SYNTHETIC fixture). Runs real containers.
// Uses a deliberately insufficient patch (only the README hunk of the reviewed patch) and expects "still_failing".
// Usage: node scripts/verify-demo-negative.ts [--data-dir <dir>]   (default data/runner-negative; locked for the run)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DemoService } from '../apps/api/src/runner/demo.ts';
import { PATCH_FILE } from '../apps/api/src/runner/runner.ts';

const argv = process.argv.slice(2);
const dirAt = argv.indexOf('--data-dir');
if (dirAt !== -1 && (argv[dirAt + 1] === undefined || argv[dirAt + 1]!.startsWith('--'))) {
  console.error('--data-dir needs a directory');
  process.exit(2);
}
const dataDir = dirAt === -1 ? resolve(import.meta.dirname, '..', 'data', 'runner-negative') : resolve(argv[dirAt + 1]!);
mkdirSync(dataDir, { recursive: true });
const full = readFileSync(PATCH_FILE, 'utf8');
const cut = full.indexOf('diff --git a/scripts/build-theme.js');
if (cut <= 0) throw new Error('unexpected patch layout');

const demo = new DemoService({ dataDir, patchFile: join(dataDir, 'readme-only.patch') });
const claimed = demo.claim();
if (!claimed.ok) {
  console.error(`Refused: ${claimed.reason} (data directory ${dataDir})`);
  process.exit(3);
}
// Written only after the lock is held, so a concurrent controller's copy is never overwritten.
writeFileSync(join(dataDir, 'readme-only.patch'), full.slice(0, cut));
let ok = false;
try {
  const started = demo.start();
  if (started.unavailable !== undefined) {
    console.error(`Runner unavailable: ${started.unavailable}`);
    process.exitCode = 2;
  } else {
    await demo.idle();
    const v = demo.get(started.id)!;
    const steps = (r: typeof v.after) => r?.steps.map((s) => `${s.name}:${s.exitCode}`).join(' ') ?? 'none';
    console.log(`${v.id} verdict=${v.verdict?.verdict}: ${v.verdict?.explanation}`);
    console.log(`before ${v.before?.runId} ${v.before?.status}(${v.before?.failedCheck}) [${steps(v.before)}]`);
    console.log(`after  ${v.after?.runId} ${v.after?.status}(${v.after?.failedCheck}) [${steps(v.after)}]`);
    ok = v.verdict?.verdict === 'still_failing';
    process.exitCode = ok ? 0 : 1;
  }
} finally {
  demo.close();
}
