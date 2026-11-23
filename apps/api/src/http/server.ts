import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { COLLECTION_ID, CollectionParamsSchema, ImportRequestSchema, RecordParamsSchema, githubBlobUrl, parseRepositoryUrl } from '@revenant/contracts';
import { z } from 'zod';
import { COLLECTOR_VERSION } from '../config.ts';
import type { Db } from '../db/open.ts';
import { collectionContainsRecord, getCollection, getRecord, listCollectionRecords, listCollections } from '../db/store.ts';
import { DEFAULT_WEB_DIST, registerSpa } from './spa.ts';
import { collectionFindings } from '../findings.ts';
import type { DemoService } from '../runner/demo.ts';
import type { ImportService } from '../ingest/service.ts';

export interface AppOptions {
  readonly db: Db;
  readonly service: ImportService;
  /** Pass a pino destination to capture logs. Defaults to no logging. */
  readonly logStream?: { write(line: string): void };
  /** Directory of the built web UI. null disables the UI. Defaults to apps/web/dist. */
  readonly webDist?: string | null;
  /** Controlled repair demo. Absent: demo endpoints answer 503. */
  readonly demo?: DemoService;
}

const RecordQuerySchema = z.strictObject({ collection: z.string().regex(COLLECTION_ID).optional() });

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_BODY_BYTES = 4096;

function sendError(reply: FastifyReply, status: number, code: string, message: string): FastifyReply {
  return reply.status(status).send({ error: { code, message } });
}

function hostName(hostHeader: string | undefined): string | null {
  if (hostHeader === undefined) return null;
  const match = /^(\[[0-9a-f:]+\]|[^:]+)(?::\d+)?$/i.exec(hostHeader);
  return match?.[1]?.toLowerCase() ?? null;
}

