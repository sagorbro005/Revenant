# Demo feasibility (milestone 1.5): design

Status: **draft, awaiting owner review.** Requirements: `requirements.md` (FE-1 to FE-11).

## Layout

```
experiments/node-sass-middleware/
  controller.ts            host side: builds docker argv arrays, enforces wall-time limits, collects outputs, writes manifests
  docker-args.ts           pure function: run spec -> docker argv (isolation flags live here)
  test/docker-args.test.ts asserts isolation flags and forbidden patterns
  harness/                 mounted read-only into containers; REVENANT-owned, no repository code
    acquire.sh             acquisition phase (network on, scripts off)
    execute.sh             execution phase (network none, scripts on): npm ci, lint, test, css check
    css-check.mjs          serves fixtures through the middleware and extracts rule/declaration sets (no third-party code)
    test-integrity.mjs     verifies the test-file diff allowlist and counts
    themes/ember.scss, themes/moss.scss, preview.html.tmpl, expected.json
  patches/                 written only after the before-runs (R2 candidate)
  runs/<run-id>/           manifest.json, steps/*.log (bounded), artifacts/ (committed evidence)
docs/demo-feasibility.md   the report
```

`experiments/` is not an npm workspace. It reuses Node's standard library and has no dependencies.

## Run sequence

```
A1 acquire-before  node:24-bookworm@digest, network bridge, scripts off
   git clone --no-checkout https://github.com/sass/node-sass-middleware ; checkout f6c19ed ; verify tree 6446a2e and 18 blob SHAs
   git archive -> /work/out/source.tar (sha256)
   npm install --package-lock-only --ignore-scripts --registry=https://registry.npmjs.org/  -> lock-before.json (sha256)
   npm ci --ignore-scripts --cache /work/out/npm-cache   (fills cache; node_modules discarded)
   curl linux-x64-115_binding.node from the node-sass v9.0.0 release (sha256), record that no 137 binding exists
H1 historical      node:20-bookworm@digest, --network none, SASS_BINARY_PATH=/inputs/linux-x64-115_binding.node
   execute.sh: npm ci --offline ; npm run lint ; npm test ; css-check (writes reference CSS)
B1, B2 before      node:24-bookworm@digest, --network none, npm_config_nodedir=/usr/local (headers from the image)
   execute.sh: same steps as H1, unmodified source, lock-before
-- STOP: classify. Infra category -> fix and rerun. R0 passes -> no-go path. --
P  patch           author patches/0001-dart-sass.patch (R2) ; record sha256 ; test-integrity check
A2 acquire-after   same as A1 with the patch applied; lock-after derived from lock-before (npm uninstall node-sass, npm install sass@<exact> --package-lock-only)
C1, C2, C3 after   node:24-bookworm@same digest, --network none, patched source, lock-after, same execute.sh
```

Each container gets a fresh named volume `rev15-<run-id>` mounted at `/work`. Inputs (the source archive, the lockfile, a copy of the npm cache, the binding) are copied into the volume by a short helper container from the image itself, before the run starts. After exit, the controller runs `docker cp <stopped container>:/work/out` to a host `runs/<run-id>/` directory. The container never sees a host path it can write. The controller then removes the container and the volume.

## Container flags (both phases)

```
docker run --name rev15-<id> --user 1000:1000 --read-only
  --tmpfs /tmp:rw,exec,nosuid,size=512m
  --mount type=volume,src=rev15-<id>,dst=/work
  --mount type=bind,src=<repo>/experiments/node-sass-middleware/harness,dst=/harness,readonly
  --cap-drop ALL --security-opt no-new-privileges
  --cpus 2 --memory 3g --memory-swap 3g --pids-limit 512 --ulimit nofile=4096:4096
  --network none            (execution)  |  default bridge (acquisition)
  --env HOME=/work/home --env CI=true --env npm_config_cache=/work/npm-cache --env npm_config_update_notifier=false
  --env npm_config_registry=https://registry.npmjs.org/  [--env npm_config_ignore_scripts=true  (acquisition)]
  <image>@sha256:<digest> bash /harness/<phase>.sh
```

`docker-args.test.ts` asserts: no `docker.sock`, no `--privileged`, no `--env-file`, no `-e NAME` without a value, no `GITHUB_TOKEN`, `NPM_TOKEN` or `AWS_` names, no writable bind mount, `--network none` for execution, `--user 1000:1000`, and an image given by digest. Wall-time limits are enforced outside the container with `docker kill` (acquisition 15 min, npm ci 20 min, lint 5 min, test 10 min, css 3 min). A kill records `infra_runner` with the reason "time limit".

