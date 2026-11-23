// Manual reproducibility check for the controlled repair demo (SYNTHETIC fixture). Runs real containers.
// Usage: node scripts/verify-demo.ts [count]   (default 1; each verification = one fresh before-run + one fresh after-run)
import { join, resolve } from 'node:path';
import { DemoService } from '../apps/api/src/runner/demo.ts';

const count = Math.max(1, Math.min(5, Number(process.argv[2] ?? '1')));
const dataDir = resolve(import.meta.dirname, '..', 'data', 'runner');
const demo = new DemoService({ dataDir });
const rows: string[] = [];
for (let i = 0; i < count; i += 1) {
  const started = demo.start();
  if (started.unavailable !== undefined) {
    console.error(`Runner unavailable: ${started.unavailable}`);
    process.exit(2);
  }
  await demo.idle();
  const v = demo.get(started.id)!;
  const step = (r: typeof v.before) => (r === null ? 'none' : `${r.status}${r.failedCheck === null ? '' : `(${r.failedCheck})`} [${r.steps.map((s) => `${s.name}:${s.exitCode}`).join(' ')}]`);
  const line = `${v.id}  verdict=${v.verdict?.verdict}  before=${step(v.before)} ${v.before?.runId ?? ''}  after=${step(v.after)} ${v.after?.runId ?? ''}  cache=${v.cache?.reused ? 'reused' : 'acquired'}  receipt=${v.receiptSha256?.slice(0, 16)}`;
  rows.push(line);
  console.log(line);
  if (v.error !== null) console.log('  error:', v.error);
  if (v.observedFailure !== null) console.log('  observed_failure:', v.observedFailure.status, 'text' in v.observedFailure ? v.observedFailure.text : JSON.stringify(v.observedFailure));
}
console.log(`\n${rows.filter((r) => r.includes('verdict=restored')).length}/${rows.length} restored. Records in ${join(dataDir, 'verifications')}`);
