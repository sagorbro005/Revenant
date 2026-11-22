# Deliverable A: browser interface (tasks)

Status: **done locally, November 23, 2026.** Not pushed.

- [x] 1. Shared response schemas (`packages/contracts/src/views.ts`) and permalink builder.
- [x] 2. API: `githubUrl` on record lists and the record view (`?collection=`, which must contain the record), static SPA from a start-up allowlist, CSP and security headers, 503 with build hint when the UI is not built.
- [x] 3. `apps/web`: router, API client (Zod-parsed), Home (import, demo card, collections), Collection (metadata, provenance, coverage, Not known, files, omissions, history, findings placeholder), Source view (line numbers, range selection in the URL, integrity, permalink), Demo (synthetic label, not yet available).
- [x] 4. Tests: API 9 new (114 total), UI 15 (Vitest with jsdom). Two UI mutation checks caught (source rendered as HTML; not-collected sources dropped from Not known).
- [x] 5. Real-browser smoke test `scripts/smoke-web.mjs`: 13/13 in headless Edge 157 against the real server. Screenshots were reviewed at 1280 px and 500 px.

## Results (Node 22.23.2, November 23, 2026)

| Check | Result |
|---|---|
| `npm test` | domain 38, contracts 55, api 114, web 15: all pass |
| `npm run typecheck` | 0 diagnostics (root project and `apps/web`) |
| `node scripts/smoke-web.mjs` | 13/13 |
| Node 24 run of the new tests | not run this deliverable |

## Known gaps

- The import form was tested against a mocked API in Vitest, and the importer itself was tested earlier. No live GitHub import was submitted through the browser form in this deliverable.
- The 360 px check was not verified. Headless Edge clamps its window to about 500 px, and the 500 px render shows no horizontal overflow on the collection page. Tables scroll inside their own container.
- No findings are shown (deliverable B). The demo is not runnable (deliverable C).
