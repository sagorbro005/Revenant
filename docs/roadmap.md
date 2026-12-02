# REVENANT implementation roadmap

Written November 22, 2026. This roadmap follows the owner's seven-step order and records every place it differs from the original pre-release blueprint (which was removed before public release).

## 1. Starting point (verified November 22, 2026)

| Area | State | Evidence |
|---|---|---|
| Evidence gate (`packages/domain`) | Implemented, synthetic data only | 38/38 tests pass on Node 22.23.2 and on Node 24.22.3 (both run this session). Strict `tsc --noEmit` with TypeScript 7.0.2 reports 0 diagnostics on source and tests. |
| GitHub ingestion | Not implemented | No code. |
| Persistence | Not implemented | No code. |
| API, UI, MCP, repair execution, runner | Not implemented | No code. |
| Model-assisted proposals | Not implemented | No code. |
| Git history | Local repository created this session | Commit `835baa7` imports the existing work unchanged. Milestone 1 is committed after it. |

## Current plan (November 23, 2026; supersedes the order in section 3)

Priority: a complete working user journey in a usable application. No further open-ended research. The `sass/node-sass-middleware` result is final (no-go, `docs/demo-feasibility.md`). No Node 26 retry and no hunt for another real repository.

| Deliverable | Scope | Exit |
|---|---|---|
| **A. Browser interface** (`.kiro/specs/web-interface/`) | Enter a public GitHub URL. Show the real imported metadata, provenance and coverage. Open each stored source file at its exact lines. Show unknown and uncollected information explicitly. Add a separate, prominently labeled "Controlled repair demo" entry (marked "not yet available" until C). | Works against the live importer and the stored records. API and UI tests pass. |
| **B. Supported diagnosis and recovery information** | Turn stored records into gate-validated findings (STATED, INFERRED, NO EVIDENCE) through the existing evidence gate. Each finding links to its exact source lines. Ordered recovery steps are derived from findings. | Findings come only from the gate. Wrong-source and unrelated-evidence tests pass. |
| **C. Controlled repair demo** | The synthetic, labeled fixture `revival-sass-demo`. A real failing check runs in an isolated container, followed by a source-backed diagnosis, a minimal patch preview, and real verification after the patch, with receipts. It reuses `experiments/node-sass-middleware/docker-args.ts`. | The before-run actually fails, the after-run actually passes, and the patch digest and logs are kept. It is never described as a discovered real-world failure. |
| Later, still planned | MCP server connected to Kiro, deeper history analysis (CI runs, issues, PRs, baseline selection), deployment, submission preparation | after A to C pass their acceptance checks |

The project is not complete until the full acceptance checks pass.

## 2. Changes from the blueprint

| # | Blueprint | Roadmap | Why | Verified how |
|---|---|---|---|---|
| D1 | Octokit for GitHub REST | A small `fetch`-based client that can only issue `GET` to `api.github.com`, with Zod-parsed responses | Read-only becomes a property of the code (no write method exists) and not a convention. One fewer dependency tree. The client is injectable for recorded replays. Cost: we write pagination and rate-limit handling, about 150 lines. | Design decision. Reviewable in the milestone 1 design. |
| D2 | Vitest and fast-check from the start | `node:test` for domain, API and ingestion. Add fast-check when property tests are written (done November 29: fast-check 4.11.0, an exact dev dependency installed with `--ignore-scripts`; neither it nor its one dependency, pure-rand 8.4.2, declares an install script). Add Vitest with the React UI (milestone 3). | The 38 existing tests use `node:test`. Switching adds no coverage. Vitest 5.1.1 supports Node 22 and 24, so the later addition is safe. | `npm view vitest@5.1.1 engines`: `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0`. |
| D3 | `better-sqlite3` with FTS5 | Keep `better-sqlite3` 13.2.0 behind a small `db` module. | It loads and runs `CREATE VIRTUAL TABLE ... USING fts5` on Node 22.23.2 and 24.22.3 (Windows x64). It ships prebuilt binaries for win32, linux, darwin and linuxmusl and needs no install script, so it works with npm 12's blocked-scripts default. Built-in `node:sqlite` also supports FTS5 on both versions, but prints an experimental warning on 22.23.2, and I did not verify its Node 24 stability status. | Both probes run in a scratch directory. `@types/better-sqlite3` is 9.6.0 and may lag the driver. If the type check fails, add a local declaration file. |
| D4 | Fastify with Zod | Fastify 5.12.8 and Zod 4.6.7 used directly. Validate with `schema.safeParse` in handlers. Do not add `@fastify/type-provider-zod` or `fastify-type-provider-zod`. | Both type-provider packages list `@fastify/swagger` and `openapi-types` as peers, which we do not need. Explicit parsing is simple and keeps the trust boundary visible. | `npm view` peer dependencies. |
| D5 | Ingestion of commits, tags, releases, issues, PRs, CI runs and files in one step | Split. Milestone 1 collects repository metadata, commits with parents, tags, releases and selected files at the pinned SHA. Milestone 2 adds CI runs, issues and PRs, when baseline selection and the report need them. Coverage reports the uncollected sources as `not_collected`. | Keeps milestone 1 reviewable. The unauthenticated GitHub limit is 60 requests per hour (observed in response headers), so request count matters. | Header `X-RateLimit-Limit: 60` observed on a read of the public API. |
| D6 | TypeScript "strict" | Strict `tsc --noEmit` with TypeScript 7.0.2, plus Node type stripping at runtime. No emit step until a deployment needs one. | TypeScript 7.0.2 is the registry's `latest` and type-checks the domain package cleanly with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax` and `erasableSyntaxOnly`. | Run this session. |
| D7 | MCP: "official TypeScript SDK" | Decide in milestone 6. The registry has two lines: `@modelcontextprotocol/sdk` 1.32.2 (`latest` tag) and the split packages `@modelcontextprotocol/server` and `client` 2.4.0. | Choose the one Kiro's MCP client handshakes with, then pin it. | `npm view` only. No handshake attempted. |
| D8 | Plan calendar assumes the full build from November 21 | Milestone dates below are targets, not commitments. | Work started November 22 and each milestone has an owner review gate. | n/a |

