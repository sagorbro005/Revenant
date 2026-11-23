// Starts the local API on 127.0.0.1. Live GitHub reads only. Replay of recorded data is CLI-only.

import { loadEnv } from './config.ts';
import { openDatabase } from './db/open.ts';
import { FetchTransport } from './github/transport.ts';
import { createApp } from './http/server.ts';
import { ImportService } from './ingest/service.ts';
import { DemoService } from './runner/demo.ts';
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
const demo = new DemoService({ dataDir: join(dirname(resolve(env.dbPath)), 'runner') });
const app = createApp({ db, service, demo, logStream: { write: (line) => process.stderr.write(line) } });
await app.listen({ host: '127.0.0.1', port: env.port });
process.stderr.write(`REVENANT API listening on http://127.0.0.1:${env.port} (token ${env.githubToken === undefined ? 'not set: 60 requests per hour' : 'set'})\n`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => {
      db.close();
      process.exit(0);
    });
  });
}
