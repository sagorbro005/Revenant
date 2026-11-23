import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { FindingsResponseSchema } from '@revenant/contracts';
import { DEFAULT_FIXTURES_DIR } from '../src/cli.ts';
import { RecordedTransport } from '../src/github/recorded.ts';
import { createApp } from '../src/http/server.ts';
import { fixedSource, makeService, memoryDb } from './support/helpers.ts';
import { SyntheticGitHub, defaultFiles, defaultRepo } from './support/synthetic-github.ts';

async function appWith(transport: RecordedTransport | SyntheticGitHub, owner: string, name: string) {
  const db = memoryDb();
  const service = makeService(db, fixedSource(transport, transport instanceof RecordedTransport ? transport.replaySource : null));
  const app = createApp({ db, service, webDist: null });
  const started = service.start(owner, name);
  await service.idle();
  return { app, db, id: started.collectionId };
}

describe('GET /api/collections/:id/findings on the REAL recorded capture of sass/node-sass-middleware', () => {
  it('publishes exactly what the gate supports: one STATED import, one NO EVIDENCE rationale, no runtime inference', async () => {
    const { app, id } = await appWith(RecordedTransport.fromDirectory(join(DEFAULT_FIXTURES_DIR, 'node-sass-middleware')), 'sass', 'node-sass-middleware');
    const res = await app.inject({ method: 'GET', url: `/api/collections/${id}/findings` });
    assert.equal(res.statusCode, 200);
    const body = FindingsResponseSchema.parse(res.json());
    assert.equal(body.snapshotSha, 'f6c19edc966b73805c16755aabd201eef4fcc377');
    assert.deepEqual(body.subjects, ['node-sass']);
    assert.deepEqual(body.findings.map((f) => [f.status, f.kind]), [['STATED', 'module_import'], ['NO EVIDENCE', 'selection_rationale']]);

    const imp = body.findings[0]!;
    assert.ok(imp.status === 'STATED');
    if (imp.status === 'STATED') {
      assert.equal(imp.origin, 'repository_record');
      assert.deepEqual(imp.citations.map((c) => [c.path, c.startLine, c.endLine, c.excerpt]), [['middleware.js', 3, 3, "var sass = require('node-sass'),"]]);
      assert.equal(imp.citations[0]!.url, 'https://github.com/sass/node-sass-middleware/blob/f6c19edc966b73805c16755aabd201eef4fcc377/middleware.js#L3');
    }
    const why = body.findings[1]!;
    assert.ok(why.status === 'NO EVIDENCE');
    if (why.status === 'NO EVIDENCE') {
      assert.equal(why.searched.coverage.partial, true);
      assert.match(why.searched.coverage.description, /issues not collected/);
      assert.deepEqual(why.searched.eligibleSourceKinds, ['decision_record']);
    }
    assert.equal(body.findings.some((f) => f.kind === 'runtime_mismatch'), false, 'the CI matrix expression produced no runtime claim');
    assert.ok(body.skippedCandidateCount + body.unlistedRejectionCount > 0);
    assert.deepEqual(body.steps.map((s) => s.id.replace(/-\d+$/, '')), ['reproduce', 'rationale', 'history']);
    assert.equal(body.steps[0]!.availability, 'not_available');
  });
});

describe('GET /api/collections/:id/findings on a SYNTHETIC repository', () => {
  it('derives the runtime INFERRED finding from a docs line and a CI line', async () => {
    const files = defaultFiles().map((f) =>
      f.path === '.github/workflows/ci.yml'
        ? { ...f, content: String(f.content).replace('node-version: 20', 'node-version: 24') }
        : f.path === 'package.json'
          ? { ...f, content: JSON.stringify({ name: 'synthetic-app', main: './lib/main.js', dependencies: { 'node-sass': '^9.0.0' } }) + '\n' }
          : f,
    );
    const github = new SyntheticGitHub(defaultRepo({ files }));
    const { app, id } = await appWith(github, github.repo.owner, github.repo.name);
    const body = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${id}/findings` })).json());
    const inferred = body.findings.find((f) => f.status === 'INFERRED');
    assert.ok(inferred !== undefined);
    if (inferred?.status === 'INFERRED') assert.deepEqual(inferred.citations.map((c) => c.path), ['README.md', '.github/workflows/ci.yml']);
    // The synthetic ADR has the right subject but no author, so it is suppressed and not published.
    assert.ok(body.suppressed.some((s) => s.kind === 'selection_rationale' && s.subject === 'node-sass'));
    assert.equal(body.findings.some((f) => f.kind === 'selection_rationale' && f.status === 'STATED'), false);
  });

  it('does not use a manifest that fails its integrity check', async () => {
    const github = new SyntheticGitHub();
    const { app, db, id } = await appWith(github, github.repo.owner, github.repo.name);
    db.exec('DROP TRIGGER source_records_no_update'); // test-only tamper
    db.prepare("UPDATE source_records SET content = '{\"dependencies\":{\"evil\":\"1\"}}' WHERE path = 'package.json'").run();
    const body = FindingsResponseSchema.parse((await app.inject({ method: 'GET', url: `/api/collections/${id}/findings` })).json());
    assert.deepEqual(body.subjects, []);
    assert.match(body.notes[0]!, /package\.json failed its integrity check/);
    assert.equal(body.findings.some((f) => f.kind === 'module_import'), false);
  });

  it('answers 409 for a failed collection, 404 for a missing one, and 400 for a bad ID', async () => {
    const github = new SyntheticGitHub(defaultRepo({ isPrivate: true }));
    const { app, id } = await appWith(github, github.repo.owner, github.repo.name);
    assert.equal((await app.inject({ method: 'GET', url: `/api/collections/${id}/findings` })).statusCode, 409);
    assert.equal((await app.inject({ method: 'GET', url: `/api/collections/col_${'0'.repeat(24)}/findings` })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: '/api/collections/nope/findings' })).statusCode, 400);
  });
});
