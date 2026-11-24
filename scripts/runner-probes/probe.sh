#!/usr/bin/env bash
# REVENANT runner limit probes. Runs inside a container started with the runner's exact isolation arguments
# (apps/api/src/runner/docker-args.ts, execute phase), mounted read-only at /harness. Each probe tries to exceed one
# limit and prints key=value facts. The host-side script decides pass or fail. No probe needs the network.
set -u
PROBE="${1:?probe}"
case "$PROBE" in
  identity)
    echo "uid=$(id -u)"; echo "gid=$(id -g)"
    echo "cap_eff=$(awk '/^CapEff/ {print $2}' /proc/self/status)"
    echo "cap_bnd=$(awk '/^CapBnd/ {print $2}' /proc/self/status)"
    echo "no_new_privs=$(awk '/^NoNewPrivs/ {print $2}' /proc/self/status)"
    echo "net=$(ls /sys/class/net | tr '\n' ' ')"
    echo "seccomp=$(awk '/^Seccomp:/ {print $2}' /proc/self/status)"
    ;;
  cgroup)
    echo "memory_max=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo missing)"
    echo "memory_swap_max=$(cat /sys/fs/cgroup/memory.swap.max 2>/dev/null || echo missing)"
    echo "pids_max=$(cat /sys/fs/cgroup/pids.max 2>/dev/null || echo missing)"
    echo "cpu_max=$(cat /sys/fs/cgroup/cpu.max 2>/dev/null || echo missing)"
    echo "nofile=$(ulimit -n)"
    echo "cgroup_v2=$([ -f /sys/fs/cgroup/cgroup.controllers ] && echo yes || echo no)"
    ;;
  filesystem)
    touch /usr/revenant-probe 2>/dev/null; echo "rootfs_write_exit=$?"
    touch /etc/revenant-probe 2>/dev/null; echo "etc_write_exit=$?"
    touch /harness/revenant-probe 2>/dev/null; echo "harness_write_exit=$?"
    touch /tmp/revenant-probe 2>/dev/null; echo "tmp_write_exit=$?"
    touch /home/node/revenant-probe 2>/dev/null; echo "home_write_exit=$?"
    echo "tmp_size_kib=$(df -k /tmp | awk 'NR==2 {print $2}')"
    ;;
  network)
    node -e "
      const net = require('net'), dns = require('dns');
      const s = net.connect({ host: '1.1.1.1', port: 443, timeout: 3000 });
      s.on('connect', () => { console.log('tcp_egress=open'); s.destroy(); next(); });
      s.on('error', (e) => { console.log('tcp_egress=blocked ' + e.code); next(); });
      s.on('timeout', () => { console.log('tcp_egress=timeout'); s.destroy(); next(); });
      function next() { dns.lookup('registry.npmjs.org', (e, a) => console.log(e ? 'dns=blocked ' + e.code : 'dns=resolved ' + a)); }
    "
    ;;
  memory)
    # Allocate and touch 64 MiB at a time. Expected: the kernel OOM-kills the container near the 2 GiB limit.
    node -e "
      const keep = []; let mib = 0;
      for (;;) { const b = Buffer.alloc(64 * 1024 * 1024, 1); keep.push(b); mib += 64; console.log('allocated_mib=' + mib); }
    " 2>&1 | tail -n 3
    echo "oom_kill=$(awk '$1 == "oom_kill" {print $2}' /sys/fs/cgroup/memory.events)"
    echo "memory_probe_finished=1"
    ;;
  pids)
    # Spawn sleeping processes until the kernel refuses. Expected: refusal below the 512-process limit.
    node -e "
      const { spawn } = require('child_process'); let n = 0, done = false;
      function one() {
        if (done) return;
        if (n >= 2000) { console.log('spawned=' + n + ' refused=none'); done = true; process.exit(0); }
        let c;
        try { c = spawn('sleep', ['60'], { stdio: 'ignore' }); } catch (e) { console.log('spawned=' + n + ' refused=' + e.code); done = true; process.exit(0); }
        c.on('error', (e) => { if (!done) { console.log('spawned=' + n + ' refused=' + e.code); done = true; process.exit(0); } });
        c.on('spawn', () => { n++; setImmediate(one); });
      }
      one();
      setTimeout(() => { if (!done) { console.log('spawned=' + n + ' refused=timeout'); process.exit(0); } }, 60000);
    "
    echo "pids_max_events=$(awk '$1 == "max" {print $2}' /sys/fs/cgroup/pids.events)"
    ;;
  cpu)
    # Four busy threads for 3 s of wall time. Expected: about 2 CPUs of work at most (cpu_ratio <= about 2.1).
    node -e "
      const { Worker } = require('worker_threads');
      const t0 = Date.now(), u0 = process.cpuUsage();
      const src = 'const e = Date.now() + 3000; while (Date.now() < e) {} ';
      let left = 4;
      for (let i = 0; i < 4; i++) new Worker(src, { eval: true }).on('exit', () => {
        if (--left) return;
        const u = process.cpuUsage(u0), wall = (Date.now() - t0) / 1000;
        console.log('wall_s=' + wall.toFixed(2)); console.log('cpu_s=' + ((u.user + u.system) / 1e6).toFixed(2));
        console.log('cpu_ratio=' + (((u.user + u.system) / 1e6) / wall).toFixed(2));
      });
    "
    ;;
  tmpfs)
    dd if=/dev/zero of=/tmp/fill bs=1M count=400 2>&1 | tail -n 1
    echo "tmp_written_kib=$(du -k /tmp/fill | cut -f1)"
    ;;
  volume)
    # /home/node is a Docker volume. Docker local volumes have no size option on overlay2/ext4, so this measures
    # only that no small quota stops a 300 MiB write. It does not prove an upper bound.
    dd if=/dev/zero of=/home/node/fill bs=1M count=300 2>&1 | tail -n 1
    echo "home_written_kib=$(du -k /home/node/fill | cut -f1)"
    ;;
  *) echo "unknown probe"; exit 2 ;;
esac
