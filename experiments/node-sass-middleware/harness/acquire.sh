#!/usr/bin/env bash
# Acquisition phase. Network on, npm lifecycle scripts OFF (npm_config_ignore_scripts=true from the controller).
# Runs only REVENANT commands: git, npm (scripts disabled), curl, tar, node /harness/*.mjs. No repository code executes.
# Usage: acquire.sh before | acquire.sh after
source /harness/lib.sh
MODE="${1:?mode}"
SHA=f6c19edc966b73805c16755aabd201eef4fcc377
TREE=6446a2e17abe255433918fec34303ba3e65805a0
REPO=https://github.com/sass/node-sass-middleware.git
BINDING_BASE=https://github.com/sass/node-sass/releases/download/v9.0.0
record_env
[ "$(npm config get ignore-scripts)" = "true" ] || stop setup_failure "lifecycle scripts are not disabled in acquisition"

if [ "$MODE" = before ]; then
  step clone 300 git clone --quiet --no-checkout "$REPO" "$HOME/src" || stop infra_network "git clone failed"
  step checkout 60 git -C "$HOME/src" -c advice.detachedHead=false checkout --quiet --detach "$SHA" || stop setup_failure "pinned commit not found"
  [ "$(git -C "$HOME/src" rev-parse HEAD)" = "$SHA" ] || stop setup_failure "HEAD is not the pinned commit"
  [ "$(git -C "$HOME/src" rev-parse 'HEAD^{tree}')" = "$TREE" ] || stop setup_failure "tree SHA mismatch"
  bad=0
  while read -r blob path; do
    [ "$(git -C "$HOME/src" rev-parse "HEAD:$path")" = "$blob" ] || { echo "MISMATCH $path" >> "$OUT/blob-check.txt"; bad=1; }
  done < /harness/expected-blobs.txt
  echo "verified $(wc -l < /harness/expected-blobs.txt) blobs, tree $TREE, commit $SHA" >> "$OUT/blob-check.txt"
  [ "$bad" = 0 ] || stop setup_failure "blob SHA mismatch"
  git -C "$HOME/src" archive --format=tar -o "$OUT/source.tar" HEAD
  for f in .npmrc .yarnrc .yarnrc.yml package-lock.json npm-shrinkwrap.json yarn.lock; do
    git -C "$HOME/src" cat-file -e "HEAD:$f" 2>/dev/null && echo "present: $f" >> "$OUT/repo-config-files.txt"
  done
  echo "checked .npmrc .yarnrc .yarnrc.yml package-lock.json npm-shrinkwrap.json yarn.lock" >> "$OUT/repo-config-files.txt"

  mkdir -p "$HOME/resolve" && tar -xf "$OUT/source.tar" -C "$HOME/resolve"
  cd "$HOME/resolve"
  date -u +%Y-%m-%dT%H:%M:%SZ > "$OUT/resolution-time-utc.txt"
  step resolve 600 npm install --package-lock-only --ignore-scripts --no-audit --no-fund || stop infra_network "lockfile resolution failed"
  cp package-lock.json "$OUT/package-lock.json"
  { echo "registry=$(npm config get registry)"; echo "npm=$(npm -v)"; echo "node=$(node -v)"; echo "resolved_at_utc=$(cat "$OUT/resolution-time-utc.txt")"; } > "$OUT/resolution.txt"
  step lock-check 60 node /harness/lock-check.mjs single "$OUT/package-lock.json" "$OUT/lock-report.json" || stop setup_failure "lockfile check failed"
  step fill-cache 900 npm ci --ignore-scripts --no-audit --no-fund || stop infra_network "npm ci (cache fill) failed"
  mkdir -p "$OUT/inspect"
  for f in scripts/install.js scripts/build.js lib/extensions.js package.json; do
    cp "node_modules/node-sass/$f" "$OUT/inspect/node-sass-$(echo "$f" | tr '/' '_')"
  done
  cp node_modules/node-gyp/package.json "$OUT/inspect/node-gyp_package.json"
  rm -rf node_modules
  tar -C "$HOME" -cf "$OUT/npm-cache.tar" .npm/_cacache
  step binding-115 300 curl -fsSL --proto '=https' --max-filesize 10000000 -o "$OUT/linux-x64-115_binding.node" "$BINDING_BASE/linux-x64-115_binding.node" || stop infra_network "Node 20 binding download failed"
  curl -s -o /dev/null -w '%{http_code}\n' --proto '=https' "$BINDING_BASE/linux-x64-137_binding.node" > "$OUT/binding-137-http-status.txt"
  (cd "$OUT" && sha256sum source.tar package-lock.json npm-cache.tar linux-x64-115_binding.node > SHA256SUMS)
  echo completed > "$OUT/stopped_category"
  exit 0
fi

if [ "$MODE" = after ]; then
  (cd /inputs && sha256sum -c --quiet SHA256SUMS) > "$OUT/input-check.txt" 2>&1 || stop setup_failure "input digest mismatch"
  mkdir -p "$HOME/app" && tar -xf /inputs/source.tar -C "$HOME/app"
  tar -xf /inputs/npm-cache.tar -C "$HOME"
  cd "$HOME/app"
  step patch-check 30 git apply --check /inputs/repair.patch || stop setup_failure "patch does not apply"
  step patch-apply 30 git apply /inputs/repair.patch || stop setup_failure "patch apply failed"
  cp /inputs/package-lock.json package-lock.json
  date -u +%Y-%m-%dT%H:%M:%SZ > "$OUT/resolution-time-utc.txt"
  step resolve 600 npm install --package-lock-only --ignore-scripts --no-audit --no-fund || stop infra_network "lockfile derivation failed"
  cp package-lock.json "$OUT/package-lock.json"
  { echo "registry=$(npm config get registry)"; echo "npm=$(npm -v)"; echo "node=$(node -v)"; echo "resolved_at_utc=$(cat "$OUT/resolution-time-utc.txt")"; echo "derived_from_sha256=$(sha256sum /inputs/package-lock.json | cut -d' ' -f1)"; } > "$OUT/resolution.txt"
  step lock-check 60 node /harness/lock-check.mjs derive /inputs/package-lock.json "$OUT/package-lock.json" "$OUT/lock-report.json" || stop setup_failure "derived lockfile changed unrelated packages"
  step fill-cache 900 npm ci --ignore-scripts --no-audit --no-fund || stop infra_network "npm ci (cache fill) failed"
  rm -rf node_modules
  tar -C "$HOME" -cf "$OUT/npm-cache.tar" .npm/_cacache
  cp /inputs/source.tar "$OUT/source.tar"
  cp /inputs/repair.patch "$OUT/repair.patch"
  (cd "$OUT" && sha256sum source.tar package-lock.json npm-cache.tar repair.patch > SHA256SUMS)
  echo completed > "$OUT/stopped_category"
  exit 0
fi
stop setup_failure "unknown mode $MODE"
