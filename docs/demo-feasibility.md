# Demo feasibility: sass/node-sass-middleware (milestone 1.5)

Date: November 22, 2026 (UTC 18:30 to 19:20). Spec: `.kiro/specs/demo-feasibility/`. Evidence: `experiments/node-sass-middleware/runs/`.

## Decision: no-go for this repair candidate

**On a correctly provisioned Node 24.22.3 environment, the unmodified repository installs, lints and passes all 33 of its tests, in two fresh offline containers.** Its middleware output matches the historical Node 20 reference byte for byte. The candidate does not provide a real failure on the chosen target, so under the approved stop rule no repair was written and no after-runs were executed. No failure was introduced.

What is true about the candidate, and what is not:

| Statement | Status | Evidence |
|---|---|---|
| node-sass 9.0.0 publishes no prebuilt binding for Node 24 (ABI 137) | Observed | HTTP 404 for `linux-x64-137_binding.node` (`runs/a1/binding-137-http-status.txt`); in B1 and B2 the install script's download failed and the documented source-build fallback ran |
| Installing on Node 24 therefore needs Python, make, g++ and Node headers, and takes about 4 minutes on 2 CPUs | Observed | `runs/b1/steps/install.log`, 227.2 s; `runs/b2`, 220.1 s |
| With that toolchain, node-sass compiles against Node 24 headers and loads | Observed | `gyp info ok`, `compiler.txt`: `node-sass 9.0.0 (Wrapper)`, 74 compiler warnings and no errors |
| The repository is broken on Node 24 | **Not supported by the evidence** | B1 and B2: install 0, lint 0, test 0 (33 passing, 0 failing, 0 pending) |
| It would fail without a compiler toolchain, or with a Python that lacks `distutils` | Not tested | By the approved definition, that would be a setup failure, not evidence (FE-13) |
| Node 24 prints deprecation warnings for `util._extend` (DEP0060) and `url.parse()` (DEP0169) | Observed, not a failure | `runs/b1/steps/test.log` |

## Runs

All runs used the same source archive, lockfile and npm cache. Image digests are pinned. Every execution container had `--network none`, uid 1000, a read-only root filesystem, all capabilities dropped, `no-new-privileges`, 2 CPUs, 3 GiB memory and 512 processes. Each container recorded its own proof of these settings (only the `lo` interface, `CapEff=0`, `NoNewPrivs=1`, cgroup limits) in `environment.txt`.

| Run | Image | Purpose | install | lint | test | C-CSS, probes, artifacts vs H1 |
|---|---|---|---|---|---|---|
| `preflight-node24` | `node:24.22.3-bookworm@sha256:9d2667…7496` | toolchain and headers, no repository code | n/a | n/a | n/a | python 3.11.2 with distutils, g++ 12.2.0, make 4.3, `include/node/common.gypi` present (`-std=gnu++20`) |
| `preflight-node20` | `node:20.20.2-bookworm@sha256:8f693e…9ba5` | same | n/a | n/a | n/a | same toolchain, `-std=gnu++17` |
| `a1` | Node 24.22.3, network on, **scripts off** | source, lockfile, cache, Node 20 binding | n/a | n/a | n/a | 20 blob SHAs and tree verified; 414 packages, all `resolved` on registry.npmjs.org |
| `h1` | Node 20.20.2, offline | historical reference (prebuilt ABI 115 binding) | 0 (6.3 s) | 0 | 0, 33 passing | reference |
| `b1` | Node 24.22.3, offline | unmodified baseline | 0 (227.2 s, source build) | 0 | 0, 33 passing | 16 of 16 checks pass, CSS raw bytes identical to H1 |
| `b2` | Node 24.22.3, offline, fresh volume | reproduction | 0 (220.1 s, source build) | 0 | 0, 33 passing | 16 of 16 pass; `checks/results.json` identical to B1 |

The install log digests of B1 and B2 differ, because the logs contain timings and process IDs. Their step outcomes, test summaries, CSS and probe results are identical. Comparison: `runs/comparison-b1-b2.json`.

## Inputs and provenance

| Input | Value |
|---|---|
| Repository | `sass/node-sass-middleware` at `f6c19edc966b73805c16755aabd201eef4fcc377`, tree `6446a2e17abe255433918fec34303ba3e65805a0`, MIT license |
| Source archive (`git archive`) | `4e0e5a27c2025b01598978fac97fadfc7210483f4f75145a950b0ac9049e115e` |
| Dependencies | **The pinned repository with dependencies resolved on 2026-11-22T18:43:26Z** by npm 11.19.1 on Node 24.22.3 against `https://registry.npmjs.org/`. This is not a reconstruction of the original historical dependencies (the repository has no lockfile). Lockfile `e5ac58e22b61c663931509fec8633569d4580a8ab2dcb3c62ff5ad4cd58c9287` (`runs/a1/package-lock.json`). Key versions: node-sass 9.0.0, node-gyp 8.4.1, nan 2.30.0, mocha 10.8.2, eslint 8.57.1, express 4.22.3, connect 3.7.0 |
| Packages with install scripts | `node-sass@9.0.0`, and `fsevents@2.3.3` (optional, macOS only, not installed on Linux) |
| npm cache | `3e8b3af32d960093d79814df6aa7adac0889b26bf55bbf4f6e7cf148bdacc7d6` (46.9 MB, not committed) |
| Node 20 binding (H1 only) | `linux-x64-115_binding.node`, `6a3d7ba2c7b5fac6eae9ce09269b796abd3a596d2712bf68d9201e4410ee389e` |
| Patch | none (stopped before the repair stage) |