Not changed: React and Vite, SQLite with WAL and foreign keys, one process serving SPA and API, isolated Linux runner with Docker, the claim model, the baseline rules, and the deterministic `node-sass-to-dart-sass` recipe.

## 3. Milestones

Dates are Dhaka time and are targets. The internal submission target in the blueprint is December 4, 2026, 8:00 p.m. Each milestone ends with an owner review before the next starts. If dates slip, cut in the blueprint's order: PR publication, extra recipes, extra agent profiles, model refinements, animation.

### M1. Workspace foundation, persistence, read-only ingestion (done locally Nov 22, awaiting owner review)

Spec: `.kiro/specs/ingestion-foundation/`. npm workspaces, strict type check, SQLite schema and migrations, a read-only GitHub client, bounded pinned import of repository metadata, commits, tags, releases and selected files, a local API and a CLI. Records conform to the domain `SourceRecord` type and re-verify their digests on read.
Exit: import of a recorded real repository and a synthetic edge-case set is idempotent, honest about coverage, and passes all tests on Node 22 and 24. One optional live import of a public repository, subject to the owner's token decision.

### M1.5. Demo feasibility experiment (done Nov 22: no-go for this candidate; see `docs/demo-feasibility.md`)

A small, isolated experiment before any UI work. It is not the full runner (that stays in M4). Questions, in order:
1. Does `sass/node-sass-middleware` actually fail on a supported runtime (Node 24, and its declared engines), and with what exact command, exit code and output? Do not infer failure from the archived flag.
2. Does a minimal repair exist (for example a Dart Sass adapter), and can the repository's own tests demonstrate recovery?
3. Is the license text at the pinned SHA compatible with redistribution of a patch and fixtures (GitHub reported MIT)?
Method: a throwaway Docker container (Docker Desktop must be running, which is an owner action) with no host mounts of the developer's files and only the pinned source copied in, or a verified fallback decided with the owner. No imported code runs on the host. Output: `docs/demo-feasibility.md` with commands, versions, results and a go or fallback decision.
Exit: a written answer to the three questions, or a documented blocker. If the candidate fails the questions, the blueprint fixture `revival-sass-demo` becomes the demo subject.

### M2. Evidence-backed report, bounded history analysis, honest baseline (Nov 24–25)

Ingest CI runs (and jobs), issues and PRs within bounds. Deterministic readers produce observations and evidence IDs. Add `ReportView`, first-parent traversal, baseline selection under the strict profile, and the two drift rules. Property tests for evidence integrity and graph ordering.
Exit: for the recorded repository the report returns a baseline with checks, or a bounded unknown. Wrong-source and unrelated-evidence tests pass.

### M3. Minimal browser interface with real imported evidence (Nov 26)

React/Vite served by Fastify. Import form, report, timeline (keyboard accessible), evidence drawer. Add Vitest and a Playwright smoke test.
Exit: the owner imports a public repository in the browser and opens the source behind each claim. Status labels are visible as text.

### M4. One reproducible broken-project repair (Nov 27–29)