## Step logging and classification

`execute.sh` runs each step as `step <name> -- <argv…>` and writes `out/steps/<name>.{log,exit,time}`, with stdout and stderr merged and a 1 MiB cap (the full digest is computed in the container before truncation). It stops at the first failing required step and records `out/stopped_at`. The controller classifies from the exit file plus fixed log patterns, and stores the matched lines as the normalized signature:

| Pattern (examples) | Category |
|---|---|
| exit 137, or a controller time-limit kill | `infra_runner` |
| `EAI_AGAIN`, `ENOTFOUND`, `ETIMEDOUT` during acquisition | `infra_network` |
| `not found: python`, `make: not found`, `g++: not found` | `toolchain_missing` |
| `gyp ERR!` with compiler `error:` lines while the tools exist | `dependency_build_incompatible` |
| `Node Sass does not yet support your current environment`, `ERR_DLOPEN_FAILED`, `Cannot find module` at load | `runtime_incompatible` |
| mocha `failing` > 0 or a timeout, with the earlier steps passed | `test_failure` |

If nothing matches, the category is `unclassified` and the run cannot count as evidence until a person reviews it.

`execute.sh` also records `node -v`, `npm -v`, `python3 --version`, `g++ --version`, the cache size and digest, and `npm query ':attr(scripts,[install])'` style data taken from the lockfile `hasInstallScript` entries.

## Independent CSS oracle (C-CSS)

`css-check.mjs` runs inside the execution container, after the tests. It starts the repository's `middleware.js` behind a plain `node:http` server, so it exercises the real middleware path. For each fixture (`test.scss`, `test.sass`, `index.scss`, `index.sass`) and style (`compressed`, default), it requests the CSS and writes it to `out/css/<fixture>.<style>.css`. A small parser, written for flat CSS output (selectors, declarations, comments, no at-rules), turns each output into a sorted list of `(selector, property, value)` entries. H1 stores these as `reference.json`. After-runs must match the reference exactly. Byte and comment differences are reported. Expected difference: node-sass default `nested` style against the Dart Sass default `expanded` style (whitespace only).

The parser rejects any input it does not understand, such as at-rules or unbalanced braces. A rejection counts as a failure.

## Visible artifact (C-ARTIFACT)

`themes/ember.scss` and `themes/moss.scss` share a partial and set `$accent` to different values. `expected.json` declares, before any run, the declaration each theme must produce (for example `.swatch { background-color: #c2410c }`). The harness requests `/themes/<name>.css` through the middleware, writes the CSS and a `preview-<name>.html` (a fixed template that links the CSS and shows labeled swatches), and records the digests. The two CSS files must differ, and each must contain its expected declaration. These inputs are REVENANT's, not the repository's, and the report labels them that way.

## Repair candidate R2 (planned, written only after the before-runs)

- `package.json`: replace `node-sass` with `sass` at an exact version. Decide `engines` from evidence (`sass` requires Node `>=20.19.0`).
- `middleware.js` line 3: `require('node-sass')` becomes `require('sass')`.
- `test/sassTests.js` and `test/scssTests.js` line 7: the same `require` swap, and nothing else.
- Lockfile: derived from lock-before, and the lockfile diff is recorded.

Compatibility items to observe (FE-7): the legacy `render` callback, `this.options.sourceMap` inside the callback (used by the source-map test), `result.stats.includedFiles`, error fields, unknown options, default `outputStyle`, `util._extend` deprecation output on Node 24, and the `legacy-js-api` deprecation warning. If one of these breaks a check, the smallest fix in `middleware.js` is added to the same patch and listed. R3 is considered only if R2 cannot pass.

## Outputs committed

`runs/<run-id>/manifest.json`, the bounded step logs, CSS and preview artifacts, the lockfiles and the patch. The npm cache, source archive and volumes are not committed. Their digests are in the manifests.

## Risks

- **Mocha timing.** The test-server spawn waits 950 ms and the beep test allows about 55 s. CPU limits can cause flakes. A flake is classified as `infra_runner` only with timing evidence, and is rerun once.
- **Unknown node-sass offline behavior.** node-sass's install script may try a download before building. With the network off, the download fails and its postinstall should build from source. This is verified by reading `scripts/install.js` from the cached tarball during A1, before relying on it.
- **Headers path.** `npm_config_nodedir=/usr/local` assumes the image ships `include/node/common.gypi`. A1 checks this. If it is absent, the run is `infra_runner` and the headers are fetched in acquisition instead.
- **Docker Desktop on Windows.** Volumes and processes live in a WSL2 VM, and timings differ from Linux hosts. Each manifest records the host type.
