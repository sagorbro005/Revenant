# Demo feasibility (milestone 1.5): tasks

Status: **not started. Waiting for owner approval and for Docker Desktop to be running.**
Tick a task only after its check ran. Record results in `docs/demo-feasibility.md` and below.

- [ ] 1. Preflight (no imported code): `docker info` succeeds; pull `node:24-bookworm` and `node:20-bookworm`, record their digests; confirm that `include/node/common.gypi`, `python3`, `make` and `g++` exist in the Node 24 image.
- [ ] 2. Write `docker-args.ts` and its test (isolation flags, forbidden patterns). Check: the test passes, and a hand-built bad argv (socket mount, token env, writable bind) is rejected.
- [ ] 3. Write the harness (`acquire.sh`, `execute.sh`, `css-check.mjs`, `test-integrity.mjs`, themes, `expected.json`) and the controller. Check: the controller dry-run prints argv for every run without starting containers.
- [ ] 4. Run A1 (acquisition, no scripts). Check: tree and blob SHAs verified, source archive digest, lock-before, cache digest, Node 20 binding digest, no Node 24 binding, `hasInstallScript` list, node-sass `scripts/install.js` behavior noted.
- [ ] 5. Run H1 (Node 20, historical). Check: steps and exit codes recorded; if it passes, `reference.json` is stored. If it fails, classify it and stop to report before using it as a reference.
- [ ] 6. Run B1 and B2 (Node 24, unmodified). Check: both runs are classified and the signatures are compared. **Stop and report if the category is infrastructure, `unclassified`, or R0 passes.**
- [ ] 7. Write the R2 patch, record its SHA-256, and run `test-integrity.mjs`. Run A2 (lock-after, lockfile diff).
- [ ] 8. Run C1, C2 and C3 (Node 24, patched, fresh volumes). Check: every required check passes 3 of 3, artifacts differ by theme, and the compatibility items are recorded.
- [ ] 9. Write `docs/demo-feasibility.md`: go or no-go, evidence links, limitations, changes for the milestone 4 runner. Update STATUS, the build log and the README if facts changed. Commit locally.

## Results

(none yet)
