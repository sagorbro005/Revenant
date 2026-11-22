import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { CollectionParamsSchema, ImportRequestSchema, RecordParamsSchema, parseRepositoryUrl } from '@revenant/contracts';
import { COLLECTOR_VERSION } from '../config.ts';
import type { Db } from '../db/open.ts';
import { getCollection, getRecord, listCollectionRecords, listCollections } from '../db/store.ts';
import type { ImportService } from '../ingest/service.ts';

export interface AppOptions {
  readonly db: Db;
  readonly service: ImportService;
  /** Pass a pino destination to capture logs. Defaults to no logging. */
  readonly logStream?: { write(line: string): void };
}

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
    reply.header('cache-control', 'no-store');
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
    if (getCollection(db, params.data.collectionId) === null) return sendError(reply, 404, 'collection_not_found', 'No such collection.');
    return { collectionId: params.data.collectionId, records: listCollectionRecords(db, params.data.collectionId) };
  });

  app.get('/api/records/:recordId', async (request, reply) => {
    const params = RecordParamsSchema.safeParse(request.params);
    if (!params.success) return sendError(reply, 400, 'invalid_record_id', 'Record IDs look like rec_ followed by 24 hex characters.');
    const record = getRecord(db, params.data.recordId);
    return record === null ? sendError(reply, 404, 'record_not_found', 'No such record.') : record;
  });

  return app;
}
