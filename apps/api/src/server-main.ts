// Starts the local API on 127.0.0.1. Live GitHub reads only. Replay of recorded data is CLI-only.

import { loadEnv } from './config.ts';
import { openDatabase } from './db/open.ts';
import { FetchTransport } from './github/transport.ts';
import { createApp } from './http/server.ts';
import { ImportService } from './ingest/service.ts';
import { DemoService } from './runner/demo.ts';
import { RATE_RULES, RateLimiter, admitImport, admitVerification, freeBytes } from './safeguards.ts';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const env = loadEnv();
const db = openDatabase(env.dbPath);
const service = new ImportService({
  db,
  transportSource: () => ({ transport: new FetchTransport({ token: env.githubToken }), replaySource: null }),
  log: (event) => process.stderr.write(`${JSON.stringify(event)}\n`),
});
// Only abandoned imports (owner process gone, or no heartbeat) are interrupted. Imports owned by a live CLI or server are left alone.
const recovery = service.recoverInterrupted();
if (recovery.interrupted.length > 0 || recovery.active.length > 0) {
  process.stderr.write(`${JSON.stringify({ event: 'recovery', interrupted: recovery.interrupted.length, leftRunning: recovery.active.length })}\n`);
}

// Runner state lives next to the database (git-ignored). Verifications run real containers only when requested.
const dataDir = dirname(resolve(env.dbPath));
const demo = new DemoService({ dataDir: join(dataDir, 'runner') });
// Claim the runner data directory. Only with its lock held are an abandoned earlier owner's leftovers removed
// (work directories, and containers and volumes labelled for this directory). If another live controller owns it,
// nothing is removed and this server serves the demo read-only.
const claimed = demo.claim();
process.stderr.write(`${JSON.stringify(claimed.ok
  ? { event: 'runner_claim', ok: true, recoveredFrom: demo.recoveredFrom, workDirs: demo.sweptWorkDirs, docker: demo.sweptDocker }
  : { event: 'runner_claim', ok: false, reason: claimed.reason })}\n`);

const dbBytes = (): number => [env.dbPath, `${env.dbPath}-wal`].reduce((n, p) => n + (existsSync(p) ? statSync(p).size : 0), 0);
const app = createApp({
  db, service, demo,
  publicHost: env.publicHost,
  trustLoopbackProxy: env.trustLoopbackProxy,
  rateLimits: {
    imports: new RateLimiter(RATE_RULES.imports.client, RATE_RULES.imports.global),
    verifications: new RateLimiter(RATE_RULES.verifications.client, RATE_RULES.verifications.global),
  },
  storage: {
    import: () => admitImport({ collections: (db.prepare('SELECT COUNT(*) AS n FROM collections').get() as { n: number }).n, databaseBytes: dbBytes(), freeBytes: freeBytes(dataDir) }),
    verification: () => admitVerification({ freeBytes: freeBytes(dataDir) }),
  },
  logStream: { write: (line) => process.stderr.write(line) },
});
await app.listen({ host: '127.0.0.1', port: env.port });
process.stderr.write(`REVENANT API listening on http://127.0.0.1:${env.port}${env.publicHost === null ? '' : ` (also answers host ${env.publicHost}${env.trustLoopbackProxy ? ', behind a loopback proxy' : ''})`} (token ${env.githubToken === undefined ? 'not set: 60 requests per hour' : 'set'})\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => {
      demo.close();
      db.close();
      process.exit(0);
    });
  });
}