Start with assessment, before any UI work:
1. Confirm the license of `sass/node-sass-middleware`. GitHub reported MIT on November 22. Read its `LICENSE` file at the pinned SHA.
2. Reproduce an actual failure in an isolated container on Node 24 (and on the repository's declared engines). Record the exact command, exit code and output.
3. Assess whether a minimal repair exists, such as a Dart Sass adapter, and whether the repository's own tests can verify it.
4. If it fails any step, fall back to the blueprint's original fixture `revival-sass-demo`, labeled as an original test subject. Keep a synthetic deterministic fixture either way.
Then build the runner (no network, non-root, resource limits, fixed argument arrays), the recipe, the before/after run and the receipt.
Known facts (not a diagnosis): the repository is archived, `package.json` depends on `node-sass ^9.0.0` and declares `engines.node` `^16 || >=18.0.0`, the last commit is dated October 24, 2025, and eight open issues were reported. Nothing here shows that it fails today.
Blockers: Docker Desktop's daemon was not running on November 22. The owner must start it. Hosted runners cost money and need approval.
Exit: a reproduced failure and a verified repair on the same Node version with preserved baseline, patch digest, environment and logs, or a documented decision to use the fallback fixture.

### M5. Recovery planning and model-assisted proposals behind the gate (Nov 29–30)

Deterministic recovery plan from observations. A model adapter that can return only claim kinds and evidence IDs, validated by the domain gate, with hostile-output tests. The deterministic path must work with no model.
Blocker: choosing a model provider. Bedrock and other APIs cost money, so this needs the owner's approval and credentials. Using Kiro itself as the proposer is an alternative to evaluate.

### M6. REVENANT MCP server connected to Kiro (Dec 1)

Read-only stdio server over the same API. Install in Kiro, call each tool, and record the actual result.
Exit: an actual Kiro tool call returning a validated report, recorded in `docs/build-log.md`.

### M7. Usability, resilience, security review, deployment, submission (Dec 1–4)

Keyboard and narrow-viewport pass, failure-mode tests (GitHub unavailable, rate limits, restart), security review against `.kiro/steering/revenant-rules.md`, Docker Compose, hosting, release tag, README and Kiro write-up, then verification of every deliverable against the current official rules.
Blockers requiring the owner: public GitHub repository, hosting and runner spend, domain and TLS, demo video, Devpost form, Kiro credit request (blueprint date: December 2, 2026, 2:00 a.m. Dhaka, to be verified on Devpost).

## 4. Risks

| Risk | Mitigation |
|---|---|
| 60 requests per hour unauthenticated | Request budget per import, blob cache keyed by immutable blob SHA, optional `GITHUB_TOKEN` (owner decision), recorded fixtures for tests. |
| The demo candidate may not fail, or may not fail the way we expect | Assessment comes first in M4. Fallback fixture is already in the blueprint. |
| Docker on Windows (WSL2 backend) behaves differently from the Linux host | Run the runner profile on Linux for the hosted path. Record which host produced each receipt. |
| `@types/better-sqlite3` 9.6.0 may not match driver 13.2.0 | Check at install. Add a local declaration if needed. |
| Devpost rules page returned HTTP 403 to the fetch tool | Ask the owner to paste the rules or retrieve them another way before M7. |
| Build history must be accurate (blueprint section 1 asks to preserve the first commit and history, and to resolve any pre-window work in writing) | The local history starts at `835baa7` on November 22, 2026, after the window opened on October 30. I cannot see whether any REVENANT work exists outside this workspace. The owner confirms that, and eligibility stays with the owner and the official rules. |

## 5. Milestone 1 results and further changes

Installed and verified on November 22, 2026 (exact versions, `npm ci --ignore-scripts`, no install scripts approved): fastify 5.12.8, zod 4.6.7, better-sqlite3 13.2.0, typescript 7.0.2, @types/node 22.20.5, @types/better-sqlite3 9.6.0. All three load and the suites pass on Node 22.23.2 and 24.22.3. `@types/better-sqlite3` 9.6.0 type-checked cleanly against driver 13.2.0 for the surface used, so no local declaration was needed.

Further changes made during implementation:

| # | Change | Why |
|---|---|---|
| D9 | Immutable content is separated from per-import collections. Tags, releases and repository metadata are timestamped observations of a collection. | The same SHA can be collected with different limits, outcomes, collector versions and origins. Later collections must not overwrite earlier ones. Owner correction. |
| D10 | Recorded replay never reports rate-limit state. Captured headers are provenance only. | A replay must not look like a current live limit. Owner correction. |
| D11 | Recorded fixtures are projected through the collector schemas before storage. | Keeps author emails, logins and avatar URLs out of a public repository. |
| D12 | One root `tsconfig.json` instead of a base plus per-package files. | All workspaces type-check together anyway. |
| D13 | The demo feasibility experiment (M1.5) now follows M1. | Owner decision. |
