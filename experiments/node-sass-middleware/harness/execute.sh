#!/usr/bin/env bash
# Execution phase. --network none, lifecycle scripts ON, offline npm cache.
# Usage: execute.sh historical|before|after
# Required inputs in /inputs (read-only): source.tar package-lock.json npm-cache.tar SHA256SUMS [linux-x64-115_binding.node] [repair.patch]
source /harness/lib.sh
LABEL="${1:?label}"
echo "$LABEL" > "$OUT/label"
record_env

# ---- setup checks (FE-13): any failure here is a setup failure, never repository evidence
(cd /inputs && sha256sum -c --quiet SHA256SUMS) > "$OUT/input-check.txt" 2>&1 || stop setup_failure "input digest mismatch"
cp /inputs/SHA256SUMS "$OUT/inputs.SHA256SUMS"
ifaces="$(ls /sys/class/net | tr '\n' ' ')"
[ "$ifaces" = "lo " ] || stop setup_failure "network interfaces other than lo present: $ifaces"
for tool in python3 make g++ git node npm; do command -v "$tool" >/dev/null || stop setup_failure "missing tool $tool"; done
[ -f /usr/local/include/node/common.gypi ] && [ -f /usr/local/include/node/node.h ] || stop setup_failure "node headers missing"
[ "$(npm config get offline)" = "true" ] || stop setup_failure "npm is not in offline mode"
[ "$(npm config get ignore-scripts)" = "false" ] || stop setup_failure "lifecycle scripts are disabled in execution"

mkdir -p "$HOME/orig" "$HOME/app"
tar -xf /inputs/source.tar -C "$HOME/orig"
tar -xf /inputs/source.tar -C "$HOME/app"
tar -xf /inputs/npm-cache.tar -C "$HOME"
cd "$HOME/app"
if [ -f /inputs/repair.patch ]; then
  sha256sum /inputs/repair.patch | cut -d' ' -f1 > "$OUT/patch.sha256"
  step patch-apply 30 git apply /inputs/repair.patch || stop setup_failure "patch does not apply to the pinned source"
  step test-integrity 30 node /harness/test-integrity.mjs "$HOME/orig" "$HOME/app" "$OUT/test-integrity.json" || stop test_integrity_violation "patch changes test files beyond the allowed compiler import"
else
  echo none > "$OUT/patch.sha256"
fi
cp /inputs/package-lock.json package-lock.json
sha256sum package-lock.json | cut -d' ' -f1 > "$OUT/lockfile.sha256"

# ---- required checks
step install 1200 npm ci --offline --no-audit --no-fund --foreground-scripts
INSTALL=$?
if [ "$INSTALL" != 0 ]; then
  stop install_failed "npm ci exited $INSTALL"
fi
# Which compiler module is present, and does it load? (diagnostic, not gating)
for m in node-sass sass; do
  if [ -d "node_modules/$m" ]; then
    node -e "const m=require('$m'); console.log('$m', m.info ? String(m.info).split('\n')[0] : '(no info)')" >> "$OUT/compiler.txt" 2>&1 || echo "$m failed to load" >> "$OUT/compiler.txt"
  fi
done
step lint 300 npm run lint
step test 600 npm test
step css 300 node /harness/css-check.mjs "$HOME/app" "$OUT/checks" "$LABEL"
echo finished > "$OUT/stopped_category"
echo "all steps ran" > "$OUT/stopped_reason"
exit 0