Network destinations actually used: Docker Hub for the two image pulls; `github.com` (clone, binding URL) and `release-assets.githubusercontent.com` (binding redirect) and `registry.npmjs.org`, all during acquisition. `nodejs.org` and Debian mirrors were not needed. The B1 and B2 logs show one attempted lookup of `github.com` from node-sass's install script. It failed with `EAI_AGAIN` because the container was offline, and node-sass then took its documented source-build path. With network access, the same request returns 404, so it reaches the same path.

## Visible artifact

`runs/b1/checks/artifacts/` holds `ember.css`, `moss.css`, `preview-ember.html` and `preview-moss.html`. They come from REVENANT-owned theme inputs, not from the repository, compiled through the middleware by request path. The two themes produce different CSS (`background-color: #c2410c` against `#4d7c0f`). Each contains its expected declarations, which were declared before any run. H1, B1 and B2 produce identical bytes. The artifact works, but here it shows working software and not a recovery.

## What was validated, even though the answer is no-go

- **Isolation and the split between acquisition and execution.** The isolation flags are code (`docker-args.ts`). 16 tests reject socket mounts, writable binds, token variables, root, network access in execution, and missing limits.
- **Offline native builds.** They work when headers come from the image (`npm_config_nodedir=/usr/local`) and dependencies come from a frozen cache.
- **The independent CSS oracle and the FE-15 normalizer.** The normalizer has 5 tests, covering meaningful differences that must survive normalization. The oracle produced comparable results across runtimes.
- **Behaviour probes, observed against node-sass on Node 20 and 24:**
  - Error: line 20, column 8, file `bad.scss`.
  - `includePaths` resolves the partial.
  - `includedFiles` drives recompilation.
  - The source map is written at `index.css.map` with `version` 3 and sources `index.scss` and `_part.scss`.

These were not exercised against Dart Sass, because no repair was attempted.

## Proposed alternative (one, tightly scoped; needs your decision)

Choose one. I have run neither.

1. **Same candidate, Node 26 LTS.** On the Node.js releases page, Node 26 is listed as LTS. Secondary sources describe it as the Active LTS since October 28, 2026, with Node 24 in Maintenance. node-sass would have to compile against newer V8 headers there. That might fail with a full toolchain, which would be a genuine `dependency_build_incompatible`. It might also succeed, as on Node 24. The cost is one image pull (about 1.6 GB) and two runs (about 10 minutes), reusing the frozen lockfile and harness unchanged. Changing the target runtime is your decision.
2. **The blueprint's synthetic fixture `revival-sass-demo`**, clearly labeled as an original test subject. Its broken state is authored, so it demonstrates the repair workflow, not the discovery of a real break.

## Remaining limitations

- One host (Docker Desktop 29.9.2 on WSL2, Windows). The results were not repeated on a Linux host.
- Acquisition egress is limited by construction and checked afterwards (lockfile `resolved` URLs). It is not enforced by a firewall or proxy.
- Docker reduces risk. It is not a security guarantee.
- npm 11 warns that `npm_config_nodedir` "will stop working in the next major version of npm", so this provisioning method has a known expiry.
- Disk: C: had 18 GB free (93% used) before about 3.2 GB of images were added.

## Changes needed for the milestone 4 runner

- Reuse `docker-args.ts` (`dockerRunArgs`, `assertSafe`) and its tests as the runner's isolation policy.
- **Budget for native builds.** The blueprint's 90 s per phase and 512 MiB would have killed this install, which took about 225 s on 2 CPUs. Measured: about 225 s with 3 GiB available. Record resource-limit kills as `infra_runner`.
- Provision Node headers without the deprecated npm environment variable, for example a pre-populated node-gyp dev directory built from the image's own headers.
- Base failure signatures on normalized step outcomes and matched lines, not log digests, which vary by timestamp and PID.
- Keep the acquisition and execution split, the frozen lockfile and the input digest check at container start. Add an allowlisting egress proxy for acquisition on the hosted runner.
- Use REVENANT's oracle (CSS normalizer, probes), not a repository's self-referential tests, whenever a repair swaps the component under test.
- Write and read scripts with LF line endings, and pass Windows paths to Docker only through argument arrays.
