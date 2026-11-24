// Manual reproducibility check for the controlled repair demo (SYNTHETIC fixture). Runs real containers.
// Usage: node scripts/verify-demo.ts [count] [--data-dir <dir>]
//   count      1 to 5 (default 1); each verification = one fresh before-run + one fresh after-run
//   --data-dir runner data directory (default data/verify-demo). It is locked for the run: if another controller,
//              such as the server on data/runner, owns it, the script refuses and changes nothing.
import { join, resolve } from 'node:path';
import { DemoService } from '../apps/api/src/runner/demo.ts';

const argv = process.argv.slice(2);
const dirAt = argv.indexOf('--data-dir');
if (dirAt !== -1 && (argv[dirAt + 1] === undefined || argv[dirAt + 1]!.startsWith('--'))) {
  console.error('--data-dir needs a directory');
  process.exit(2);
}
const dataDir = dirAt === -1 ? resolve(import.meta.dirname, '..', 'data', 'verify-demo') : resolve(argv[dirAt + 1]!);
const positional = argv.filter((a, i) => !a.startsWith('--') && i !== dirAt + 1);
const count = Math.max(1, Math.min(5, Number(positional[0] ?? '1')));
const demo = new DemoService({ dataDir });
const claimed = demo.claim();
if (!claimed.ok) {
  console.error(`Refused: ${claimed.reason} (data directory ${dataDir})`);
  process.exit(3);
}
console.log(`data directory ${dataDir}${demo.recoveredFrom ? ` (recovered from an abandoned owner: ${demo.recoveredFrom.why}; removed ${demo.sweptWorkDirs} work dir(s))` : ''}`);
const rows: string[] = [];
try {
  for (let i = 0; i < count; i += 1) {
    const started = demo.start();
    if (started.unavailable !== undefined) {
      console.error(`Runner unavailable: ${started.unavailable}`);
      process.exitCode = 2;
      break;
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
} finally {
  demo.close();
}
console.log(`\n${rows.filter((r) => r.includes('verdict=restored')).length}/${rows.length} restored. Records in ${join(dataDir, 'verifications')}`);
