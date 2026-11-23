# Deliverable C: tasks and results

Status: **done locally, November 23, 2026.** Not pushed or published.

## As built

- **Fixture** `fixtures/revival-sass-demo/` (SYNTHETIC; labelled in its README and `package.json`).
  - The break is that `scripts/build-theme.js` line 9 calls `util.isString`. In the pinned images that function exists on Node 20.20.2 and is `undefined` on Node 24.22.3 (checked offline in both images).
  - The README declares Node.js 20, and the CI workflow sets `node-version: 24`.
  - Sass 1.108.2 is pinned exactly.
  - The lockfile was resolved once in an acquisition container (scripts disabled) and is committed. Its record is `fixtures/revival-sass-demo.lock-resolution.txt`: npm 11.19.1, Node 24.22.3, registry.npmjs.org, 2026-11-23T08:00:44Z, SHA-256 `e73f1d82…`.
- **Patch** `fixtures/revival-sass-demo.repair.patch` (SHA-256 `10cb0be1…c540b`). It changes line 9 to `typeof name !== 'string'` and README line 7 to Node.js 24. It was generated with `git diff` from a patched copy.
- **Runner** `apps/api/src/runner/`:
  - The isolation policy is in `docker-args.ts`, derived from the milestone 1.5 version, which stays frozen.
  - `runner.ts` is the container controller.
  - `demo.ts` is the demo service: cache provisioning, before-run, `observed_failure` through the gate, after-run, verdict and receipt.
  - The harness is `apps/api/runner-harness/`: `demo.sh`, the CSS oracle, and the normalizer copied unchanged from milestone 1.5.
- **Gate** (shared): the new claim kind `observed_failure` (STATED, origin `measured_run`), the source kind `run_log`, and `url: null` for subjects without a GitHub copy.
  - The claim needs a controller-written run-log header (run ID, step, exit code, app root), an error line followed by its first stack frame, and a cited source line.
  - The frame's path and line must equal that source line, and the source line must call the function the error names.
  - `verdictFor()` encodes FC-6.
- **API:**
  - `GET /api/demo`
  - `GET /api/demo/files?path=` (fixture files only)
  - `POST /api/demo/verifications` (single-flight; 503 if the runner is unavailable)
  - `GET /api/demo/verifications/:id`
  - `GET /api/demo/verifications/:id/receipt` (download)
  - `GET /api/demo/verifications/:id/logs/:runId/:step` (retained log bytes; added in task 10)
- **UI** `/demo` shows:
  - the synthetic label;
  - the fixture files, which open at exact lines;
  - the gate findings;
  - **Run verification**, with phase progress;
  - the before-run, with its failure log and gate observation;
  - the patch preview with its digest;
  - the after-run;
  - a theme selector with an oracle-confirmed swatch;
  - the verdict and a receipt link.

## Tasks

- [x] 1. Confirm the planned break in the pinned images before writing the fixture (`util.isString`: function on 20.20.2, undefined on 24.22.3).
- [x] 2. Fixture, lockfile resolved in a container, minimal patch.
- [x] 3. Runner controller, harness, oracle, isolation policy with tests (3 tests).
- [x] 4. Gate: `observed_failure` and `verdictFor` (11 domain tests, including tampered logs, wrong frames, wrong snapshot, exit 0, missing header, non-calling source line, and skipped required checks).
- [x] 5. Demo service and API (8 API tests with a scripted fake runner, labelled test-only).
- [x] 6. Demo UI (8 UI tests) and 4 new smoke checks.
- [x] 7. Real runs (results below), a real negative control, and a real end-to-end run through the HTTP server, rendered in headless Edge.

## Real verification results (Docker Desktop 29.9.2, WSL2; image `node@sha256:9d2667…7496`)

| Verification | Before (unmodified) | After (patched) | Verdict | Cache |
|---|---|---|---|---|
| `ver_a98e0294cd1a2a148cef7a66` | `run_60b5…` build exit 1 | `run_6dab…` patch, install, build, test, oracle all 0 | restored | acquired (`run_7782…`) |
| `ver_e8c848202b260154b894af05` (through the HTTP server) | `run_522b…` build exit 1 | `run_9539…` all 0 | restored | reused |
| `ver_760aaef8fa310e373d9e24b7` | `run_891c…` build exit 1 | `run_d372…` all 0 | restored | reused |
| `ver_f9963c7542d9a7d8b4f6a6cd` | `run_731e…` build exit 1 | `run_a77e…` all 0 | restored | reused |
| `ver_e4417d656aea4016cae681f5` | `run_5a33…` build exit 1 | `run_daae…` all 0 | restored | reused |
| `ver_25cc0aa562077eb59cbcc7f7` **negative control** (README-only patch) | `run_8bb8…` build exit 1 | `run_e843…` build exit 1 | **still_failing** | separate data dir |

