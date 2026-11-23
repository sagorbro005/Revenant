// Negative control for the controlled repair demo (SYNTHETIC fixture). Runs real containers.
// Uses a deliberately insufficient patch (only the README hunk of the reviewed patch) and expects "still_failing".
// Usage: node scripts/verify-demo-negative.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DemoService } from '../apps/api/src/runner/demo.ts';
import { PATCH_FILE } from '../apps/api/src/runner/runner.ts';

const dataDir = resolve(import.meta.dirname, '..', 'data', 'runner-negative');
mkdirSync(dataDir, { recursive: true });
const full = readFileSync(PATCH_FILE, 'utf8');
const cut = full.indexOf('diff --git a/scripts/build-theme.js');
if (cut <= 0) throw new Error('unexpected patch layout');
const readmeOnly = join(dataDir, 'readme-only.patch');
writeFileSync(readmeOnly, full.slice(0, cut));

const demo = new DemoService({ dataDir, patchFile: readmeOnly });
const started = demo.start();
if (started.unavailable !== undefined) {
  console.error(`Runner unavailable: ${started.unavailable}`);
  process.exit(2);
}
await demo.idle();
const v = demo.get(started.id)!;
const steps = (r: typeof v.after) => r?.steps.map((s) => `${s.name}:${s.exitCode}`).join(' ') ?? 'none';
console.log(`${v.id} verdict=${v.verdict?.verdict}: ${v.verdict?.explanation}`);
console.log(`before ${v.before?.runId} ${v.before?.status}(${v.before?.failedCheck}) [${steps(v.before)}]`);
console.log(`after  ${v.after?.runId} ${v.after?.status}(${v.after?.failedCheck}) [${steps(v.after)}]`);
process.exit(v.verdict?.verdict === 'still_failing' ? 0 : 1);
