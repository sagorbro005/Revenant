# Deliverable C: controlled repair demo

Status: in progress, November 23, 2026. Rules: `.kiro/steering/revenant-rules.md`. The owner approved the synthetic fixture approach and asked for no broad redesign.

## Subject

`fixtures/revival-sass-demo/` is a **SYNTHETIC FIXTURE** written for this demo. It is labelled as such in its README, `package.json`, every API response and the UI. It is never described as a real-world project or a discovered failure.

Its deliberate break:
- `scripts/build-theme.js` line 9 calls `util.isString`. That function exists on Node 20.20.2 and is absent on Node 24.22.3. This was checked in the two pinned images, offline, on November 23, 2026.
- The README declares Node.js 20, and the CI workflow uses `actions/setup-node` with `node-version: 24`.
- The build compiles two themes with Dart Sass (`sass` 1.108.2, exact). The project's test checks each theme's accent colour.

## Requirements

- **FC-1 Real execution only.** Before and after results come from actual runs in isolated containers on `node:24.22.3-bookworm@sha256:9d2667…7496`. Each container is:
  - offline, uid 1000, with a read-only root filesystem, no capabilities, `no-new-privileges`, and CPU, memory, process and time limits;
  - given no Docker socket, no writable host mount and no credentials.

  A run that cannot start, a missing input, or an exceeded limit is a setup failure, never a result.
- **FC-2 Dependencies.**
  - The fixture's lockfile is resolved once, with scripts disabled, and committed with the fixture.
  - At run time, an acquisition container with network access and scripts disabled fills an npm cache. Execution containers install from that cache offline.
  - The cache is reused only while its recorded digest matches.
- **FC-3 Same checks before and after.** Required checks, in order:
  1. `npm ci`
  2. `npm run build`
  3. `npm test`
  4. REVENANT's independent CSS oracle: each theme's compiled CSS, after the FE-15 normalization, contains its pre-declared declarations, and the two themes differ.

  The same image digest, commands, lockfile, cache and oracle are used before and after.
- **FC-4 Patch.** `fixtures/revival-sass-demo.repair.patch` is a REVENANT-authored minimal repair. It replaces `util.isString(name)` with `typeof name === 'string'`, and aligns the README with the CI runtime. It does not change tests (checked in the container). It is shown before verification together with its SHA-256, and it is applied to a clean copy.
- **FC-5 Source-backed diagnosis through the gate.**
  - The gate already publishes the INFERRED runtime mismatch (README line versus CI line) and the STATED import of `sass`.
  - A new claim kind, `observed_failure` (STATED, origin `measured_run`), is published only when the before-run log contains an error line followed by a stack frame. That frame's file and line must equal the cited source line, in the same input snapshot.
  - The claim states what the log shows and where the frame points. It does not claim a root cause.
- **FC-6 Verdict.**
  - **Restored** only if the before-run failed a required check with a non-setup category, and the after-run passed every required check.
  - Anything else is reported as it is: not reproduced, still failing, or setup failure.
  - The receipt records the fixture digest, image digest, lockfile digest, cache digest, patch digest, commands, exit codes, log digests, times and verdict.
- **FC-7 Reproducibility.** A scripted check runs the after-run three times from fresh containers and the before-run twice. The demo UI runs one before-run and one after-run per click. Results are labelled with their run ID and time.
- **FC-8 Visible artifact.** The user selects a theme. The UI shows the CSS produced by the after-run, and a swatch whose colour comes from the declaration the oracle matched.
- **FC-9 UI.** The **Controlled repair demo** page shows:
  - the synthetic label;
  - the fixture files, which open at exact lines;
  - the gate findings;
  - a **Run verification** button, with progress;
  - the before-run steps with the failure and the `observed_failure` finding;
  - the patch preview with its digest;
  - the after-run steps;
  - the verdict and a downloadable receipt;
  - the artifact selector.

  If Docker is unavailable, the page says so and shows no results.

## Out of scope

Repairing imported repositories, automatic patch generation, model proposals, hosting the runner separately (it is a local controller in the API process for now; this is recorded as a limitation).
