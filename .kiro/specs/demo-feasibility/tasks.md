# Demo feasibility (milestone 1.5): tasks

Status: **complete, November 22, 2026. Decision: no-go for this repair candidate.** Stopped at task 6 under the approved stop rule. Report: `docs/demo-feasibility.md`.

- [x] 1. Preflight (no repository code). Both images pulled by digest. In both: python 3.11.2 with distutils, g++ 12.2.0, make 4.3, and Node headers including `common.gypi`. Isolation was verified from inside the container: only `lo`, `CapEff=0`, `NoNewPrivs=1`, and the cgroup CPU, memory and process limits applied.
- [x] 2. `docker-args.ts` and its tests. 16 tests pass, including 12 hand-built unsafe argument lists that are rejected.
- [x] 3. Harness (`acquire.sh`, `execute.sh`, `preflight.sh`, `lib.sh`, `css-check.mjs`, `normalize.mjs`, `lock-check.mjs`, `test-integrity.mjs`, themes), controller, and `compare.mjs`. Normalizer: 5 tests pass. The planned controller dry-run was replaced by running preflight first.
- [x] 4. A1, network on, scripts off. Commit and tree verified, all 20 blob SHAs match. Lockfile: 414 packages, all on registry.npmjs.org, resolved 2026-11-22T18:43:26Z with npm 11.19.1. Install scripts: node-sass@9.0.0, fsevents@2.3.3. No ABI 137 binding upstream (404). Node 20 binding SHA-256 recorded. node-sass `install.js`, `build.js` and `extensions.js` read: a download failure falls through to a node-gyp source build.
- [x] 5. H1, Node 20.20.2, offline, prebuilt binding: install, lint and test pass (33 passing). Reference stored.
- [x] 6. B1 and B2, Node 24.22.3, offline, unmodified: both built node-sass from source (227.2 s and 220.1 s) and passed install, lint and test (33 passing, 0 failing, 0 pending). All 16 oracle checks pass, CSS is byte-identical to H1, and the B1 and B2 results are identical. **Stop rule triggered: R0 passes, so there is no repair.**
- [ ] 7. Not run (stop rule). No patch was written.
- [ ] 8. Not run (stop rule). There were no after-runs.
- [x] 9. `docs/demo-feasibility.md`, STATUS, build log. Committed locally.

## Results

| Check | Result |
|---|---|
| `node --test test/*.test.ts` in `experiments/node-sass-middleware` (host Node 22.23.2) | 21 / 21 |
| Container runs | `preflight-node24`, `preflight-node20`, `a1`, `h1`, `b1`, `b2`: all completed, none timed out, no containers or volumes left behind |
| Root `npm test` and typecheck | not affected by this milestone (the `experiments/` folder is not a workspace); re-run before commit |
