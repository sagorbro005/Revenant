# REVENANT

> **Bring dead software back to life. Never resurrect a lie.**

[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](./LICENSE)
[![Node.js >= 22.18](https://img.shields.io/badge/Node.js-%3E%3D22.18.0-339933.svg)](./package.json)
[![Built for Kiroween 2026](https://img.shields.io/badge/Kiroween%202026-Resurrection-6e40c9.svg)](./docs/devpost-submission.md)

**REVENANT** is an evidence-gated software archaeology and revival workbench for abandoned public GitHub repositories. Built for **Kiroween 2026** (category: *Resurrection*), it investigates legacy Node.js and Python repositories without executing untrusted code, verifies every claim against stored immutable bytes, surfaces CI/runtime drift and historical baselines, and integrates with AI coding assistants over a read-only Model Context Protocol (MCP) server.

Every finding displayed in the browser workbench, HTTP API, or MCP responses passes through a single fail-closed **Evidence Gate** (`packages/domain`) that re-reads cited bytes at the pinned commit and refuses ungrounded claims before publication.

---

## Core Principles

- **Zero ungrounded claims (`STATED` / `INFERRED` / `NO EVIDENCE`):**
  - **`STATED`** — Directly observed in the cited stored record at its exact byte digest and line range.
  - **`INFERRED`** — Derived by deterministic rules comparing two or more stored records, always published with explicit limits and cited sources.
  - **`NO EVIDENCE`** — The check ran against bounded inputs and found no answer, reported alongside the exact scanned range and rejected candidates.
- **Untrusted repository rule:** Imported repository contents are untrusted data. REVENANT never runs `npm install`, `pip install`, build scripts, tests, or source files from imported GitHub repositories on the host machine.
- **Separation of proposal and authority:** Callers, UIs, and LLM agents supply only claim kinds and evidence identifiers—never quotes, line numbers, SHAs, or external URLs. The domain gate validates spans, digests, and semantic rules itself.
- **Synthetic vs. real clarity:** Imported public repositories receive static investigation only (`suitableForRepair = false`). Containerized build/test repair verification runs exclusively on the labelled **`SYNTHETIC`** fixture (`fixtures/revival-sass-demo`).

---

## System Architecture

```mermaid
flowchart LR
    GH["GitHub REST API (GET-only) / Recorded Fixtures"] --> Ingest["Collector (ingest/4) & Budget Guard"]
    Ingest --> DB[("SQLite WAL (better-sqlite3)")]
    DB --> Gate["Evidence Gate & Analyzer (packages/domain, analysis/3)"]
    Gate --> API["Fastify HTTP API + CSP Static SPA (:4180)"]
    API --> Web["Editorial Web Workbench (React + Vite)"]
    API --> MCP["Read-Only MCP Server (stdio, 7 tools)"]
    Demo["SYNTHETIC Fixture (revival-sass-demo)"] --> Runner["Isolated Docker Runner (--network none, non-root)"]
    Runner --> Gate
```

### Monorepo Layout

| Workspace / Directory | Role |
|---|---|
| [`packages/contracts`](./packages/contracts) | Shared Zod schemas (`CollectionView`, `FindingsResponse`, `HistoryResponse`, `Verification`, `ReceiptV3`), repository URL parser, and permalink helpers. |
| [`packages/domain`](./packages/domain) | Fail-closed evidence gate (`createClaimReport`), static analyzer (`analysis/3`), root Python & Node parsers, runtime/adapter drift rules, first-parent commit history traversal, and repair verification verdict engine. |
| [`apps/api`](./apps/api) | Fastify 5 HTTP API, CSP-hardened static SPA host (`style-src 'self'`, `script-src 'self'`), SQLite WAL migrations, bounded GitHub client, collector (`ingest/4`), CLI (`revenant`), rate/storage safeguards, and local Docker demo runner. |
| [`apps/mcp`](./apps/mcp) | Read-only MCP server over `stdio` exposing 7 verified tools backed by the loopback API. |
| [`apps/web`](./apps/web) | React 19 + Vite workbench UI: import launchpad, collections ledger, coverage & "Not known" disclosure, findings & gate audit trail, keyboard-accessible history timeline, line-range source viewer, exports, and `/demo`. |
| [`fixtures`](./fixtures) | Two MIT-licensed real recorded GitHub captures (`node-sass-middleware`, `node-sass-middleware-m2`) plus the synthetic Node/Sass repair fixture (`revival-sass-demo`). |
| [`deploy`](./deploy) | Production reverse-proxy, `systemd`, and `journald` templates (`Caddyfile`, `revenant.service`, `revenant.env.example`). |
| [`scripts`](./scripts) | Browser smoke tests, keyboard/contrast acceptance suite, mutation tests for the history gate, MCP config generator, runner limit probes, and readiness checks. |
| [`.kiro`](./.kiro) | Kiro steering rules, feature specifications (`.kiro/specs/`), custom agent (`evidence-engineer`), prompts, and hooks. |

---

## Capabilities

### 1. Bounded Read-Only GitHub Ingestion (`ingest/4`)
- Performs **`GET`-only** requests to `api.github.com` under a default **45-request budget** with `1 MiB` max response size and Zod schema validation.
- Pins the default-branch head SHA and creates immutable collection records with deterministic `content`, `observation`, and `outcome` SHA-256 fingerprints.
- Bounded capture limits per collection (defaults):
  - **100** commits, **30** tags, **20** releases
  - Up to **30** selected files (`<= 100 KiB` each), with framework source fallback and root Python selection (`requirements.txt`, `pyproject.toml`, and top-level `.py` modules)
  - **50** push workflow runs on the default branch, job details for up to **8** candidate runs, **50** pull requests, and **50** issues
- Supports deterministic **offline replay** of recorded captures (`--recorded`) and capture recording (`capture`) with full rate-limit metadata.

### 2. Fail-Closed Static Findings & Drift Detection (`analysis/3`)
- **Declared dependencies & imports (`STATED`):**
  - **Node.js:** matches package imports (`import` / `require`) against `package.json` dependencies with established statement identity.
  - **Root Python:** matches column-0 `import` / `from` statements outside strings, docstrings, brackets, and line continuations using PEP 503 normalized package names (without guessing cross-name distributions such as `python-dotenv` vs `import dotenv`).
- **Decision context (`STATED` / `NO EVIDENCE`):** checks stored architectural decision records explaining why a dependency was chosen, or emits an explicit `NO EVIDENCE` record stating what was searched.
- **Runtime drift (`INFERRED`):** compares single pinned versions in documentation (`README.md`), `package.json` `engines.node`, `.nvmrc`, `.node-version`, or `pyproject.toml` `requires-python` against `.github/workflows` `actions/setup-node` and `actions/setup-python`.
- **Adapter mismatch (`INFERRED`):** detects documented vs. imported mismatches across Sass compilers and SQL drivers (`ADAPTER_FAMILIES`).
- **Last known good (`STATED` / `NO EVIDENCE`):** scans the collected first-parent commit chain to find the nearest commit whose push workflow run and every recorded job succeeded on GitHub; otherwise publishes `NO EVIDENCE` with the scanned range and rejected runs.
- **Proposed recovery steps:** emits structured diagnostic recommendations (`unavailable` or `available` labels) that are never automatically executed.

### 3. History Archaeology & Editorial Workbench (`apps/web`)
- **Home Launchpad:** live repository URL import with validation, stored collections filter/search ledger, and collection telemetry.
- **Collection Overview:** coverage matrix across all 9 ingestion sources, explicit **Not known** disclosure box for omissions/truncations/uncollected inputs, tags/releases, and fingerprints.
- **Findings & Gate Audit Trail:** leads with **Last known good** and **Drift**, shows **Checked but not published** (rejections with code, rule, and line), and links every citation directly to the **Source Inspector** at its exact line range (`#Lstart-Lend`).
- **Project History Timeline:** keyboard-accessible first-parent timeline correlating commits, tags, releases, CI run outcomes, and merged/head pull requests strictly from GitHub metadata (never using test-merge SHAs).
- **Exports:** generates **Export Evidence Dossier (Markdown)**, **Export Audit JSON**, and **Copy Kiro Repair Brief** directly in the browser from validated API payloads.

### 4. Controlled Synthetic Repair Demo (`/demo`)
- Available in the UI as **Try a sample repair** strictly for the labelled **`SYNTHETIC`** fixture `fixtures/revival-sass-demo`.
- Runs untouched and patched copies inside offline, non-root (`uid 1000`), read-only, capability-dropped Docker containers (`--network none`, `--read-only`, `--cap-drop ALL`) on a pinned Node 24 image (`node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496`).
- Verifies failure before patch (`util.isString is not a function`), applies the reviewed patch digest, proves recovery after patch, extracts bounded logs with SHA-256 verification, previews rendered theme swatches safely under strict CSP, and exports a **v3 verification receipt**.

### 5. Read-Only Kiro MCP Server (`apps/mcp`)
Exposes 7 read-only tools over `stdio` against the local loopback API (`http://127.0.0.1:4180`):

| MCP Tool | Purpose |
|---|---|
| `list_projects` | Lists stored collections and latest synthetic demo metadata. |
| `get_revival_report` | Returns published findings, coverage, completeness disclosure, and gate rejections. |
| `search_project_evidence` | Searches stored file contents across a pinned collection by literal text query. |
| `get_recovery_plan` | Returns non-executed proposed recovery steps grounded in gate findings. |
| `check_project_drift` | Returns runtime/adapter drift findings and suppressed drift candidates verbatim. |
| `get_last_known_good_state` | Returns the scanned first-parent chain and CI baseline (`STATED` or `NO EVIDENCE`). |
| `verify_repair` | Re-checks an existing synthetic demo verification (receipt hash, record reconciliation, log digests, identity, verdict) without running containers. |

---

## What REVENANT Does Not Do

Transparency is part of the evidence contract:

- **No arbitrary code execution:** Imported public repositories receive static analysis only (`suitableForRepair = false`). REVENANT never says an imported repository is broken or fixed.
- **Synthetic-only execution demo:** The only verified container repair is the synthetic fixture `revival-sass-demo`. Feasibility testing against the real candidate `sass/node-sass-middleware` passed unmodified on Node 24 ([`docs/demo-feasibility.md`](./docs/demo-feasibility.md)).
- **Bounded history & snapshot drift:** `last_known_good` reflects what GitHub recorded within the scanned first-parent window—REVENANT does not check out or execute historical commits. Drift checks compare files only at the pinned commit.
- **No inferred authorship:** File `authors` fields remain `null` because file bytes do not establish authorship.
- **Not a remote CI runner:** The container runner in [`apps/api/src/runner`](./apps/api/src/runner) is a local controller for Docker Desktop with per-directory process locking, not a multi-tenant hosted build farm.

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.18.0`** (tested on Node `22.23.2` and `24.22.3`; uses Node's native TypeScript stripping and `--test` runner)
- **Docker Desktop** (optional — only required for **Try a sample repair** on `/demo`)

### 1. Install & Verify Locally

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

### 2. Load Offline Sample Collections & Launch Workbench

```sh
# Replay MIT-licensed recorded GitHub captures into ./data/revenant.db (zero network calls)
npm run revenant -- import --recorded node-sass-middleware
npm run revenant -- import --recorded node-sass-middleware-m2

# Build the React UI and start the local API + UI server at http://127.0.0.1:4180
npm run start
```

Open **`http://127.0.0.1:4180`** in your browser.

### 3. Enable the `/demo` Synthetic Container Runner (Optional)

Pull the pinned runner image used by the isolated demo controller:

```sh
docker pull node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496
npm run readiness
```

Then visit **`http://127.0.0.1:4180/demo`** and click **Run sample repair**.

---

## CLI, Scripts & Configuration

### CLI (`npm run revenant -- ...`)

```sh
npm run revenant -- import <github-url> [--db PATH] [--files N] [--commits N] [--file-bytes N]
npm run revenant -- import --recorded <fixture-name> [--db PATH]
npm run revenant -- capture <github-url> --name <fixture-name> [--db PATH]
npm run revenant -- show <collection-id> [--db PATH]
npm run revenant -- list [--db PATH]
npm run revenant -- rate-limit
```

> **Note:** Unauthenticated live GitHub requests are rate-limited to 60 requests/hour by GitHub; set `GITHUB_TOKEN` (read-only public access) if you need higher limits.

### Root npm Scripts

| Script | Description |
|---|---|
| `npm test` | Runs workspace test suites across `contracts`, `domain`, `api`, `mcp`, and `web`. |
| `npm run typecheck` | Runs strict TypeScript checks across root and web `tsconfig` projects. |
| `npm run build:web` | Builds the production Vite bundle into `apps/web/dist`. |
| `npm run dev:web` | Runs the Vite development server for frontend development. |
| `npm run serve` | Starts `apps/api/src/server-main.ts` on `http://127.0.0.1:4180`. |
| `npm run start` | Runs `npm run build:web && npm run serve`. |
| `npm run mcp` | Starts the stdio MCP server (`apps/mcp/src/main.ts`). |
| `npm run readiness` | Prints a non-blocking readiness check covering Node, deps, build, `LICENSE`, Docker, pinned image, API, and runner lock. |

### Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `GITHUB_TOKEN` | unset | Optional read-only GitHub token for live imports (`api.github.com`). |
| `REVENANT_DB` | `./data/revenant.db` | Path to the SQLite database file (git-ignored). |
| `REVENANT_HOST` | `127.0.0.1` | Bind address (`127.0.0.1` for local/reverse-proxy or `0.0.0.0` for PaaS). |
| `REVENANT_PORT` | `4180` | HTTP server listen port (`1`–`65535`; falls back to `PORT`). |
| `REVENANT_PUBLIC_HOST` | unset | Optional bare DNS hostname allowed when serving behind a reverse proxy (falls back to `RENDER_EXTERNAL_HOSTNAME`). |
| `REVENANT_TRUST_PROXY` | unset | Set to `loopback` to read `X-Forwarded-For` from a trusted loopback proxy. |
| `REVENANT_API_URL` | `http://127.0.0.1:4180` | Loopback-only API base URL used by `apps/mcp`. |

### HTTP API Endpoints

| Method & Path | Purpose |
|---|---|
| `GET /api/health` | Returns service status, `collectorVersion` (`ingest/4`), and Node version. |
| `POST /api/imports` | Starts a bounded read-only GitHub or recorded fixture import (rate-limited). |
| `GET /api/collections` | Lists all stored collections. |
| `GET /api/collections/:collectionId` | Returns collection metadata, coverage, omissions, tags, releases, and fingerprints. |
| `GET /api/collections/:collectionId/records` | Lists stored records for a collection. |
| `GET /api/records/:recordId` | Returns stored source file bytes and digests. |
| `GET /api/collections/:collectionId/findings` | Runs `analyzeCollection` and returns gate-verified findings, gate audit trail, and recovery steps. |
| `GET /api/collections/:collectionId/history` | Returns the first-parent commit timeline, CI run correlations, and PR metadata links. |
| `GET /api/demo` | Returns metadata and latest verification summary for the synthetic repair fixture. |
| `GET /api/demo/files` | Lists files inside the synthetic demo fixture. |
| `POST /api/demo/verifications` | Executes a fresh isolated container verification on `revival-sass-demo` (rate-limited). |
| `GET /api/demo/verifications/:id` | Returns verification verdict, run steps, patch digest, and log hashes. |
| `GET /api/demo/verifications/:id/receipt` | Exports the downloadable `ReceiptV3` verification JSON. |
| `GET /api/demo/verifications/:id/logs/:runId/:step` | Serves retained step log bytes verified by digest. |

---

## Using REVENANT with Kiro (MCP)

1. Start the local workbench server (`npm run start`).
2. Generate your machine-specific MCP config snippet:
   ```sh
   node scripts/kiro-mcp-config.mjs
   ```
   (A relative template is also provided at [`apps/mcp/kiro-mcp.json`](./apps/mcp/kiro-mcp.json).)
3. Place the configuration in your local `.kiro/settings/mcp.json` (git-ignored) or Kiro user MCP settings.
4. Prompt Kiro to inspect collections via `list_projects`, `get_revival_report`, `get_last_known_good_state`, `check_project_drift`, `search_project_evidence`, `get_recovery_plan`, or `verify_repair`. Reporting rules in [`.kiro/steering/revenant-mcp.md`](./.kiro/steering/revenant-mcp.md) require preserving exact labels, citations, and the `SYNTHETIC` demo disclosure.

---

## Verification & Quality Gates

In addition to `npm run typecheck` and `npm test`, the repository includes dedicated verification scripts:

- **Domain evidence gate tests:** `npm test --prefix packages/domain`
- **Browser smoke checks** *(requires Edge or Chrome and `npm run build:web`)*: `node scripts/smoke-web.mjs`
- **Keyboard, contrast, layout & end-to-end UI acceptance:** `node scripts/accept-web.mjs [--skip-import] [--skip-demo]`
- **History gate mutation checks:** `node scripts/mutation-history-gate.mjs`
- **Container resource limit & storage checks** *(requires Docker Desktop)*: `scripts/probe-runner-limits.ts` and `scripts/check-runner-storage.ts`

---

## Project Documentation & Kiro Artifacts

- **Status & Roadmap:** [`docs/STATUS.md`](./docs/STATUS.md) · [`docs/roadmap.md`](./docs/roadmap.md)
- **Engineering Build Log:** [`docs/build-log.md`](./docs/build-log.md)
- **Feasibility & Deployment:** [`docs/demo-feasibility.md`](./docs/demo-feasibility.md) · [`docs/deployment-plan.md`](./docs/deployment-plan.md) · [`deploy/README.md`](./deploy/README.md)
- **Hackathon Submission Notes:** [`docs/devpost-submission.md`](./docs/devpost-submission.md) · [`docs/submission-checklist.md`](./docs/submission-checklist.md)
- **Kiro Configuration:**
  - Steering rules: [`.kiro/steering/`](./.kiro/steering/)
  - Milestone specs (`requirements.md`, `design.md`, `tasks.md`): [`.kiro/specs/`](./.kiro/specs/)
  - Custom agent & prompt: [`.kiro/agents/evidence-engineer.json`](./.kiro/agents/evidence-engineer.json) · [`.kiro/prompts/evidence-gate.md`](./.kiro/prompts/evidence-gate.md)
  - Hooks: [`.kiro/hooks/`](./.kiro/hooks/)
- **Recorded Fixture Attributions:** [`fixtures/github-recorded/node-sass-middleware/ATTRIBUTION.md`](./fixtures/github-recorded/node-sass-middleware/ATTRIBUTION.md) · [`fixtures/github-recorded/node-sass-middleware-m2/ATTRIBUTION.md`](./fixtures/github-recorded/node-sass-middleware-m2/ATTRIBUTION.md)

---

## License

Released under the **MIT License** — see [`LICENSE`](./LICENSE) (Copyright © 2026 Shahadat Sagor).

> **CI Note:** [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) is included in the repository and has not yet been executed on GitHub Actions.
