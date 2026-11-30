# Submission checklist (Kiroween 2026)

Status as of November 30, 2026, at the code freeze (build log session 29; 647 tests). Sources: the blueprint's submission table (`REVENANT-Kiroween-2026-Plan.md` section 1) and the current repository state. **The official rules have not been read**: https://kiroween.devpost.com/rules returned HTTP 403 to the fetch tool. Every item below must be re-checked against them. Nothing here claims eligibility or compliance.

Dates are Dhaka time, from the blueprint and not re-checked on Devpost:
- Kiro credit request deadline: **December 2, 2:00 a.m.**
- Internal submission target: **December 4, 8:00 p.m.**
- Submissions close: **December 5, 4:00 a.m.**

## Owner decisions and actions

| # | Item | State |
|---|---|---|
| O1 | Paste or otherwise provide the official rules text, so each item can be checked | open |
| O2 | Eligibility. The local history starts at `835baa7` (November 22, 2026), after the window opened on October 30. Earlier Kiro CLI and Codex work is known only from workspace records (`docs/build-log.md` session 1). Confirm that no REVENANT work predates the window, or resolve it with the organizers in writing. | open |
| O3 | Request Kiro credits before December 2, 2:00 a.m., if wanted | open |
| O4 | License: MIT. The root `LICENSE` has the standard MIT text, Copyright (c) 2026 Shahadat Sagor; the holder was confirmed by the owner on November 29. Still to check: that GitHub detects it as MIT once the repository is public (needs O5), and the owner's confirmation that they own all the code. | done locally |
| O5 | Approve creating the public GitHub repository and pushing | open |
| O6 | Approve hosting spend (`docs/deployment-plan.md`, option A, about $56 through January) and the hostname | open |
| O7 | Approve a read-only fine-grained GitHub token for the server | open |
| O8 | Record and publish the demo video on public YouTube | open |
| O9 | Submit on Devpost, and confirm the entry shows as submitted | open |

## Deliverables

| # | Requirement (blueprint) | State |
|---|---|---|
| D1 | Working HTTPS app with a one-click fixture | Works locally (`npm start`). The local deployment safeguards and the `deploy/` files are ready. **Not deployed:** this needs O6 and O7, then the limit probes on the host. |
| D2 | Public open-source repository with all source and setup instructions; `.kiro/` included in an anonymous clone | Local only. `.kiro/` is tracked (specs, steering, agent, prompt). `.kiro/settings/` is not tracked and holds machine-specific paths. Root MIT `LICENSE` added (O4). **Audit done November 29** (`docs/STATUS.md`, release-preparation gate): no real secrets in 407 tracked files (only test canaries); no host paths; no databases, caches or logs tracked; `data/` ignored; `.kiro/agents`, `hooks`, `prompts`, `specs` and `steering` and the root `LICENSE` are tracked; `.kiro/settings/` untracked. Both capture attributions checked; the stale "not collected" line in `node-sass-middleware-m2/ATTRIBUTION.md` was fixed. Still to do at push time: a final `git status` so `.kiro/settings/` is not staged, and an anonymous-clone check once the repository exists (needs O5). Commit history carries the author identity `sagorbro005 <sagorbro005@gmail.com>`; the owner should confirm that is fine to publish. |
| D3 | Category Resurrection, with a description of the obsolete workflow, maintainer problem, execution scope and verified recovery | **Drafted** in `docs/devpost-submission.md`. It says the verified repair is a SYNTHETIC fixture and that `sass/node-sass-middleware` passed unmodified on Node 24. To re-check against the official rules (O1). |
| D4 | Demo video, about 2:45, public YouTube | Not made. **Script and shot list drafted** in `docs/devpost-submission.md`. Recording and publishing need O8. |
| D5 | How Kiro was used (specs, steering, hooks, MCP, property-based tests), with real decisions and regressions | **Drafted** in `docs/devpost-submission.md` ("How Kiro was used"), from `docs/build-log.md` and `.kiro/specs/`.<br>- **Hooks: two exist** (`.kiro/hooks/`). `domain-tests-on-save` really fired in Kiro 9 times on agent saves under `packages/domain/`; each run is logged with Kiro's own event data (build log session 19). `readiness-before-task` (PreTaskExec) has **not yet been observed firing**, because no spec task has run since it was created. Its command was only run by hand. It used to hang when stdin stayed open; that was fixed on November 29, and `npm run readiness` now exits 0 in about 2 s with stdin held open.<br>- **Property-based tests: built** with fast-check 4.11.0: 11 properties covering the five core invariants, and 11 mutation checks.<br>- MCP: **Kiro itself called all 7 tools on November 29** (`.kiro/specs/mcp-server/tasks.md` task 9, `docs/build-log.md` session 22), including `get_last_known_good_state` and `check_project_drift` with the gate's real results, and `verify_repair` (SYNTHETIC fixture, validated, 7/7).<br>- Specs: milestone 2 went from spec (owner review and 7 decisions) to implementation in `.kiro/specs/history-and-baseline/`, with 15/15 mutation checks of the new gate rules (`scripts/mutation-history-gate.mjs`). |
| D6 | Judges' instructions: URL, what to click, what is synthetic, limits | **Drafted** in `docs/devpost-submission.md` for a local run. The live URL is a placeholder until D1. |
| D7 | Frozen release tag and judging deployment | Not done |
| D8 | Devpost draft saved early | Not done |

