# Requirements: evidence dossier, Python gate, declared Node runtimes, gate audit trail

Approved by the owner in the request of December 1, 2026 ("Treat this prompt as my approval of the feature scope below").
Rules: `.kiro/steering/revenant-rules.md`, `revenant-mcp.md`, `workflow.md`. Strict TypeScript, CSP `style-src 'self'; script-src 'self'`,
read-only GitHub GETs, no execution of imported code on the host, no push or spend.

## R1. Evidence dossier and Kiro repair brief (`apps/web`)

- R1.1 The collection page offers three actions in the hero: **Export Evidence Dossier (Markdown)**, **Export Audit JSON** and **Copy Kiro Repair Brief**.
- R1.2 Every value in the exports comes from contract-validated API responses (`CollectionViewData`, `FindingsResponse`, `HistoryResponse`, `RecordMeta[]`). The exporter never writes a claim, SHA, path, line, URL or execution result of its own, and never re-derives a claim status.
- R1.3 The dossier and JSON contain: collection ID, repository, pinned SHA, content/observation/outcome fingerprints, data origin (SYNTHETIC labelled), the `Not known` list, the coverage table, every published finding with its status (`STATED`, `INFERRED`, `NO EVIDENCE`) and its citations (path, line range, permalink, excerpt), last known good, the checked-but-not-published summary, the recovery steps with their availability, and the stored file list.
- R1.4 The repair brief contains only gate-published citations, the last known good result, drift findings (`runtime_mismatch`, `adapter_mismatch`) and explicit `Not known` boundaries. It says that nothing was executed and that a repair is verified only in the isolated runner.
- R1.5 Exports are available only after findings loaded successfully. While findings or history are loading or failed, the buttons are disabled or the gap is written as `Not known` (history), never guessed.
- R1.6 Copy gives visible, announced feedback (success or failure). A clipboard failure never claims success.
- R1.7 Headings, landmark order, accessible names, focus outlines, AA contrast and 360 px layout stay intact. No inline styles.

## R2. Root Python support (`packages/domain` first, then `apps/api`, `apps/web`, `apps/mcp`)

- R2.1 Selection (within 30 files, 100 KiB): stage 1 selects root `requirements.txt` and `pyproject.toml` (kind `manifest`). When either exists in the tree, a Python stage selects, in order, root `app.py`, `main.py`, `manage.py`, `wsgi.py`, `asgi.py`, `logic.py`, then other top-level `*.py`, then `src/*.py`, then `app/*.py`, excluding `__pycache__/`, `.venv/`, `venv/`, `tests/` and root `setup.py`. Overflow is a `file_limit` omission.
- R2.2 `manifestsOutsideScope()` no longer lists root `requirements.txt` / `pyproject.toml`. Nested manifests and other ecosystems (`go.mod`, `Cargo.toml`, `pom.xml`, `setup.py`, `Pipfile`, …) stay listed. `SCOPE_BOUNDARY` names root Python.
- R2.3 The domain reads declared dependencies from `requirements.txt` and `pyproject.toml` `[project].dependencies` as text only. Unparseable lines are ignored; options, URLs, paths and editable installs are never subjects. Names are normalized (PEP 503).
- R2.4 `module_import` STATED for a `.py` record only when the cited line is a column-0 `import x` / `import x as y` / `from x import …` statement, outside any string, docstring, bracket or line continuation, whose top-level module normalizes to the subject. Indented (conditional, `try`, function) imports, comments, strings, docstrings, relative imports, multi-module imports, `;` chains and lines after unclosed constructs are rejected (`meaning_mismatch`).
- R2.5 `runtime_mismatch` INFERRED for Python when one declaration (README line `Requires Python 3.11.` / `Supports Python 3.11`, or `pyproject.toml` `requires-python = "==3.11"` / `"==3.11.*"` / `"~=3.11.0"` in `[project]`) and one CI `python-version:` under an `actions/setup-python` step declare different `major.minor`. Ranges, lists, expressions, `3.x`, PyPy and unquoted YAML floats that change meaning (`3.10`) fail closed.
- R2.6 `selection_rationale` stays NO EVIDENCE unless an accepted decision record exists. Recovery steps for imported repositories stay `not_available` where nothing can run.
- R2.7 Mapping between distribution names and module names is not guessed: `python-dotenv` / `import dotenv` is not matched (a disclosed false negative).

## R3. Declared Node runtime versus CI (`packages/domain`)

- R3.1 `runtime_mismatch` INFERRED may also pair a CI `node-version` with `package.json` `engines.node` or `.nvmrc` / `.node-version` that pins a single major (`20`, `v20`, `20.x`, `20.11.1`, `^20`, `~20.1`).
- R3.2 Ranges (`>=18`, `18 || 20`, `18 - 20`, `*`), aliases (`lts/*`, `node`, `stable`), multi-line pins, duplicate or nested `engines`, and a JSON value that differs from the cited line fail closed.

## R4. Gate audit trail (`apps/web/src/pages/Findings.tsx`)

- R4.1 "Checked but not published" becomes a **Gate audit trail**: one row per suppressed request with claim kind, subject, gate rejection code pills, a link to the cited source lines, the plain reason (`why`) and the gate detail.
- R4.2 It stays separate from findings and says these are not findings. Counts of unlisted rejections and skipped candidates stay visible.

## R5. Verification

- R5.1 Tests: positive, negative and adversarial cases for R2–R3 in `packages/domain`; selection and findings in `apps/api`; MCP passthrough; UI tests for the exports, the brief and the audit trail.
- R5.2 Mutation checks for the Python and declared-runtime guards, each killed by the tests.
- R5.3 Full gate recorded with observed counts: typecheck, `npm test`, build, mutation script, smoke, browser acceptance, readiness.
- R5.4 If the GitHub quota allows, a read-only re-import of `sagorbro005/Chat-with-PDF`, checked against GitHub by hand.
