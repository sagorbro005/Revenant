# Tasks: evidence dossier, Python gate, declared Node runtimes, gate audit trail

Scope approved by the owner on December 1, 2026. Results observed December 1 to 2, 2026, on Windows (Git Bash).

- [x] 1. Domain: Python readers (`packages/domain/src/python.ts`): `readPythonImport`, `pythonTopLevelLines`, `normalizePythonName`, `readPythonRequirements`, `readPyprojectDependencies`. Text only.
- [x] 2. Domain gate (`evidence-gate.ts`): `SourceKind` gains `manifest`, `runtime_pin`; `.py` `module_import` branch; `manifest_runtime` (engines.node, requires-python) and `pin_runtime` (.nvmrc, .node-version) expectations; `python-version` under `actions/setup-python` via the shared workflow reader; cross-runtime pairs refused. Node documentation wording unchanged.
- [x] 3. Domain analysis (`analysis.ts`, `analysis/3`): Python subjects and loose candidates, declaration candidates, same-runtime pairing, Python recovery step wording.
- [x] 4. Contracts: citation `sourceKind` accepts `manifest`, `runtime_pin`.
- [x] 5. API: stage 1 Python manifests, `selectPythonSources`, scope wording, `manifestsOutsideScope`, gate records include manifests and runtime pins, findings pass verified Python manifests. `COLLECTOR_VERSION` `ingest/4`.
- [x] 6. MCP: drift tool description; passthrough test for Python findings.
- [x] 7. Web: `src/dossier.ts`; export toolbar on the collection page (history loaded once and shared); Gate audit trail; scope and label wording; styles (no inline styles).
- [x] 8. Tests: domain `test/python-and-runtimes.test.ts` (61 cases: positive, negative, adversarial); api `test/python-collection.test.ts` (8); mcp +1; web +6 (dossier, audit JSON, brief, clipboard failure, disabled and Not known states, audit trail). Existing expectations updated for the new scope wording, `ingest/4`, record kinds and the node-sass-middleware outcome fingerprint (content fingerprint unchanged).
- [x] 9. Mutation checks: 15 new mutations in `scripts/mutation-history-gate.mjs`, which now also runs the new domain test file. Two first survived (bracket nesting; cited engines line versus parsed value); tests were added for both.
- [x] 10. Full gate (results below).
- [x] 11. Live read-only re-import of `sagorbro005/Chat-with-PDF`, checked by hand against GitHub raw files at the pinned SHA.
- [x] 12. Records: `docs/STATUS.md`, `README.md`, `docs/devpost-submission.md`, `docs/build-log.md` (session 34).

## Results

| Check | Node 22.23.2 | Node 24.22.3 |
| --- | --- | --- |
| `npm run typecheck` | exit 0 | not run |
| `npm test` | 749 pass, 0 fail (contracts 61, domain 328, api 259, mcp 35, web 66) | 749 pass, 0 fail (same counts) |
| `npm run build:web` | built (CSS 37.56 kB, JS 415.38 kB) | not run |
| `node scripts/mutation-history-gate.mjs` | 38/38 killed | not run |
| `node scripts/smoke-web.mjs` | 32/32 (msedge) | not run |
| `node scripts/accept-web.mjs --skip-import --skip-demo` (scratch server on 4182, copy of the local database and runner data) | 41/41, 0 skipped, 0 focus issues; contrast passed on every page; no horizontal scroll at 360 px | not run |
| `npm run readiness` | not ready: Docker engine not reachable, pinned image not checked, local API on 4180 not running (report only) | not run |

The container demo leg (`accept-web.mjs --skip-import`) was not run: Docker Desktop was not running.

Live import: `col_d3ee6940d366d96534273a2d`, pinned `f34dd2088e29179d247cd6f607b39dec426d8ed9`, 12 GitHub requests, 4 files stored (requirements.txt, README.md, app.py, logic.py; 3 tree blobs unread: .gitignore, .streamlit/config.toml, assets/style.css). 11 STATED `module_import` (app.py line 3; logic.py lines 4 to 13), 9 NO EVIDENCE `selection_rationale`, no runtime pair, last known good NO EVIDENCE (GitHub reported 0 push runs). Every cited line matched the raw file on GitHub. `from dotenv import load_dotenv` (logic.py line 3) was not matched to `python-dotenv`: a disclosed false negative.

## Known limits

- Distribution names are not mapped to module names (`python-dotenv`/`dotenv`, `google-generativeai`/`google`).
- Poetry tables, `setup.py`, `Pipfile`, nested Python packages and `.python-version` are not read.
- The export buttons and clipboard copy were exercised in jsdom tests and rendered in the real-browser acceptance run (accessibility, contrast, 360 px), but a real browser download and clipboard write were not exercised by script.
