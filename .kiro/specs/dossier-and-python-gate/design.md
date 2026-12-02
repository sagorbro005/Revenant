# Design: evidence dossier, Python gate, declared Node runtimes, gate audit trail

## Domain (`packages/domain`)

### Source kinds
`SourceKind` gains `manifest` and `runtime_pin`. The API passes stored `manifest` (package.json, requirements.txt, pyproject.toml) and `runtime_pin` (.nvmrc, .node-version, .tool-versions) records to the gate, so a runtime declaration in them can be cited and re-read like any other span. Contracts' `SourceKind` enum gains the same two values. Lockfiles stay out of the gate.

Consequence: NO EVIDENCE `selection_rationale` counts these records in "records searched" (as `not_eligible`). This is accurate and changes that number on existing collections.

### module_import for Python
`checkEvidence` `'import'` dispatches on the record path. `.py` records use `readPythonImport(line)` and `pythonTopLevelLines(lines)`:

- `readPythonImport` accepts only `^import M( as N)?\s*(#.*)?$` and `^from M import X…$` at column 0, where `M` is a dotted identifier (no leading `.`), one module only. It returns the top-level package `M.split('.')[0]`.
- `pythonTopLevelLines` is a fail-closed scanner. A line is top-level code only if it starts outside any triple-quoted string, bracket nesting and backslash continuation. Strings with prefixes, triple quotes and comments are tracked; an unterminated single-quoted string or anything unclassifiable makes every later line false.
- The subject matches when `normalize(top) === normalize(subject)` (PEP 503: lower case, runs of `-_.` become `-`). The STATED text names the module as written: `imports Python module "PyPDF2"`.

### Runtime declarations
`runtime_mismatch` accepts exactly two items: one declaration and one CI line. Values carry the runtime: `Node 20`, `Python 3.11`.

| Expectation | Record kind | Reader |
| --- | --- | --- |
| `docs_runtime` | documentation | Markdown prose line `Requires/Supports Node(.js) N` or `Requires/Supports Python 3.Y` |
| `manifest_runtime` | manifest | `package.json` `engines.node` single major (whole file must parse; exactly one `"engines"` object, one `"node"` key in it, cited line inside it, line value equals parsed value) or `pyproject.toml` `requires-python` (column 0, inside `[project]`, exactly one, no multi-line strings before it, `==X.Y`, `==X.Y.*`, `==X.Y.Z`, `~=X.Y.Z`) |
| `pin_runtime` | runtime_pin | `.nvmrc` / `.node-version` with exactly one non-blank line, a single version, cited line 1 |
| `ci_runtime` | ci_config | `node-version:` under `actions/setup-node`, or `python-version:` under `actions/setup-python` (shared fail-closed workflow reader) |

Different runtimes in one request: `relation_not_satisfied`. Equal values: `relation_not_satisfied` (listed in the audit trail). The INFERRED text names the declaration's source (documentation, package.json engines.node, .nvmrc, pyproject.toml requires-python) and keeps the existing Node documentation wording byte-identical.

Python CI value: quoted `'3.11'`, `"3.11.4"`, or unquoted `3.11` / `3.11.4`. Unquoted `3.10` (a YAML float, 3.1) is refused. `3.x`, lists, `${{ }}`, `pypy*`, `>=` are refused.

### Analysis
`AnalysisInput` gains optional `pythonManifests: { requirementsText, pyprojectText }` (verified records only) — used only to choose subjects. Subjects are the union of npm and normalized Python names. Python candidates are loose `import`/`from` lines (including indented ones, which the gate rejects and the audit trail lists). Declaration candidates: Markdown lines mentioning Node or Python, `package.json` lines containing `"node"`, `.nvmrc`/`.node-version` line 1, `pyproject.toml` `requires-python` lines. CI candidates: `node-version` and `python-version` lines. Pairs are formed only within the same runtime. Recovery step titles say Node.js or Python, from the citation's own excerpt.

`ANALYZER_VERSION` becomes `analysis/3`.

## API (`apps/api`)

- `select-files.ts`: stage 1 adds `requirements.txt`, `pyproject.toml` (rank 1, kind `manifest`, rule `root Python manifest`). New `selectPythonSources(entries, taken, limits, slots)` (rank 10, rule `root Python source convention`) runs after the Node stage 2 and only when a root Python manifest is in the tree.
- `collect.ts`: runs the Python stage; `manifestsOutsideScope` skips root Python manifests; `SCOPE_BOUNDARY` names root Python; the no-root-package.json note says only the Node entry-point stage did not apply when a Python manifest exists. `COLLECTOR_VERSION` `ingest/4`.
- `store.ts`: `DOMAIN_KINDS` adds `manifest`, `runtime_pin`.
- `findings.ts`: passes verified Python manifest texts; the "no source files" note also covers a valid Python manifest.

## Web (`apps/web`)

- `src/dossier.ts`: pure functions `buildDossier(input)` → Markdown, `buildAuditJson(input)` → object, `buildRepairBrief(input)` → text. Input: `{ view, findings, history | null, records | null }`. Formatting only; statuses, texts, citations and steps are copied verbatim.
- `Collection.tsx`: history is loaded once in `Collection` and passed to the summary strip and the exporter. An `ExportActions` toolbar in the hero: two download buttons (Blob + object URL + temporary anchor, file names from the collection ID) and a copy button (`navigator.clipboard.writeText`) with an `aria-live` status message. Disabled until findings are loaded.
- `Findings.tsx`: the `<details>` list becomes a "Gate audit trail" table-like list (`ol` of cards on small screens): kind, subject, code pills, source link, reason and detail.
- `model.ts`: the Analysis scope and Findings unknowns mention root Python.
- `FindingCards.tsx`: `runtime_mismatch` label becomes "Runtime (Node.js or Python)".

## MCP (`apps/mcp`)

No logic change. Tool descriptions mention Python runtimes. Tests check that Python findings pass through verbatim.

## Mutation checks

`scripts/mutation-history-gate.mjs` gains mutations for: Python indentation guard, Python string/docstring scanner, Python relative-import guard, normalization equality, unquoted-float refusal, setup-python step check, engines range refusal, engines single-object check, .nvmrc single-line check, requires-python `[project]` table check, and cross-runtime refusal. The script also runs the new domain test file.
