# Demo feasibility (milestone 1.5): requirements

Status: **approved by the owner on November 22, 2026 with the conditions in FE-12 to FE-16. Where they differ from earlier text, FE-12 to FE-16 take precedence.**
Question: can `sass/node-sass-middleware` support a real broken-to-repaired demonstration?
Rules: `.kiro/steering/revenant-rules.md`. This is an experiment, not the runner (milestone 4) and not a general repair platform.

## Facts gathered while drafting (static reads only, November 22, 2026)

| Fact | Source |
|---|---|
| Pinned commit `f6c19edc966b73805c16755aabd201eef4fcc377`, tree `6446a2e17abe255433918fec34303ba3e65805a0`, 24 tree entries, not truncated | recorded capture (`fixtures/github-recorded/node-sass-middleware`) |
| License file: MIT text, "Copyright (c) 2014 Andrew Nesbitt" | captured `LICENSE`, blob SHA verified |
| `package.json`: `engines.node` `^16 \|\| >=18.0.0`, dependency `node-sass ^9.0.0`, scripts `test: mocha`, `lint: eslint .` | captured `package.json` |
| **No lockfile** in the tree (no `package-lock.json`, `yarn.lock`, `npm-shrinkwrap.json`, `.npmrc`) | captured tree |
| CI ran `npm install`, `npm run lint`, `npm run test` on Node 16, 18, 19, 20 (Ubuntu, Windows, macOS). No CI run results are captured. | captured `ci.yml` |
| README build instructions: `npm install`, `npm test`. README starts with a LibSass end-of-life warning. | captured `README.md` |
| 33 tests (`it(`) in `test/middleware.js`, `test/sassTests.js`, `test/scssTests.js` | 12 test and config files read as text from `raw.githubusercontent.com`, each blob SHA matched the pinned tree |
| **The tests compute expected CSS by calling `require('node-sass').renderSync(...)` directly** (7 calls in each of the two compiler test files). Several output checks poll until the file matches, so a mismatch shows up as a mocha timeout, not an assertion error. | same |
| `middleware.js` calls `options.compile().render(renderOptions, done)` with `util._extend({}, options)`, reads `result.css`, `result.map`, `result.stats.includedFiles`, and `this.options.sourceMap` inside the callback | captured `middleware.js` |
| `node-sass@9.0.0` is the latest version, marked deprecated on npm. It has `install` and `postinstall` scripts, and depends on `node-gyp ^8.4.1`. | `npm view` |
| node-sass v9.0.0 publishes linux-x64 bindings only for ABIs 93, 108, 111 and 115 (Node 16, 18, 19, 20). Node 22, 24 and 26 would need a source build. | GitHub release API, 1 request |
| `sass` (Dart Sass) 1.108.2 is the latest version and requires Node `>=20.19.0`. Its legacy `render()` API is deprecated and is planned for removal in Dart Sass 2.0. | `npm view`, [sass-lang.com breaking-change note](https://sass-lang.com/documentation/breaking-changes/legacy-js-api/) |
| Node.js status: v24 Krypton is LTS, v26 Lithium is LTS, v20 Iron is EOL | [nodejs.org previous releases](https://nodejs.org/en/about/previous-releases), read November 22, 2026 |
| Docker client 29.9.2 is installed. **The Docker Desktop engine is stopped** (WSL distro `docker-desktop`: Stopped). | `docker version`, `wsl -l -v` |

None of these facts shows that the project fails today. A missing prebuilt binary means a source build is needed. It does not mean the build fails.

## Requirements

### FE-1 Pinned, verified input
- Use commit `f6c19ed…` only. Fetch it inside a container and verify that the commit's tree SHA equals `6446a2e…` and that the 18 previously verified blob SHAs match.
- Record the source archive SHA-256. Every run starts from that exact archive.
- Inspect, and record in the report, the license, the runtime declarations (engines, CI matrix), the install instructions, the manifest, the absence of a lockfile, and the test inventory.

### FE-2 Success checks are fixed before any repair exists
Required checks, the same for every run:
- **C-INSTALL**: `npm ci` exits 0, with lifecycle scripts enabled and the network off.
- **C-LINT**: `npm run lint` exits 0.
- **C-TEST**: `npm test` exits 0, the mocha summary shows 33 passing, 0 failing and 0 pending, and no test file assertion changed (FE-7).
- **C-CSS** (independent oracle, owned by REVENANT): the middleware serves each of the 4 fixtures over HTTP in `compressed` and default style. The resulting CSS rule and declaration sets must equal the reference CSS captured from the historical run (FE-5). Byte differences, comments and whitespace are recorded but are not gating.
- **C-ARTIFACT**: two REVENANT-owned theme inputs, selected by request path, compile through the middleware to CSS that differs between the themes, and each contains its pre-declared expected declaration. A static preview HTML is generated per theme.
- A required check that is skipped, times out, or did not run is a failure. Optional observations (deprecation warnings, source-map contents, run time) are recorded and are not gating.

### FE-3 Isolation
- Disposable containers only, each with a fresh Docker named volume. Run as uid 1000 (the image's `node` user), use `--cap-drop ALL`, `--security-opt no-new-privileges` and a read-only root filesystem, and limit CPU, memory, processes and wall time.
- Never mount the Docker socket, any writable host directory, host credentials, or the host environment. The REVENANT harness is mounted read-only. Pass environment variables explicitly, and assert that `GITHUB_TOKEN` and similar names are absent from the command.
- Docker Desktop runs containers in a WSL2 VM. This reduces risk and does not guarantee security. The report must say so.
- The host controller only invokes `docker` with fixed argument arrays and no shell. It never executes repository files. If Docker is unavailable, the experiment stops. **There is no fallback to host execution.**

### FE-4 Acquisition separated from execution
- **Acquisition containers** have the network on and scripts off. They fetch the source, resolve a lockfile with `--ignore-scripts`, fill an npm cache, and download only the declared extra inputs. The network destinations are `github.com` (clone and the node-sass Node 20 binding) and `registry.npmjs.org`. The registry is set explicitly, so a repository `.npmrc` could not redirect it.
- **Execution containers** have `--network none` and scripts on. They install from the copied cache with `npm ci --offline`, then run lint, tests and the CSS harness.
- Record every package that declares install scripts (lockfile `hasInstallScript`).
- The upstream repository has no lockfile. The resolved lockfile is an experiment input, and results are stated as "with dependencies resolved on <date>".

### FE-5 Runtimes
- **Target: Node 24.22.3** in `node:24.22.3-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496` (index digest, read from Docker Hub on November 22, 2026; the linux/amd64 manifest digest is recorded at pull). The image includes Python 3.11, `make` and `g++`, so a source build is not blamed on missing tools. Debian trixie images ship a newer Python, which old node-gyp versions may not support. That would be a confounder, so trixie is avoided on purpose.
- **Historical comparison: Node 20.20.2** in `node:20.20.2-bookworm@sha256:8f693eaa7e0a8e71560c9a82b55fd54c2ae920a2ba5d2cde28bac7d1c01c9ba5`, isolated like every other run, using the upstream prebuilt binding for ABI 115 (downloaded in acquisition, SHA-256 recorded). Node 20 is EOL. Its result is diagnostic only and supplies the C-CSS reference. It is never a target.
- The before and after runs use the same image digest, commands, check harness and fixtures. The only differences are the patch and the lockfile, and both differences are recorded.

### FE-6 Failure classification
Each run records its first failing step and one category:

| Category | Meaning | Treatment |
|---|---|---|
| `infra_runner` | our container configuration, a limit we imposed (exit 137, OOM, timeout from our controller), a permission or mount error | fix the runner and rerun, never blame the repository |
| `infra_network` | registry or download unreachable during acquisition | retry acquisition, never blame the repository |
| `toolchain_missing` | a required tool is absent from the image | change the image, record it, rerun |
| `dependency_build_incompatible` | native build fails with the toolchain present and the headers available offline | repository or dependency compatibility failure |
| `runtime_incompatible` | install passes, but loading or using a dependency fails at run time | compatibility failure |
| `test_failure` | tests run and fail or time out with no infra signal | repository behavior failure |
| `lint_failure` | lint fails | reported separately |

A baseline failure counts as evidence only in the three compatibility or behavior categories, and only when it is reproduced in two fresh before-runs with the same signature (step, category, normalized key error lines, exit code).

### FE-7 Minimal repair, assessed and not presumed
- Write a repair only after the before-run evidence exists. Consider candidates from smallest to largest:
  - **R0**: no change, in case the source build works on Node 24.
  - **R2**: Dart Sass legacy API (`sass` pinned exactly). Swap the dependency and the `require` in `middleware.js`, and the `require('node-sass')` line in the two compiler test files. Optionally update `engines`.
  - **R3**: the modern `compile` API, only if R2 cannot satisfy the checks.
- Rebuilding or patching node-sass itself (for example a node-gyp override) is out of scope, because it repairs an end-of-life dependency and not the project.
- **Test integrity.** In the test files, the only allowed edit is the `require` line that selects the reference compiler. An automated check compares `it(` counts, assertion-token counts and every other line. This edit makes the repository's own oracle self-referential (it compares the middleware against the same compiler). That is why C-CSS compares against the historical node-sass output and gates the result.
- Check API compatibility explicitly and report each item: `render` callback shape, `result.stats.includedFiles`, `result.map`, `this.options.sourceMap`, error fields (`file`, `line`, `column`, `message`), unknown options passed through `util._extend`, the default `outputStyle` (node-sass `nested` is not supported by Dart Sass), and deprecation warnings.

### FE-8 Preserved evidence
Each run produces a manifest with: run ID and purpose, source archive digest, image reference and digest, Node, npm, Python and g++ versions, lockfile digest, npm cache digest, patch file and patch SHA-256 (or "none"), each command as an argument array, network mode, limits, start and end times, exit codes, the category, SHA-256 digests of full logs, bounded log copies (1 MiB per step), and artifact digests. It also lists which inputs differ from the before-run. Logs are untrusted text and are never rendered as HTML.

### FE-9 Reproducibility
- Two fresh before-runs on Node 24 must give the same failure signature.
- Three fresh after-runs on Node 24 (new volume each, same digests) must all pass every required check.
- One historical Node 20 run supplies the reference. A second one is required only if the first one is flaky.

### FE-10 Decision and report
`docs/demo-feasibility.md` gives a go or no-go answer, with links to run manifests and logs:
- **Go**: reproducible `dependency_build_incompatible`, `runtime_incompatible` or `test_failure` before the repair, and 3 of 3 verified runs after it.
- **Diagnose first**: any infrastructure category. Fix and rerun before rejecting the candidate.
- **No-go**: R0 passes on Node 24 (the project is not broken there), or no candidate passes the checks without weakening tests. Then propose one tightly scoped alternative, or the clearly labeled synthetic fixture from the blueprint.
- The report also lists the remaining limitations and the changes the milestone 4 runner needs.

### FE-11 Scope limits
One repository, one target runtime, at most one repair candidate implemented beyond R0 unless R2 fails, and no UI. Nothing is pushed or published. No PR or issue is opened upstream.

## Decisions requested from the owner

1. **Start Docker Desktop.** The engine is stopped. The two images are roughly 1 to 2 GB to download. There is no cost beyond bandwidth and disk.
2. **Target runtime: Node 24 LTS** (recommended, matching our stack and the blueprint) or Node 26 LTS. Node 26 can be added as one extra informational before-run if you want it.
3. **Network during acquisition** to `github.com` and `registry.npmjs.org` only, with no install scripts. Nothing from the repository executes with network access.
4. **Test edit policy** in FE-7: one `require` line in each of two test files, guarded by an automated diff check and gated by the independent C-CSS oracle.
5. **Generated lockfile**: the upstream repository has none, so the experiment pins dependencies as resolved on the run date.

## Owner conditions (approved November 22, 2026)

### FE-12 Network destinations, identified before download

| Phase | Destination | Purpose |
|---|---|---|
| Image pull (Docker daemon, through Docker Desktop's internal proxy `http.docker.internal:3128`) | `registry-1.docker.io`, `auth.docker.io`, `production.cloudflare.docker.com` | the two pinned images |
| Acquisition containers | `github.com` | `git clone` of the repository, and the release URL of the Node 20 binding |
| Acquisition containers | `release-assets.githubusercontent.com` | redirect target of the binding download (observed with a HEAD request) |
| Acquisition containers | `registry.npmjs.org` | package metadata and tarballs |
| Only if preflight fails | `nodejs.org` | Node headers. The image ships `/usr/local/include/node`. If `common.gypi` is missing, the headers tarball is fetched in acquisition and checked against `SHASUMS256.txt`. |
| Not needed | Debian package mirrors | the full bookworm image contains python3, make and g++ (checked in preflight) |

Plain Docker cannot enforce a per-destination allowlist, so the destination set is enforced in two other ways. By construction: acquisition runs only REVENANT commands (git, npm with scripts disabled, curl), and no repository code. Verified after the fact: every `resolved` URL in each lockfile must be on `registry.npmjs.org`, or the harness fails. Execution containers use `--network none` and record that no non-loopback interface exists.

### FE-13 Setup failures are not evidence

These are `setup_failure`, in the categories `infra_runner`, `infra_network` and `toolchain_missing`: missing downloads, tools or headers, input digest mismatches, our own limits, and our isolation configuration. They are fixed by provisioning, never by weakening isolation. That means no network in execution, no root, no added capabilities and no writable host mounts. Each execution container first checks that its inputs match their recorded digests and that the toolchain and headers are present. If either check fails, it stops as `setup_failure` before `npm ci`.

### FE-14 Behaviour probes beyond the repository's tests

REVENANT-owned probes run through the middleware in the historical run and in every after-run. The historical node-sass result is the reference.

- **P-ERROR**: a syntax error reaches `next(err)`. Gate: the error handler is reached, with a numeric `line` equal to the reference and the same file basename. `column` and `message` are recorded but not gated, because compilers word errors differently.
- **P-INCLUDE**: `includePaths` resolves a partial that lives outside `src`. Gate: the normalized CSS equals the reference.
- **P-IMPORT**: an `@import` of a sibling file resolves from the source directory. This is covered by the `index.*` fixtures in C-CSS.
- **P-DEPS**: `result.stats.includedFiles` drives recompilation. Gate: with `response: false`, after an imported partial changes, the next request produces CSS that contains the change.
- **P-SOURCEMAP**: with `sourceMap: true`, the map file is written at the path the middleware reports. Gate: the file is JSON with `version` 3 and lists the source file. The map contents are recorded, not compared.
- **P-WARN**: deprecation warnings are recorded, not gated.

### FE-15 Raw outputs and the normalization, fixed now

Raw CSS bytes from every run are preserved. C-CSS compares outputs under one normalization, defined here before any repair run.

- **Normalized:** whitespace outside selector, value and comment tokens is removed, and whitespace runs inside them collapse to one space. The final semicolon in a block and a trailing newline are dropped.
- **Compared exactly:** selector text and order, property names, values (no rewriting of colors, numbers or units), declaration order, `!important`, comment text, and each comment's position relative to the declarations.
- **Why:** node-sass's default `nested` style and Dart Sass's `expanded` style differ only in indentation and line breaks. Compressed output may differ in the final semicolon and newline. None of these changes what a browser applies. Any other difference fails C-CSS and is reported with the raw bytes.

### FE-16 Frozen dependency resolution

- **lock-before** is resolved once, in A1, with the npm in the Node 24.22.3 image. The record has the resolution time (UTC), the registry, the npm version and the lockfile SHA-256. H1, B1 and B2 all reuse it unchanged.
- **lock-after** is derived from lock-before by applying the patched `package.json` with `npm install --package-lock-only --ignore-scripts`. An automated diff must show no package whose version, resolved URL or integrity changed. The only allowed differences are packages removed because only node-sass needed them, and packages added because sass needs them.
- The baseline is described as "the pinned repository with dependencies resolved on <date>", not as a reconstruction of the original historical dependencies.
