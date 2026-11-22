# Deliverable A: browser interface (design)

## Stack

`apps/web`: React 19.3.1, Vite 8.3.8, `@vitejs/plugin-react` 6.3.0, Vitest 5.1.1 with jsdom 31.0.1 and Testing Library (React 16.3.3, DOM 10.4.2). All versions checked against the registry on November 23, 2026. There is no router library. A small History API router handles four routes. Zod response schemas live in `packages/contracts/src/views.ts`, shared by the API tests, the UI and, later, MCP.

## Routes (client)

| Path | Page |
|---|---|
| `/` | import form, controlled-demo card, collections list |
| `/collections/:id` | metadata, provenance, coverage, Not known, files, omissions, tags and releases, findings placeholder |
| `/records/:recordId?collection=:id&lines=a-b` | source view |
| `/demo` | controlled repair demo (labeled synthetic; "not yet available" until C) |

## API changes

- `GET /api/collections/:id/records`: each entry gets `githubUrl`, a blob permalink at the pinned SHA. The path segments are URI-encoded. It is built from the collection's observed full name.
- `GET /api/records/:id?collection=:id`: adds `githubUrl` and `collectionId`, using that collection's full name, and only if the collection contains the record. Without the parameter, `githubUrl` is null.
- Static SPA: at start-up, the server reads `apps/web/dist` into an in-memory map of allowed paths. It serves `/assets/*` and `/` from that map. Any other GET outside `/api` gets `index.html` (SPA fallback). Unknown `/api/*` paths still return JSON 404. Headers: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`, plus `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and `nosniff`. If `dist` is missing, `/` returns a plain-text 503 that names the build command.

## UI rules

- Every value shown comes from an API response parsed by Zod. A response that fails to parse is shown as an error and never partially rendered.
- Source text is rendered as React text nodes, one per line.
- The origin badges read "Live GitHub read", "Recorded capture (replayed)" and "SYNTHETIC fixture".
- Polling while an import runs: one request per second, at most 90 seconds, then "still running, refresh later".

## Commands

```
npm run build:web     # vite build -> apps/web/dist
npm run start         # build:web, then serve on http://127.0.0.1:4180
npm run dev:web       # optional Vite dev server on :5173, proxying /api to :4180
npm run typecheck     # root project + apps/web project
npm test              # all workspaces, including vitest for apps/web
```

## Smoke test

`scripts/smoke-web.mjs` starts the server on a scratch database seeded by a recorded replay. It then runs a headless system browser (Edge or Chrome, whichever is found) with `--dump-dom` against `/collections/<id>` and checks that the repository name, the pinned SHA and the "Not known" section are present. It is manual, not part of `npm test`, and needs no new dependencies.