- The before-run failure is identical in every run: `TypeError: util.isString is not a function`, first frame `/home/node/app/scripts/build-theme.js:9:13`.
- The gate published `observed_failure` as STATED, citing the run log (lines 14–15 of the controller-written record) and `scripts/build-theme.js` line 9.
- Each container recorded its own isolation: Node v24.22.3, uid 1000, only `lo`, `CapEff=0`, `NoNewPrivs=1`, 2 GiB memory, 512 processes, 2 CPUs.
- No containers or volumes were left behind.
- Verification records are in `data/runner/verifications/` (git-ignored). Each holds its receipt and receipt SHA-256.
- **Superseded:** these records are format 1. Their receipts hash full logs that were not kept. Since task 10 the app no longer serves them. Their check results do pass the new consistency rules.

## Automated checks (November 23, 2026)

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| domain | 121/121 | 121/121 |
| contracts | 55/55 | 55/55 |
| api | 136/136 | 136/136 |
| web | 35/35 | 35/35 |
| typecheck | 0 diagnostics | not run |
| smoke (Edge 157) | 20/20 | not run |

## Verification-integrity fixes after review (November 23, 2026)

An independent review of `e423bbe` reproduced the results above. It then found that the verdict and the artifact parser could be fooled, and that the receipt advertised digests of log bytes the app had deleted. All were reproduced before fixing (the three verdict cases returned `restored`; `Number('')` is `0`).

- [x] 8. **`verdictFor` fails closed** (`packages/domain/src/verification.ts`).
  - `summaryProblems()` rejects: unknown outcomes or checks; non-integer or out-of-range exit codes; duplicate results; results out of the required order or after a failure; a passed run without exactly one exit code 0 per required check; a failed run whose named check is unknown, unrecorded, not last, or recorded with exit code 0; a failed check named by a passed or setup-failed run.
  - Any problem on either side gives `integrity_violation`.
  - `compareIdentity()` compares only what both runs recorded: the image ID from `docker inspect`, the fixture and npm cache digests computed in the container, and each check's logged command line. A difference gives `setup_failure`. The restored explanation names what was compared and what was not. It no longer claims "same image, inputs and commands".
- [x] 9. **The artifact parser fails closed** (`parseRunArtifacts` in `runner.ts`).
  - Every step needs a non-empty, well-formed `.exit` (plain integer 0 to 255), `.seconds`, `.bytes`, `.log.sha256` and `.log`. Step names must be unique and allowed for the mode, and the ORDER file must be complete.
  - The status must be one the mode can report, and the reason must be present.
  - Status, reason and steps must agree.
  - A wall-time kill, exit 137, a missing or nonzero `docker run` exit, or a failed `docker cp` is a setup failure even when the artifacts say passed.
  - A patched run must start with its patch step, and an unpatched run must not have one.
- [x] 10. **Log retention.**
  - The harness now hashes the retained bytes (the first 262,144 bytes), not the full log, and records the original size. The host re-hashes them when parsing.
  - The demo stores them under `logs/<verification>/<run>/<step>.log`.
  - Each step records `{sha256, bytes, originalBytes, truncated, capBytes, path}`. Capped logs are labelled CAPPED in the UI and the receipt.
  - `GET /api/demo/verifications/:id/logs/:runId/:step` serves the stored bytes and re-hashes them on every read. If they no longer match, it answers 500 `log_integrity_failed`.
  - The UI tail is display only. The `observed_failure` record is built from the retained bytes.
  - The receipt is now version 2, with `logRetention` and `identityComparison`. Verification records are now format 2. Format 1 records (whose log bytes were not kept) are no longer listed or served.
- [x] 11. **Regression tests.**
  - Domain: 7 tests, including the three review repros.
  - Parser: 17 tests that write real artifact files to disk, with no mocked runner.
  - API: 5 tests (retained bytes, capped label, tamper and removal, identity, format 1).
  - UI: 1 test.
