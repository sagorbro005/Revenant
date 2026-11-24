// A second controller PROCESS for the ownership tests (test-only; SCRIPTED FAKE runner, no containers).
// Usage: node controller-child.ts <dataDir>
// It claims the data directory, starts a verification whose runner blocks until "go" arrives on stdin, and prints
// JSON lines: {"event":"running",...} once its work directory exists, then {"event":"done",...} after it finishes.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DemoService } from '../../src/runner/demo.ts';
import { IMAGE, fakeRunner } from './fake-runner.ts';

const dataDir = process.argv[2]!;
let release!: () => void;
const hold: { promise: Promise<void> | null } = { promise: new Promise<void>((r) => { release = r; }) };
process.stdin.on('data', (d) => {
  if (String(d).includes('go')) {
    hold.promise = null;
    release();
  }
});
const demo = new DemoService({ dataDir, runner: fakeRunner({ before: 'fail_build', after: 'pass' }, [], hold), docker: () => ({ available: true, detail: 'fake' }), imageId: () => IMAGE });
const claimed = demo.claim();
if (!claimed.ok) {
  console.log(JSON.stringify({ event: 'refused', reason: claimed.reason }));
  process.exit(3);
}
const { id } = demo.start();
const work = join(dataDir, 'work', id);
while (!existsSync(work)) await new Promise((r) => setTimeout(r, 20));
console.log(JSON.stringify({ event: 'running', id, work, pid: process.pid }));
await demo.idle();
console.log(JSON.stringify({ event: 'done', id, verdict: demo.get(id)?.verdict?.verdict ?? null, workLeft: existsSync(work) }));
demo.close();
process.exit(0);
