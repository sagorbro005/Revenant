# Shared helpers for the harness. REVENANT-owned. Sourced by acquire.sh and execute.sh.
# Each step writes out/steps/<name>.{log,exit,time,sha256}. Logs are capped at 1 MiB; the digest covers the full log.
set -uo pipefail

OUT="$HOME/out"
mkdir -p "$OUT/steps"
LOG_CAP=1048576

# step <name> <timeout-seconds> <argv...>   (returns the command's exit code)
step() {
  local name="$1" limit="$2"; shift 2
  local full="/tmp/step-$name.full.log"
  local start end code
  start=$(date -u +%s.%N)
  printf '+ %s\n' "$*" > "$full"
  timeout --kill-after=10 "$limit" "$@" >> "$full" 2>&1
  code=$?
  end=$(date -u +%s.%N)
  echo "$code" > "$OUT/steps/$name.exit"
  awk -v s="$start" -v e="$end" 'BEGIN { printf "%.1f\n", e - s }' > "$OUT/steps/$name.time"
  sha256sum "$full" | cut -d' ' -f1 > "$OUT/steps/$name.sha256"
  head -c "$LOG_CAP" "$full" > "$OUT/steps/$name.log"
  if [ "$(stat -c %s "$full")" -gt "$LOG_CAP" ]; then
    printf '\n[truncated at %s bytes; full log sha256 in %s.sha256]\n' "$LOG_CAP" "$name" >> "$OUT/steps/$name.log"
  fi
  echo "$name" >> "$OUT/steps/ORDER"
  return "$code"
}

# stop <category> <reason>: records the stopping point and exits 0 (the controller reads the files).
stop() {
  printf '%s\n' "$1" > "$OUT/stopped_category"
  printf '%s\n' "$2" > "$OUT/stopped_reason"
  exit 0
}

record_env() {
  {
    echo "date_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "node=$(node -v)"
    echo "npm=$(npm -v)"
    echo "uid=$(id -u) gid=$(id -g)"
    echo "kernel=$(uname -r)"
    echo "os=$(. /etc/os-release && echo "$PRETTY_NAME")"
    echo "python3=$(python3 --version 2>&1 || echo missing)"
    echo "gxx=$(g++ --version 2>/dev/null | head -n 1 || echo missing)"
    echo "make=$(make --version 2>/dev/null | head -n 1 || echo missing)"
    echo "git=$(git --version 2>/dev/null || echo missing)"
    echo "node_headers_common_gypi=$( [ -f /usr/local/include/node/common.gypi ] && echo present || echo missing )"
    echo "node_headers_node_h=$( [ -f /usr/local/include/node/node.h ] && echo present || echo missing )"
    echo "net_interfaces=$(ls /sys/class/net | tr '\n' ' ')"
    echo "cpu_quota=$(cat /sys/fs/cgroup/cpu.max 2>/dev/null || echo unknown)"
    echo "memory_max=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo unknown)"
    echo "pids_max=$(cat /sys/fs/cgroup/pids.max 2>/dev/null || echo unknown)"
    echo "capabilities_effective=$(grep CapEff /proc/self/status | awk '{print $2}')"
    echo "no_new_privs=$(grep NoNewPrivs /proc/self/status | awk '{print $2}')"
    echo "env_names=$(env | cut -d= -f1 | sort | tr '\n' ' ')"
  } > "$OUT/environment.txt"
}
