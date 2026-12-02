# REVENANT: Devpost submission draft (Kiroween 2026)

Prepared November 29, 2026; updated December 2, 2026. **Draft, not submitted.** Every statement below is backed by a file in this repository; the source is named in brackets. The official rules have not been read yet (`docs/submission-checklist.md` O1), so the required fields may differ. Nothing is deployed: the live URL and the video link are placeholders until the owner approves hosting and publishing.

## Tagline

Bring dead software back to life. Never resurrect a lie.

## Category: Resurrection

### The problem

Abandoned JavaScript projects stop building when the platform moves on, and the people who pick them up get confident answers with no evidence behind them: "it worked at v1.2", "they chose this compiler because…", "just bump Node". REVENANT answers those questions only from records it has stored and checked, and says plainly when the records do not answer them.

### The obsolete workflow

The example REVENANT is built around is a Node.js asset pipeline on a retired compiler.
- `node-sass` 9.0.0 publishes no prebuilt binding for Node 24, so installing it there needs Python, make, g++ and Node headers, and took about 4 minutes on 2 CPUs [`docs/demo-feasibility.md`].
- The real candidate, `sass/node-sass-middleware` (archived on GitHub), was tested honestly first. With that toolchain, the unmodified repository installed and passed all 33 of its tests on Node 24.22.3 in two offline containers. **So it is not broken, and REVENANT does not claim it is** [`docs/demo-feasibility.md`, decision: no-go].
- The verified repair therefore uses a labelled **SYNTHETIC fixture**, `revival-sass-demo`. It was written for the demo and is broken on purpose: its build calls `util.isString`, which fails on Node 24 with `TypeError: util.isString is not a function`. Its README says "Requires Node.js 20" [`fixtures/revival-sass-demo/`, `fixtures/revival-sass-demo.repair.patch`].

### What REVENANT does

1. **Read-only, bounded import** of a public GitHub repository: GET requests only, at most 45 per import, every response schema-validated. It pins the default-branch head and stores up to 100 commits, tags, releases and up to 30 selected files (100 KiB each), each with its digest. Personal fields (emails, logins, avatars, bodies) are never stored [`apps/api/src/github/`, `apps/api/src/ingest/`].
2. **An evidence gate** in `packages/domain` is the only place claims are made. The caller (an analyzer, or in future a model) may propose only a claim kind and server-issued evidence IDs, and never quotes, URLs, SHAs or line numbers. The gate re-reads the cited bytes, checks the repository, revision, digest, span and context, and returns one of:
   - **STATED**: the cited record says this (for example "`middleware.js` line 3 imports `node-sass`");
   - **INFERRED**: an interpretation with what it establishes, what it does not, and what would weaken it;
   - **NO EVIDENCE**: the question was asked, and the result lists what was searched and the coverage;
   - or a rejection with error codes, which is never published.

   It fails closed: a shadowed `require`, a runtime string inside an HTML comment or a YAML `run: |` block, or a tampered record is rejected, not published [`packages/domain/src/evidence-gate.ts`, `.kiro/specs/findings/tasks.md`].
3. **History archaeology (milestone 2)**:
   - one page of push workflow runs on the default branch, job details of up to 8 candidate runs, one page of pull requests and one page of issues;
   - a first-parent timeline, ordered by ancestry, never by date;
   - **last known good**, STATED only "within the scanned history": the nearest first-parent commit whose push run and every job of it succeeded, with no contradicting run. Otherwise it is NO EVIDENCE that names the scanned range, the runs examined and the reason each was rejected;
   - a second drift rule: the documented adapter against the imported one, for Sass compilers and SQL drivers (INFERRED).
   [`.kiro/specs/history-and-baseline/`]
3a. **Root Python and declared runtimes** (December 1): root `requirements.txt`, `pyproject.toml` and top-level `.py` modules are collected and checked by the same gate. A Python import is STATED only when it is a column-0 statement outside any string, docstring, bracket or continuation; indented (`try:`, `if`, function) imports are refused and listed in the audit trail. Runtime drift (INFERRED) now also compares `package.json` `engines.node`, `.nvmrc`, `.node-version` and `pyproject.toml` `requires-python` with the CI setup action, for single pinned versions only. 15 new mutations of these guards were each caught by the tests (38/38 in total).

   [`.kiro/specs/dossier-and-python-gate/`, `scripts/mutation-history-gate.mjs`]