## Before the final tag

- Start Docker Desktop and re-run `node scripts/accept-web.mjs --skip-import` with the demo: on November 30 it could not run (Docker stopped).
- Restart the server on 4180 (`npm run start`) and restart the revenant MCP server in Kiro, so both serve the frozen code.
- Owner decision: should last known good prefer test workflows over scans such as CodeQL? See STATUS, known limitations.
- Optionally re-import `sagorbro005/prompt-lab` when the rate limit allows, to show fix B on a live collection (stored collections are immutable).

## Gaps against the blueprint's judging notes (optional, owner's choice)

- "A hook running its test": done. `.kiro/hooks/domain-tests-on-save.json` runs `npm test --prefix packages/domain` after agent saves under `packages/domain/`. Observed firing in Kiro on November 29 (log `data/hooks/domain-tests.log`, git-ignored). Kiro documents that manual editor saves do not trigger file hooks; only agent edits do.
- "Kiro calling the actual MCP server": done November 29 (build log session 22). Still to do for the video: record it on screen.
- Property-based tests (`fast-check`): done (`packages/domain/test/properties.test.ts`, `apps/api/test/properties.test.ts`).

## Video storyboard (about 2:45; nothing recorded)

1. 0:00. The problem: abandoned repositories, and why "it builds" claims need evidence.
2. 0:20. Live import of a real repository. Collection page: pinned SHA, coverage, "Not known".
3. 0:45. Findings: Last known good (for the recorded repository, a bounded NO EVIDENCE: GitHub listed no runs), Drift, then the STATED import (click the source line) and NO EVIDENCE for the rationale. Note what the gate refused to publish. The project history timeline and its skip link.
4. 1:15. Controlled demo, labelled SYNTHETIC: Run verification. The before-run fails (`util.isString is not a function`), with the gate's observed failure citing the log and line 9.
5. 1:45. The patch and its digest. The after-run passes on the same Node 24.22.3 image. Theme swatch. The verdict and the receipt, with the confirmed identities listed.
6. 2:10. Kiro: a real MCP call (`get_revival_report`, then `verify_repair` showing its checks).
7. 2:35. Limits: what is synthetic, what is not built.

## Final-day order

Rules check (O1), then the tag (D7), then the deployment acceptance run (D1), then the description and judges' notes (D3, D6), then the video (D4), then submit (O9) before December 4, 8:00 p.m. Dhaka time.
