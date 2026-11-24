# Deployment files (prepared, not deployed)

Nothing here has been run on a server. The steps, costs and approvals are in [docs/deployment-plan.md](../docs/deployment-plan.md).

| File | Installs as | Purpose |
|---|---|---|
| `Caddyfile` | `/etc/caddy/Caddyfile` | HTTPS for the approved host name; proxies to `127.0.0.1:4180`; 16 KB body limit; access log rotation |
| `revenant.service` | `/etc/systemd/system/revenant.service` | Runs the API as user `revenant`, with systemd hardening and its rootless Docker socket |
| `journald-revenant.conf` | `/etc/systemd/journald.conf.d/revenant.conf` | Caps server logs at 200 MB and 30 days |
| `revenant.env.example` | `/etc/revenant/revenant.env` (values filled on the host, mode 0640) | Public host, proxy trust, database path, token |

## Acceptance on the host (all must pass before the URL is submitted)

1. `node scripts/probe-runner-limits.ts --out probe.json`, as user `revenant` against its rootless Docker. All probes must pass: uid, capabilities, no_new_privs, seccomp, loopback only, cgroup v2, memory OOM kill, the 512-process refusal, 2 CPUs, read-only root, 256 MiB `/tmp`, no egress, no DNS. **Rootless Docker can lack cgroup delegation for some controllers**. If a probe fails, do not deploy. Fix the delegation (`systemd` `Delegate=cpu cpuset io memory pids` for `user@.service`), or fall back to the plan's alternatives.
2. `node scripts/check-runner-storage.ts` passes 8/8: bounded extraction (a 96 MiB output is refused under a 64 MiB budget, with nothing kept) and the owner-labelled sweep.
3. With the service running, run each script on its **own** data directory, never the server's `/var/lib/revenant/runner`. The scripts lock the directory they use, and refuse with exit code 3 if another controller owns it.
   - `node scripts/verify-demo.ts 3 --data-dir /var/lib/revenant/acceptance/verify` gives 3 restored.
   - `node scripts/verify-demo-negative.ts --data-dir /var/lib/revenant/acceptance/negative` gives still_failing.
   - `node scripts/verify-demo.ts 1 --data-dir /var/lib/revenant/runner` must **refuse** while the service runs. This checks that the server's directory is protected.
4. From the owner's machine: `node scripts/accept-web.mjs --base https://<host>`, and one live import.
5. Record the results, host, Docker version and image IDs in `docs/build-log.md`.
