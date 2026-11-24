#!/usr/bin/env bash
# REVENANT verification harness for the SYNTHETIC fixture revival-sass-demo. Mounted read-only at /harness.
# Modes:
#   lock     (acquisition: network on, scripts off)  resolve package-lock.json for /fixture once
#   cache    (acquisition: network on, scripts off)  fill an npm cache from the committed lockfile
#   verify   (execution: --network none, scripts on) run the required checks; /inputs/repair.patch is applied if present
set -uo pipefail
MODE="${1:?mode}"
OUT="$HOME/out"
mkdir -p "$OUT/steps"
LOG_CAP=262144

step() {
  local name="$1" limit="$2"; shift 2
  local full="/tmp/step-$name.log" start end code
  start=$(date -u +%s.%N)
  printf '+ %s\n' "$*" > "$full"
  timeout --kill-after=5 "$limit" "$@" >> "$full" 2>&1
  code=$?
  end=$(date -u +%s.%N)
  echo "$code" > "$OUT/steps/$name.exit"
  awk -v s="$start" -v e="$end" 'BEGIN { printf "%.2f\n", e - s }' > "$OUT/steps/$name.seconds"
  # Retained evidence: the first LOG_CAP bytes, byte for byte. The digest covers exactly those retained bytes;
  # .bytes is the original size, so the controller can tell a capped log from a complete one.
  wc -c < "$full" | tr -d ' ' > "$OUT/steps/$name.bytes"
  head -c "$LOG_CAP" "$full" > "$OUT/steps/$name.log"
  sha256sum "$OUT/steps/$name.log" | cut -d' ' -f1 > "$OUT/steps/$name.log.sha256"
  echo "$name" >> "$OUT/steps/ORDER"
  return "$code"
}
# Limit events from this container's cgroup, written on every exit path. The kernel kills a process at the memory
# limit or refuses a fork at the pids limit without killing the container, so the controller needs these counters
# (plus Docker's OOMKilled flag) to tell a limit from a real check failure.
limits() {
  echo "oom_kill=$(awk '$1 == "oom_kill" {print $2}' /sys/fs/cgroup/memory.events 2>/dev/null)"
  echo "pids_max=$(awk '$1 == "max" {print $2}' /sys/fs/cgroup/pids.events 2>/dev/null)"
}
finish() { limits > "$OUT/limits.txt"; printf '%s\n' "$1" > "$OUT/status"; printf '%s\n' "$2" > "$OUT/reason"; exit 0; }
tree_digest() { (cd "$1" && find . -type f ! -path './node_modules/*' ! -path './dist/*' -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1); }

{
  echo "node=$(node -v)"; echo "npm=$(npm -v)"; echo "uid=$(id -u)"; echo "net=$(ls /sys/class/net | tr '\n' ' ')"
  echo "cap_eff=$(grep CapEff /proc/self/status | awk '{print $2}')"; echo "no_new_privs=$(grep NoNewPrivs /proc/self/status | awk '{print $2}')"
  echo "memory_max=$(cat /sys/fs/cgroup/memory.max 2>/dev/null)"; echo "pids_max=$(cat /sys/fs/cgroup/pids.max 2>/dev/null)"; echo "cpu_max=$(cat /sys/fs/cgroup/cpu.max 2>/dev/null)"
} > "$OUT/environment.txt"
tree_digest /fixture > "$OUT/fixture.digest"

case "$MODE" in
  lock)
    [ "$(npm config get ignore-scripts)" = "true" ] || finish setup_failure "scripts not disabled in acquisition"
    mkdir -p "$HOME/app" && cp -r /fixture/. "$HOME/app/" && rm -f "$HOME/app/package-lock.json"
    cd "$HOME/app"
    date -u +%Y-%m-%dT%H:%M:%SZ > "$OUT/resolved-at.txt"
    step resolve 300 npm install --package-lock-only --ignore-scripts || finish infra_network "lockfile resolution failed"
    cp package-lock.json "$OUT/package-lock.json"
    { echo "npm=$(npm -v)"; echo "node=$(node -v)"; echo "registry=$(npm config get registry)"; echo "resolved_at_utc=$(cat "$OUT/resolved-at.txt")"; } > "$OUT/resolution.txt"
    finish completed "lockfile resolved"
    ;;
  cache)
    [ "$(npm config get ignore-scripts)" = "true" ] || finish setup_failure "scripts not disabled in acquisition"
    [ -f /fixture/package-lock.json ] || finish setup_failure "fixture has no committed lockfile"
    mkdir -p "$HOME/app" && cp -r /fixture/. "$HOME/app/"
    cd "$HOME/app"
    step fill-cache 600 npm ci --ignore-scripts || finish infra_network "npm ci (cache fill) failed"
    rm -rf node_modules
    mkdir -p "$OUT/npm-cache" && cp -r "$HOME/.npm/_cacache" "$OUT/npm-cache/"
    tree_digest "$OUT/npm-cache" > "$OUT/cache.digest"
    finish completed "cache filled"
    ;;
  verify)
    [ "$(npm config get offline)" = "true" ] || finish setup_failure "npm not offline"
    [ "$(npm config get ignore-scripts)" = "false" ] || finish setup_failure "lifecycle scripts disabled in execution"
    [ "$(ls /sys/class/net | tr '\n' ' ')" = "lo " ] || finish setup_failure "a network interface other than lo is present"
    [ "$(cat "$OUT/fixture.digest")" = "${EXPECT_FIXTURE_DIGEST:-}" ] || finish setup_failure "fixture digest does not match the expected snapshot"
    [ -d /inputs/npm-cache/_cacache ] || finish setup_failure "npm cache input missing"
    tree_digest /inputs/npm-cache > "$OUT/cache-input.digest"
    [ "$(cat "$OUT/cache-input.digest")" = "${EXPECT_CACHE_DIGEST:-}" ] || finish setup_failure "npm cache digest does not match"
    mkdir -p "$HOME/app" "$HOME/.npm" && cp -r /fixture/. "$HOME/app/" && cp -r /inputs/npm-cache/_cacache "$HOME/.npm/"
    cd "$HOME/app"
    if [ -f /inputs/repair.patch ]; then
      sha256sum /inputs/repair.patch | cut -d' ' -f1 > "$OUT/patch.sha256"
      [ "$(cat "$OUT/patch.sha256")" = "${EXPECT_PATCH_DIGEST:-}" ] || finish setup_failure "patch digest does not match the reviewed patch"
      ( cd /fixture && find test -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum ) > /tmp/tests-before
      step patch 30 git apply --whitespace=nowarn /inputs/repair.patch || finish setup_failure "patch does not apply to the fixture"
      ( find test -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum ) > /tmp/tests-after
      cmp -s /tmp/tests-before /tmp/tests-after || finish test_integrity_violation "the patch changed test files"
      echo "unchanged" > "$OUT/tests-integrity.txt"
    else
      echo none > "$OUT/patch.sha256"
    fi
    tree_digest "$HOME/app" > "$OUT/input-tree.digest"
    step install 300 npm ci --offline --no-audit --no-fund || finish check_failed "install"
    step build 120 npm run build || finish check_failed "build"
    step test 120 npm test || finish check_failed "test"
    mkdir -p "$OUT/css" && cp dist/*.css "$OUT/css/" 2>/dev/null
    step oracle 60 node /harness/css-oracle.mjs "$OUT/css" /harness/expected.json "$OUT/oracle.json" || finish check_failed "oracle"
    finish passed "all required checks passed"
    ;;
  *) finish setup_failure "unknown mode" ;;
esac