- [x] 12. **Mutation checks.** Each reverted fix makes tests fail:
  - Ignoring summary problems: 4 tests fail.
  - Reading an empty `.exit` as `Number('')`: 2.
  - Skipping the retained-bytes digest check: 1.
  - Ignoring a failed `docker cp`: 1.
  - Accepting duplicate steps: 1.
  - Serving logs without re-hashing: 1.
  - Skipping the identity comparison: 1.

Real runs with the changed harness (Docker Desktop 29.9.2):

| Verification | Before | After | Verdict |
|---|---|---|---|
| `ver_8457e4f61ceaa1add658e3e3` | `run_13f6…` build exit 1 | `run_ee15…` patch, install, build, test, oracle all 0 | restored |
| `ver_61a84fcd9f0c9f165ca8794a` negative control | `run_e0c8…` build exit 1 | `run_1d66…` build exit 1 | still_failing |

For `ver_8457…`:
- All 7 retained logs re-hash to their advertised digests (none capped). The receipt SHA-256 matches.
- The controller compared these and found them equal: the image ID (`sha256:9d2667…7496` for both runs), the fixture digest, the npm cache digest, and the install and build commands.
- Not compared: the test and oracle commands, because the before-run stopped at build.

Automated checks after the fixes:

| Check | Node 22.23.2 | Node 24.22.3 |
|---|---|---|
| domain | 128/128 | 128/128 |
| contracts | 55/55 | 55/55 |
| api | 158/158 | 158/158 |
| web | 36/36 | 36/36 (vitest) |
| typecheck | 0 diagnostics | not run |
| `npm run build:web` | builds | not run |
| smoke (Edge) | 20/20 | not run |

## Identity evidence is required (review of `c372e6c`, November 23, 2026)

The review found that `verdictFor` returned `restored` when `compareIdentity` listed every identity as "not compared", and also when no comparison was passed at all. Both cases were reproduced before fixing.

- [x] 13. **Shared policy** (`packages/domain/src/verification.ts`).
  - `compareIdentity(before, after, profile)` takes an `ExecutionProfile`: the expected image ID, fixture digest, npm cache digest and the command of every required check.
  - The image ID (`sha256:` + 64 hex), fixture digest and cache digest (64 hex) must be present and well formed for both runs and the profile. They must be equal to each other and to the profile.
  - Every required check a run executed must have a recorded command equal to the profile's. A check the unmodified run did not reach after its failure is listed under `notReached`, which is not missing evidence.
  - `verdictFor` now requires a comparison for both `restored` and `still_failing`. Missing, malformed, differing, unexpected or unconfirmed identity gives `setup_failure`, with the reason.
- [x] 14. **Controller.**
  - The expected image ID is resolved from the pinned digest (`pinnedImageId()`) before any run.
  - `EXPECTED_COMMANDS` holds the harness's command lines; a test reads `demo.sh` and checks them.
  - The parser rejects a step log without its `+ command` header.
  - The receipt is now version 3 and includes `executionProfile`.
- [x] 15. **Tests.**
  - Domain: 7 identity tests (no comparison, an empty comparison, missing image inspection, malformed digests, missing command headers, profile mismatches, the normal early-baseline failure).
  - API: 4 tests (the normal case with the profile in the receipt; image inspection missing or unresolvable; missing or malformed digest files; missing command headers).
  - Parser: 2 tests.
  - Mutation checks: 7 of 7 caught.
- Real runs (Docker Desktop 29.9.2): `ver_c5712f8db2ec05ef2bf800c0` restored. Image ID, fixture digest, cache digest, install and build commands were confirmed against the profile; test and oracle were not reached by the baseline. The negative control `ver_6845a36ccd174050e466f0c3` gave still_failing.
- Automated checks: 386 tests (domain 132, contracts 55, api 163, web 36) on Node 22.23.2 and 24.22.3. Typecheck 0, web build, smoke 20/20.

## Limits

- The runner is a local controller inside the API process on the developer's Docker Desktop (WSL2). It is not a separate hosted worker. Docker reduces risk and is not a guarantee.
- The demo runs only for this fixture. Imported repositories get static analysis only.
- The dependency acquisition step has network access with scripts disabled. Its destinations are not enforced by a firewall.
- `@parcel/watcher` (an optional dependency of `sass`) runs its install script inside the offline execution container.
- The patch is written by REVENANT, not generated. No model is involved.
