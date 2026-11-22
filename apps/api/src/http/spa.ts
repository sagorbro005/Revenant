// Serves the built browser UI from an allowlist read once at start-up.
// Only files that exist in the build output at start-up can be served. Request paths are lookup keys, never joined to disk paths.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply } from 'fastify';

export const DEFAULT_WEB_DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/dist');

export const SPA_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
});

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};
const MAX_FILES = 500;

interface Asset {
  readonly body: Buffer;
  readonly type: string;
}

function collect(root: string): Map<string, Asset> {
  const map = new Map<string, Asset>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else {
        const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
        const type = TYPES[ext];
        if (type === undefined || map.size >= MAX_FILES) continue;
        map.set('/' + relative(root, full).split('\\').join('/'), { body: readFileSync(full), type });
      }
    }
  };
  walk(root);
  return map;
}

export function registerSpa(app: FastifyInstance, distDir: string | null): void {
  const assets = distDir !== null && existsSync(join(distDir, 'index.html')) ? collect(distDir) : null;
  const send = (reply: FastifyReply, asset: Asset, cache: string): FastifyReply => {
    for (const [k, v] of Object.entries(SPA_HEADERS)) reply.header(k, v);
    return reply.header('content-type', asset.type).header('cache-control', cache).send(asset.body);
  };

  app.get('/*', async (request, reply) => {
    const path = request.url.split('?')[0] ?? '/';
    if (path === '/api' || path.startsWith('/api/')) {
      return reply.status(404).send({ error: { code: 'not_found', message: 'No such route.' } });
    }
    if (assets === null) {
      return reply.status(503).header('content-type', 'text/plain; charset=utf-8').send('The web interface is not built. Run: npm run build:web\n');
    }
    const exact = assets.get(path);
    if (exact !== undefined && path !== '/index.html') {
      return send(reply, exact, path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    }
    // Asset-looking paths that do not exist are 404, not the app shell.
    if (path.startsWith('/assets/') || /\.[a-z0-9]{1,5}$/i.test(path)) {
      return reply.status(404).header('content-type', 'text/plain; charset=utf-8').send('Not found\n');
    }
    return send(reply, assets.get('/index.html')!, 'no-cache');
  });
}
