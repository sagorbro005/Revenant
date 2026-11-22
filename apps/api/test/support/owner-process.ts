// Test helper run as a SEPARATE OS PROCESS. It owns one running import in a shared database file.
// The import uses the SYNTHETIC GitHub stand-in and is held open until the parent writes "go" to stdin.
// Usage: node owner-process.ts <dbPath>
// Prints one JSON line {"collectionId","pid","ownerId"} once the import has started, and "done" when it finishes.
import { openDatabase } from '../../src/db/open.ts';
import { ImportService } from '../../src/ingest/service.ts';
import { SyntheticGitHub } from './synthetic-github.ts';

const dbPath = process.argv[2];
if (dbPath === undefined) throw new Error('db path required');
const db = openDatabase(dbPath);
const github = new SyntheticGitHub();
let release!: () => void;
github.hold = new Promise<void>((resolve) => {
  release = resolve;
});
const service = new ImportService({ db, transportSource: () => ({ transport: github, replaySource: null }), heartbeatMs: 100 });
const started = service.start(github.repo.owner, github.repo.name);
process.stdout.write(`${JSON.stringify({ collectionId: started.collectionId, pid: process.pid, ownerId: service.owner.id })}\n`);

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  if (chunk.includes('go')) release();
});
await service.idle();
process.stdout.write('done\n');
db.close();
process.exit(0);
