#!/usr/bin/env bash
# Preflight: runs in the pinned image with execution flags (no network). No repository code is present.
source /harness/lib.sh
record_env
ls -1 /usr/local/include/node | head -n 50 > "$OUT/node-headers-listing.txt"
grep -E "^ *'(target_defaults|cflags_cc)'|std=" /usr/local/include/node/common.gypi | head -n 10 > "$OUT/common-gypi-cxx-std.txt" 2>&1 || true
python3 -c "import sys; print(sys.version)" > "$OUT/python.txt" 2>&1
python3 -c "import distutils; print('distutils available')" >> "$OUT/python.txt" 2>&1 || echo "distutils unavailable" >> "$OUT/python.txt"
echo completed > "$OUT/stopped_category"
