# Deliverable A: browser interface (requirements)

Status: approved direction from the owner (November 23, 2026). Routine details are decided by the agent. Rules: `.kiro/steering/revenant-rules.md`.

## Goal

A browser interface over the existing importer and stored records. It shows only what was actually collected, and it says clearly what is unknown.

## Requirements

- **WA-1 Import.** The user enters a public GitHub repository URL. The UI posts it to `POST /api/imports`, shows progress until the collection finishes, then opens it. Rejected URLs, private or missing repositories, and rate limits show the API's error code and a plain explanation. Imports already running are shared.
- **WA-2 Collections list.** The home page lists stored collections: repository, status, data origin, pinned SHA and time. Recorded captures and live imports are labeled differently and never merged.
- **WA-3 Collection page.** It shows the real stored data:
  - repository facts as GitHub reported them (name, provider ID, default branch, archived, license);
  - provenance (origin, captured and collected times, collector version, limits, requests used, replay source, fingerprints);
  - the pinned SHA;
  - all eight coverage rows with their state, counts and notes;
  - stored files with kind, size and integrity;
  - omissions with reasons;
  - tags and releases with their observation time;
  - the commit window size;
  - the "not a repair input" label.
- **WA-4 Source view.** Opening a file shows the stored bytes as plain text with line numbers. The page recomputes and shows the record's integrity (`verified` or `failed`), its digest, the git blob SHA, and a GitHub permalink at the pinned SHA built by the server from stored metadata. The user can select a line or a range. The URL keeps the selection (`?lines=a-b`), so an exact span can be shared and reopened. Content is never rendered as HTML.
- **WA-5 Unknowns.** A visible "Not known" section lists, from the collection's own coverage, every source that was not collected, truncated, partial or failed, and what that leaves unknown. It also lists these fixed unknowns of this version:
  - the last known good revision (CI runs were not collected);
  - file authorship (authors are null);
  - findings (deliverable B).

  It says "not collected" or "unknown" rather than leaving the space empty.
- **WA-6 Controlled repair demo entry.** A separate, prominently labeled entry, "Controlled repair demo (synthetic fixture)". It explains that the subject is an original, deliberately broken test project and not a discovered real-world failure. Until deliverable C ships, it says "not yet available".
- **WA-7 One service.** Fastify serves the built SPA and the JSON API from `127.0.0.1:4180`. The existing loopback-host and same-origin rules still apply. The SPA is served with a strict Content Security Policy (self only, no inline script). Only files from the build output can be served.
- **WA-8 Accessibility basics.** Navigation and controls work with the keyboard. Focus moves to the page heading on navigation. Every status has a text label, not only a color. The layout works at 360 px wide.
- **WA-9 Checks.** The existing 198 tests still pass. API tests cover static serving, CSP, SPA fallback, traversal attempts and permalinks. UI component tests cover the import form, coverage and unknowns, source line selection and the demo label. A real headless-browser smoke test renders a stored collection from the running server.

## Out of scope for A

Findings and claims (B), the repair workflow (C), MCP, CI, issue and PR history, deployment, authentication.