export function createApp(options: AppOptions): FastifyInstance {
  const { db, service } = options;
  const app = Fastify({
    bodyLimit: MAX_BODY_BYTES,
    logger:
      options.logStream === undefined
        ? false
        : {
            level: 'info',
            stream: options.logStream,
            redact: ['req.headers.authorization'],
            // Only method and path. No headers, no query string, no bodies.
            serializers: {
              req: (req: { method?: string; url?: string }) => ({ method: req.method ?? '', path: (req.url ?? '').split('?')[0] ?? '' }),
              res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode ?? 0 }),
            },
          },
  });

  // Loopback only, and no cross-origin callers. This blocks DNS rebinding and drive-by requests from web pages.
  app.addHook('onRequest', async (request, reply) => {
    const host = hostName(request.headers.host);
    if (host === null || !LOOPBACK_HOSTS.has(host)) {
      return sendError(reply, 403, 'forbidden_host', 'This API only answers loopback host names.');
    }
    const origin = request.headers.origin;
    if (origin !== undefined) {
      let originHost: string | null = null;
      try {
        originHost = new URL(origin).host.toLowerCase();
      } catch {
        originHost = null;
      }
      if (originHost === null || originHost !== request.headers.host?.toLowerCase()) {
        return sendError(reply, 403, 'forbidden_origin', 'Cross-origin requests are not allowed.');
      }
    }
    return undefined;
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error: { statusCode?: number; code?: string }, _request, reply) => {
    const status = typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
    if (status === 413) return sendError(reply, 413, 'payload_too_large', `Request bodies are limited to ${MAX_BODY_BYTES} bytes.`);
    if (status === 415) return sendError(reply, 415, 'unsupported_media_type', 'Send application/json.');
    if (status === 400) return sendError(reply, 400, 'invalid_request', 'The request could not be parsed.');
    // Never echo internal error text.
    return sendError(reply, status, status === 500 ? 'internal_error' : 'request_failed', status === 500 ? 'Internal error.' : 'The request failed.');
  });
  // Only application/json is parsed. Fastify also parses text/plain by default, which is the content type
  // a browser can send cross-origin without a preflight.
  app.removeContentTypeParser('text/plain');

  app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'not_found', 'No such route.'));

  app.get('/api/health', async () => ({ status: 'ok', service: 'revenant-api', collectorVersion: COLLECTOR_VERSION, node: process.version }));

  app.post('/api/imports', async (request, reply) => {
    const body = ImportRequestSchema.safeParse(request.body);
    if (!body.success) return sendError(reply, 400, 'invalid_request', 'Expected { "url": string }.');
    const parsed = parseRepositoryUrl(body.data.url);
    if (!parsed.ok) return sendError(reply, 400, 'invalid_repository_url', `The repository URL was rejected (${parsed.code}).`);
    const started = service.start(parsed.owner, parsed.name);
    return reply.status(202).send({ collectionId: started.collectionId, status: 'running', dataOrigin: started.dataOrigin, shared: started.shared });
  });

  app.get('/api/collections', async () => ({ collections: listCollections(db) }));

  app.get('/api/collections/:collectionId', async (request, reply) => {
    const params = CollectionParamsSchema.safeParse(request.params);
    if (!params.success) return sendError(reply, 400, 'invalid_collection_id', 'Collection IDs look like col_ followed by 24 hex characters.');
    const view = getCollection(db, params.data.collectionId);
    return view === null ? sendError(reply, 404, 'collection_not_found', 'No such collection.') : view;
  });

  app.get('/api/collections/:collectionId/records', async (request, reply) => {
    const params = CollectionParamsSchema.safeParse(request.params);
    if (!params.success) return sendError(reply, 400, 'invalid_collection_id', 'Collection IDs look like col_ followed by 24 hex characters.');
    const view = getCollection(db, params.data.collectionId);
    if (view === null) return sendError(reply, 404, 'collection_not_found', 'No such collection.');
    const fullName = view.repository?.fullName ?? null;
    const records = listCollectionRecords(db, params.data.collectionId).map((r) => ({
      ...r,
      githubUrl: fullName === null || view.pinnedSha === null ? null : githubBlobUrl(fullName, view.pinnedSha, r.path),
    }));
    return { collectionId: params.data.collectionId, records };
  });

  app.get('/api/records/:recordId', async (request, reply) => {
    const params = RecordParamsSchema.safeParse(request.params);
    if (!params.success) return sendError(reply, 400, 'invalid_record_id', 'Record IDs look like rec_ followed by 24 hex characters.');
    const query = RecordQuerySchema.safeParse(request.query ?? {});
    if (!query.success) return sendError(reply, 400, 'invalid_query', 'Only ?collection=col_<24 hex> is accepted.');
    const record = getRecord(db, params.data.recordId);
    if (record === null) return sendError(reply, 404, 'record_not_found', 'No such record.');
    let collectionId: string | null = null;
    let githubUrl: string | null = null;
    if (query.data.collection !== undefined) {
      const view = getCollection(db, query.data.collection);
      if (view === null || !collectionContainsRecord(db, query.data.collection, record.recordId)) {
        return sendError(reply, 404, 'record_not_in_collection', 'That collection does not contain this record.');
      }
      collectionId = view.id;
      githubUrl = view.repository?.fullName == null ? null : githubBlobUrl(view.repository.fullName, record.snapshotSha, record.path);
    }
    return { ...record, collectionId, githubUrl };
  });

  app.get('/api/collections/:collectionId/findings', async (request, reply) => {
    const params = CollectionParamsSchema.safeParse(request.params);
    if (!params.success) return sendError(reply, 400, 'invalid_collection_id', 'Collection IDs look like col_ followed by 24 hex characters.');
    const result = collectionFindings(db, params.data.collectionId);
    if (result.kind === 'not_found') return sendError(reply, 404, 'collection_not_found', 'No such collection.');
    if (result.kind === 'not_completed') return sendError(reply, 409, 'collection_not_completed', 'Findings exist only for completed collections.');
    return result.body;
  });

  // Controlled repair demo (SYNTHETIC fixture). Every result shown comes from a real container run.
  const demo = options.demo ?? null;
  const VerificationParams = z.strictObject({ id: z.string().regex(/^ver_[0-9a-f]{24}$/) });
  const FileQuery = z.strictObject({ path: z.string().min(1).max(200) });
  const noDemo = (reply: FastifyReply) => sendError(reply, 503, 'demo_unavailable', 'The controlled repair demo is not configured on this server.');

  app.get('/api/demo', async (_request, reply) => (demo === null ? noDemo(reply) : demo.info()));

  app.get('/api/demo/files', async (request, reply) => {
    if (demo === null) return noDemo(reply);
    const q = FileQuery.safeParse(request.query ?? {});
    if (!q.success) return sendError(reply, 400, 'invalid_query', 'Expected ?path=<fixture file path>.');
    const file = demo.file(q.data.path);
    return file === null ? sendError(reply, 404, 'file_not_found', 'No such file in the fixture.') : { ...file, synthetic: true };
  });

  app.post('/api/demo/verifications', async (_request, reply) => {
    if (demo === null) return noDemo(reply);
    const started = demo.start();
    if (started.unavailable !== undefined) return sendError(reply, 503, 'runner_unavailable', started.unavailable);
    return reply.status(202).send({ verificationId: started.id, shared: started.shared });
  });

  app.get('/api/demo/verifications/:id', async (request, reply) => {
    if (demo === null) return noDemo(reply);
    const p = VerificationParams.safeParse(request.params);
    if (!p.success) return sendError(reply, 400, 'invalid_verification_id', 'Verification IDs look like ver_ followed by 24 hex characters.');
    const v = demo.get(p.data.id);
    return v === null ? sendError(reply, 404, 'verification_not_found', 'No such verification.') : v;
  });

  app.get('/api/demo/verifications/:id/receipt', async (request, reply) => {
    if (demo === null) return noDemo(reply);
    const p = VerificationParams.safeParse(request.params);
    if (!p.success) return sendError(reply, 400, 'invalid_verification_id', 'Verification IDs look like ver_ followed by 24 hex characters.');
    const v = demo.get(p.data.id);
    if (v === null || v.receipt === null) return sendError(reply, 404, 'receipt_not_found', 'No receipt for this verification yet.');
    return reply
      .header('content-disposition', `attachment; filename="revenant-receipt-${v.id}.json"`)
      .send({ receipt: v.receipt, receiptSha256: v.receiptSha256 });
  });

  // Retained step log bytes, exactly as advertised by the receipt digest (re-hashed on every read).
  const LogParams = z.strictObject({ id: z.string().regex(/^ver_[0-9a-f]{24}$/), runId: z.string().regex(/^run_[0-9a-f]{24}$/), step: z.string().regex(/^[a-z][a-z-]{0,31}$/) });
  app.get('/api/demo/verifications/:id/logs/:runId/:step', async (request, reply) => {
    if (demo === null) return noDemo(reply);
    const p = LogParams.safeParse(request.params);
    if (!p.success) return sendError(reply, 400, 'invalid_log_reference', 'Expected a verification ID, a run ID and a step name.');
    const r = demo.log(p.data.id, p.data.runId, p.data.step);
    if (r.kind === 'not_found') return sendError(reply, 404, 'log_not_found', 'No such step log in this verification.');
    if (r.kind === 'integrity_failed') return sendError(reply, 500, 'log_integrity_failed', 'The stored log bytes are missing or no longer match the advertised digest.');
    return reply
      .header('content-type', 'text/plain; charset=utf-8')
      .header('x-content-sha256', r.log.sha256)
      .header('x-log-truncated', String(r.log.truncated))
      .header('x-log-original-bytes', String(r.log.originalBytes))
      .send(r.bytes);
  });

  registerSpa(app, options.webDist === undefined ? DEFAULT_WEB_DIST : options.webDist);
  return app;
}