4. **A controlled repair** of the SYNTHETIC fixture. The before and after checks run in offline, non-root containers on a pinned `node:24.22.3-bookworm` image. The gate publishes the measured failure as STATED, citing the log lines and the source line. The reviewed patch is applied to a clean copy and the same checks pass. The verdict `restored` is given only when every required check ran and passed and the execution identities (image, fixture digest, cache digest, commands) were confirmed equal. A receipt with SHA-256 digests is produced [`apps/api/src/runner/`, `packages/domain/src/verification.ts`].
4a. **Evidence exports** on every collection page, built in the browser from the validated API responses: an Evidence Dossier (Markdown), an Audit JSON (the responses unchanged) and a Kiro Repair Brief copied to the clipboard, which carries only gate-published citations, last known good, drift and the Not known list.
5. **An MCP server** with seven read-only tools, so Kiro (or any MCP client) gets the same gate output as the web UI. `verify_repair` re-checks a stored verification: receipt hash, every retained log's hash, records against the receipt, the recomputed identities and the re-derived verdict. It never starts a run [`apps/mcp/`].

### What it found on the real repository

Recorded capture of `sass/node-sass-middleware`, pinned `f6c19edc966b73805c16755aabd201eef4fcc377`, as returned through Kiro's MCP tools on November 29 [`docs/build-log.md` session 22]:
- **STATED** `module_import`: `middleware.js` line 3, `var sass = require('node-sass'),` (https://github.com/sass/node-sass-middleware/blob/f6c19edc966b73805c16755aabd201eef4fcc377/middleware.js#L3).
- **NO EVIDENCE** for why `node-sass` was chosen: 4 records searched, 0 decision records.
- **NO EVIDENCE** for last known good: 38 first-parent commits scanned, stopped at the edge of the collected window, and GitHub listed 0 push runs.
- No drift finding. The tool notes this is not proof that no drift exists.

Live read-only import of `sagorbro005/Chat-with-PDF` on December 2 (`col_d3ee6940d366d96534273a2d`, pinned `f34dd2088e29179d247cd6f607b39dec426d8ed9`, 12 requests): 11 **STATED** Python imports (`app.py` line 3 `import streamlit as st`; `logic.py` lines 4 to 13), each checked by hand against GitHub; `from dotenv import load_dotenv` was not matched to `python-dotenv` (a stated false negative); **NO EVIDENCE** for each imported dependency's rationale; no runtime pair to compare. [`docs/build-log.md` session 34]

### Verified repair (SYNTHETIC fixture)

The latest verification, `ver_ac5422e22286ef7b576a5e73`, ran on November 29 during the acceptance check. It took 19 s and gave `restored`. Its 7/7 retained logs matched their SHA-256 in the browser, and the receipt (version 3, `synthetic: true`) recomputed. Earlier, `ver_1482e449cc33e2202fa76265` was re-checked from Kiro with `verify_repair`: status `validated`, 7/7 checks [`docs/STATUS.md`, `docs/build-log.md` sessions 22 and 23]. Negative controls (unpatched) gave `still_failing` [`docs/STATUS.md`].

### Limits, stated plainly

- Imported repositories get static analysis only. No imported code is installed, built or run, and REVENANT never says an imported project is broken or fixed.
- The only verified repair is the SYNTHETIC fixture's.
- Collections are bounded and marked never suitable for repair.
- Last known good is what GitHub recorded for a run, within bounded coverage. REVENANT does not run historical revisions.
- Drift compares records at the pinned commit only.
- The demo runner is a local controller on Docker Desktop, not a hosted worker. **It is not deployed.**
- Accessibility was checked by script (keyboard-only Tab cycles, headings, accessible names, computed contrast, 360 px); no screen reader was used.

## How Kiro was used

| Kiro feature | What happened | Record |
|---|---|---|
| Custom agent (Kiro CLI 3.5.0) | `.kiro/agents/evidence-engineer.json`, with read and write rules limited to the evidence spec and `packages/domain`. With the prompt in `.kiro/prompts/evidence-gate.md`, Kiro CLI generated the first evidence gate spec, implementation and tests: 38/38 on Node 22.23.2 and 24.22.3. Codex prepared the prompt and ran the tests independently. | `docs/build-log.md` session 1 (recorded, not reproducible: no transcripts) |
| Specs | One spec per milestone, each with requirements, design and tasks: evidence gate, ingestion foundation, demo feasibility, web interface, findings, controlled repair, MCP server, history and baseline. Each `tasks.md` records the test results with runtime versions. Milestone 2 stopped for owner review, with 7 open decisions, before any code. | `.kiro/specs/*/` |
| Steering | Four always-included files. `revenant-rules.md`: evidence and execution-safety rules, for example never run imported code on the host and never publish or spend without approval. `tech-and-structure.md`: the stack and commands. `workflow.md`: the milestone loop and records. `revenant-mcp.md`: how to report MCP results (keep the labels, cite as given, call the demo SYNTHETIC). | `.kiro/steering/` |
| Hooks | `domain-tests-on-save` (PostFileSave on `packages/domain/`) runs the gate's tests. Its log (`data/hooks/domain-tests.log`, git-ignored) shows **15 runs triggered by Kiro on agent file saves** on November 29: 9 in session 19 (8 exit 1 while new properties failed, then exit 0) and 6 during milestone 2 (one exit 1). Each carries Kiro's event fields `cwd`, `file_path`, `hook_event_name=PostFileSave`, `session_id`. A 16th line is a manual run. Edits made through shell commands do not fire it. `readiness-before-task` (PreTaskExec) has **not been confirmed firing from Kiro**: its log has one `PreTaskExec` line, but that log keeps no Kiro session data and the line falls in the period when the hook's stdin handling was being tested by hand, so it is not counted. | `.kiro/hooks/`, `docs/build-log.md` sessions 19 and 23 |
| MCP | On November 29 Kiro itself called all seven `revenant` tools through its MCP interface, against the local API. The results quoted above come from those calls. | `docs/build-log.md` session 22, `.kiro/specs/mcp-server/tasks.md` task 9 |
| Property-based tests | fast-check 4.11.0, 15 properties (11 from build-log session 19, 4 added in milestone 2): nothing published without a resolvable, digest-verified, in-scope record; NO EVIDENCE never becomes STATED; `restored` only with every check passing and confirmed identities; idempotent re-import (now including runs, PRs and issues); commit order independent of dates; first-parent chain independent of input order; last known good never STATED unless an independent oracle agrees. The gate, verdict and last-known-good properties assert that their generators actually reach the published, restored or STATED path. | `packages/domain/test/properties.test.ts`, `history*.test.ts`, `apps/api/test/properties.test.ts` |
| Mutation checks | Run after each milestone: for example 23/23 for the milestone 2 gate rules and the fixes after the independent review (`scripts/mutation-history-gate.mjs`), 22/8/12 failing tests for the three gate context rules, 6/6 for `verify_repair` reconciliation. | `docs/STATUS.md`, build-log sessions 9, 15, 21 |

### Real regressions and decisions found along the way

- **The planned real resurrection was refuted by evidence.** `sass/node-sass-middleware` passed unmodified on Node 24. Under the stop rule, no failure was introduced into it; the demo moved to a labelled SYNTHETIC fixture [session 5].
- **Two gate probes produced unsupported findings** (a shadowed `require`; runtime text inside an HTML comment and a YAML block). Three fail-closed context rules were added, and the first fix itself wrongly rejected a valid import in the real `middleware.js` [session 9].
- **`verdictFor` returned `restored` for inconsistent evidence**: an empty baseline, `Number('')` read as exit code 0, and receipts hashing logs that had been deleted. All three were reproduced before the fix [session 11]. A later review found `restored` was possible with no identity evidence at all [session 13].
- **`verify_repair` accepted an edited image ID** in a stored record. It now reconciles every record with the hashed receipt [session 15].
- **The cleanup sweep could delete another controller's active work.** Fixed with a per-directory ownership lock and labelled sweeps [session 18].
- **Vacuous property tests**: the first gate fuzz never reached a published claim, and the first last-known-good generator reached STATED once in 1,500 runs. Non-vacuity assertions caught both [sessions 19 and 21].
- **An independent review found five gate bugs** in the new adapter and last-known-good rules (for example, "We migrated the build to sass" did not block an adapter inference, and a run blocked by another record's integrity failure was labelled `contradictory_run`). All were reproduced as failing tests first, then fixed [sessions 24 and 27].
- **A real third-party repository exposed a false omission**: `sagorbro005/prompt-lab` has no root `package.json`, but the collection listed one as omitted. Fixed, and the report now says plainly that nested packages and other ecosystems are not analyzed [sessions 26 and 27].
- **An owner schema decision**: a CI run record is not a Git blob, so it is never stored with a fake `git_blob_sha`. It has its own table [session 21].

## Judges' walkthrough

**Live URL: not deployed yet** (needs owner approval for hosting). Until then, run it locally.

Setup (Node 22.18 or newer; Docker Desktop only for the demo):

```sh
npm ci --ignore-scripts
docker pull node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496   # demo only
npm run revenant -- import --recorded node-sass-middleware-m2   # offline, no GitHub quota
npm run start                                                  # http://127.0.0.1:4180
npm run readiness                                              # optional: says what is missing
```

What to click:
1. **Home** says imports are "Static investigation only: imported repository code is never executed or automatically repaired." It lists stored collections with their data origin ("Recorded capture (replayed)" for the offline capture). The import form accepts any public GitHub URL. That makes real read-only requests: about 15 per import, and 60 per hour without a token.
2. **Open the `sass/node-sass-middleware` collection.** Check:
   - the pinned SHA, nine coverage rows, "Repair input: No", and the **Not known** list;
   - **Last known good**: NO EVIDENCE, with the scanned chain (38 commits) and 0 runs;
   - **Drift**: no finding, and it says that is not proof;
   - **Other findings**: STATED import (click `middleware.js line 3` to open the exact line, with integrity "Verified" and a GitHub permalink) and NO EVIDENCE for the rationale;
   - **Gate audit trail** (requests the gate refused, with code pills and source links);
   - the hero buttons **Export Evidence Dossier (Markdown)**, **Export Audit JSON** and **Copy Kiro Repair Brief**;
   - **Recovery steps**, all proposals.
3. **Project history**: the first-parent chain, newest first. Parent links move focus to that commit, older parents say "outside the collected window", tags are milestones, and merged pull requests are linked. "Skip project history" jumps past it.
4. **Try a sample repair** (top navigation, route `/demo`): labelled **SYNTHETIC FIXTURE** throughout, with the explanation "This example was intentionally broken. REVENANT runs it before and after a prepared fix."
   - Click **Run sample repair** (about 20 s with a warm cache).
   - You see the before run failing at `build` with `TypeError: util.isString is not a function`, and the gate's STATED observation citing the log lines and `scripts/build-theme.js` line 9. Then the patch and its digest, the after run passing install, build, test and the CSS oracle, the theme swatch, the verdict and the receipt download.
5. **Kiro (optional)**: configure `apps/mcp/kiro-mcp.json` as described in the README, then ask Kiro to call `list_projects` and `get_revival_report`.

What is real and what is synthetic:
- Real: the GitHub data (recorded captures and live imports), the gate's analysis of it, and the container runs.
- **SYNTHETIC**: the `revival-sass-demo` fixture and its failure. REVENANT did not discover it.
- **Not done for imported repositories**: install, build, test or repair.

## Video: 2:45 script and shot list (nothing recorded yet)

| Time | Shot | Narration (draft) |
|---|---|---|
| 0:00–0:15 | README header, then the Home page | "Old projects die when the platform moves on. Whoever picks them up gets confident answers with no evidence. REVENANT only says what stored records support." |
| 0:15–0:35 | Home: the stored `sass/node-sass-middleware` collection, origin label; open it | "This is a real, archived GitHub project, imported read-only and pinned to one commit. Here is what was collected, and what is not known." |
| 0:35–1:05 | Last known good (NO EVIDENCE, 38 commits, 0 runs), Drift, then click the STATED `middleware.js line 3` citation into the source view | "Every result has a label. STATED: line 3 really imports node-sass, and here is the line. NO EVIDENCE: there is no record of why. No CI run proves an earlier commit worked, and REVENANT will not guess one." |
| 1:05–1:20 | Project history timeline: Tab to a parent link, Enter, then the skip link | "History follows first-parent ancestry, not dates, and it works from the keyboard." |
| 1:20–1:30 | `docs/demo-feasibility.md` result row | "We tried to break this real project on Node 24. It passed. So the repair demo uses a labelled synthetic fixture." |
| 1:30–2:05 | "Try a sample repair" (`/demo`): SYNTHETIC label and its plain explanation, Run sample repair, before failure with the STATED observation, patch and digest, after pass, theme swatch, RESTORED verdict, receipt | "Broken on purpose: util.isString is gone on Node 24. Offline, non-root containers on a pinned image. Restored only when every check passed and the environment matched." |
| 2:05–2:30 | Kiro IDE: the MCP servers panel with `revenant`, then chat calling `get_last_known_good_state` and `verify_repair` | "Kiro calls the same gate through MCP. verify_repair re-hashes the receipt and logs and re-derives the verdict. It never runs anything." |
| 2:30–2:45 | `.kiro/specs/`, `.kiro/steering/`, `.kiro/hooks/` in the explorer, then the limits list | "Built spec by spec in Kiro, with steering rules and hooks. Static analysis only for real projects; the only verified repair is synthetic, and it says so." |

Recording notes: replay `node-sass-middleware-m2` before recording, so no GitHub quota is used. Start Docker Desktop and warm the cache with one demo run. Keep the SYNTHETIC label visible whenever the demo is on screen.
