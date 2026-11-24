# Deployment plan (not executed)

Status: **local preparation done; nothing deployed, November 23, 2026.** The safeguards are built and tested locally, the deployment files are in `deploy/`, and the limit probes pass on Docker Desktop. Nothing has been provisioned, published or paid for. Every step marked **[approval]** needs the owner's explicit approval for that action (steering rule 9).

## What has to be hosted

- The submission needs a working HTTPS app that judges can open and run, free to use through judging. Judging closes January 30, 2027, 3:00 a.m. Dhaka time, per the blueprint; this is not re-checked against Devpost.
- The judges' path: import a public repository (read-only GitHub), view the findings with their sources, and run the controlled demo, which needs Docker and the pinned Node 24.22.3 image.
- The MCP server stays local: it accepts only loopback API URLs. Judges use it from a clone against a local API. A hosted MCP target is out of scope.

## Options

Prices are from the Amazon Lightsail pricing page, read November 23, 2026 (US regions, Linux, public IPv4, tax not included): 2 GB / 2 vCPU / 60 GB for **$12 a month**, and 4 GB / 2 vCPU / 80 GB for **$24 a month**. Snapshots cost $0.05 per GB-month. Free-tier eligibility was not checked. [Lightsail pricing](https://aws.amazon.com/lightsail/pricing/)

| | A. One host (recommended for the deadline) | B. API host and a separate runner host (the blueprint's target) |
|---|---|---|
| Shape | One 4 GB instance runs the API, Caddy, Docker and the runner controller, as it does locally today | 2 GB API host plus 4 GB runner host |
| Code needed | Deployment configuration and the hardening below | Also a worker service, a job queue and an authenticated API-to-worker channel. None of these exist; at least 2 to 3 days. |
| Isolation | Fixture containers run on the API host (offline, non-root, read-only, no capabilities). Only REVENANT's own synthetic fixture ever runs. Imported repository code never runs. | A container escape cannot reach the API or its database |
| Cost, Dec 1 to Jan 31 | about $48 plus about $4 a month for snapshots: **about $56** | about $72 plus snapshots: **about $80** |

**Recommendation: A**, with the limitation stated in the README and in the judges' notes. The runner executes only the labelled synthetic fixture, and REVENANT never runs imported code. Move to B only if time remains after the submission is complete.

## Required before any public deployment (code work, local, no cost)

Status after November 23, 2026 (local work, tested locally; nothing deployed):

1. **Rate limits: built.** In-memory, fixed-window limits, applied before validation, so invalid requests count too. Imports: 6 per 10 minutes per client and 60 per hour in total. Verifications: 3 per 10 minutes per client and 30 per hour in total. A refusal is 429 `too_many_requests` with `Retry-After`. The key table is capped at 10,000 clients; beyond that, new clients are refused. A restart resets the counters. The client address comes from `X-Forwarded-For` only when `REVENANT_TRUST_PROXY=loopback` is set and the direct peer is 127.0.0.1 or ::1. Otherwise it is the peer address. Verification also stays single-flight.
2. **Host handling: built.** `REVENANT_PUBLIC_HOST` (a bare DNS name, validated) is accepted alongside the loopback names. Every other host gets `forbidden_host`, and `Origin` must still match `Host`. The server still binds to 127.0.0.1.
3. **GitHub quota: open.** A server-side, read-only, fine-grained `GITHUB_TOKEN` **[approval: creating a token]**. Without it, every judge shares 60 requests an hour from the server's IP. One live import of `sass/node-sass-middleware` used 6 requests in the acceptance pass.
4. **Storage bounds: built.** See the table below.
5. **Resource limits: verified on Docker Desktop only.** `scripts/probe-runner-limits.ts` runs 21 probes in containers built by the runner's own `dockerRunArgs()`. All 21 pass on this machine; results are below. **Not verified on the deployment platform** (Linux, rootless Docker), which is not provisioned. The probes are step 1 of the host acceptance in `deploy/README.md`, and any failure blocks deployment. Membership in the `docker` group is root-equivalent, so the service user uses rootless Docker.
6. **Platform checks: open.** Check on the host that `better-sqlite3` loads after `npm ci --ignore-scripts`; only Windows has been checked. Check that `pinnedImageId()` equals the containers' image ID under the Linux image store; on Docker Desktop both are the index digest `sha256:9d2667…7496`.

### Storage bounds (`apps/api/src/safeguards.ts`, `DEFAULT_BOUNDS`)

| What | Bound | When reached | Worst case under the bound |
|---|---|---|---|
| Imports (collections in SQLite) | 300 collections; database plus WAL at most 1 GiB; at least 1 GiB free | New imports refused: 507 `storage_limit_reached` or `insufficient_storage`. **Nothing is deleted.** | One collection holds at most 30 files of 100 KiB plus 100 commits with messages capped at 8 KiB: about 4 MiB. The 1 GiB database cap is the binding limit. |
| Verification records and retained logs | Newest 100 records of the current format, each with its logs | The oldest are deleted after each run, with their logs. Records written before log retention (format 1) are never touched by the app. | 7 steps × 256 KiB of log plus the record: about 2 MiB each, about 200 MiB in total |
| npm cache | One cache, at most 512 MiB | Caches for other lockfiles are removed before a new acquisition. An oversized acquisition is a setup failure and is not kept. | 512 MiB (measured cache: 1.7 MB on disk with the record) |
| Run outputs extracted from a container | **Extraction budget** per run: 64 MiB for execution, 768 MiB for acquisition. Enforced **during** the copy: `docker cp <container>:/home/node/out -` streams a tar archive, which is counted while it is spooled, and the copy is stopped and killed before the next chunk would cross the budget. The archive is then extracted with strict checks: only directories and regular files under `out/`; no links, devices, `..`, absolute paths or duplicates; checksums verified; a truncated archive or a nonzero `docker cp` exit is rejected. | The run is a setup failure with the reason, and the partial archive and anything extracted are removed | At most the budget for the archive plus the budget for the extracted files: 1.5 GiB during one acquisition, 128 MiB during one execution |
| Free disk before writing | A precondition, **not a quota**: copying starts only with at least 4 GiB plus twice the extraction budget free. Starting a verification also needs 4 GiB free. | Not copied (setup failure), or 507 `insufficient_storage` | n/a |
| Data-directory ownership | One controller per runner data directory, through an exclusive lock file with a heartbeat. A second controller (server or script) refuses before any cleanup. The lock is taken over only when the owner is demonstrably gone: its process no longer exists on this host, or no heartbeat for 60 s. | Refused: the server serves the demo read-only, and a script exits 3 | n/a |
| Failed-run leftovers | Work directory removed after every run, success or failure. Leftovers of a demonstrably abandoned owner are removed only by the controller that then holds the lock: its work directories, plus containers and volumes **labelled with this data directory and the old owner's token**. Another directory's runs, the current owner's own stopped containers (still being copied) and unlabelled containers are never touched. | Abandoned containers are removed even if still running (their owner is gone). Docker refuses to remove a volume in use. | Until the next claim: one abandoned run's volume |
| Container `/tmp` | 256 MiB tmpfs (verified) | Writes fail | 256 MiB of memory |
| Container `/home/node` volume (**separate limitation**) | **No quota**: Docker local volumes have none on overlay2/ext4 (a 300 MiB write succeeded). The extraction budget limits what is copied **out**, not what a run writes **inside** its volume. | Bounded in practice only by the free disk at the start, and the 10-minute wall time | Up to the free disk of the Docker data root. The fixture is REVENANT's own code; imported code never runs. A size-limited volume (for example an XFS project quota, or a loop-mounted filesystem per run) would close this; not built. |
| Server log | journald: 200 MB, 30 days (`deploy/journald-revenant.conf`); Caddy access log: 5 × 20 MiB | Rotation | 300 MB |

### Resource-limit probes on this machine (November 23, 2026)

`node scripts/probe-runner-limits.ts`. Docker 29.9.2, Docker Desktop (WSL2 kernel 6.18.58.1), cgroup v2 (cgroupfs), seccomp builtin profile. **21/21 passed.**

| Limit | Observed |
|---|---|
| Identity | uid 1000, gid 1000; CapEff and CapBnd 0; NoNewPrivs 1; seccomp mode 2; only `lo` |
| cgroup values | memory.max 2147483648; memory.swap.max 0; pids.max 512; cpu.max `200000 100000`; nofile 4096 |
| Memory | Allocation stopped at 1984 MiB. The kernel OOM-killed the allocating process: Docker OOMKilled=true, cgroup oom_kill=1. **The container itself exited 0.** |
| Processes | 504 processes spawned, then EAGAIN |
| CPU | 4 busy threads used 6.47 s of CPU in 3.21 s: ratio 2.02 |
| Filesystem | `/usr`, `/etc` and `/harness` not writable; `/tmp` capped at 256 MiB (a 400 MiB write stopped at 262144 KiB) |
| Network | TCP to 1.1.1.1: ENETUNREACH; DNS: EAI_AGAIN |

The memory probe found a real gap, which is now fixed. Before, a run whose process was OOM-killed could exit normally and be read as an ordinary check failure. The harness now records the cgroup `memory.events oom_kill` and `pids.events max` counters on every exit path, and the controller reads Docker's `OOMKilled`. Any limit event, or a missing counter, is a setup failure (FC-1: a run that reaches a limit is never a result). Parser tests cover each case.

## Steps

1. **[approval: AWS spend]** Create one Lightsail Linux instance (4 GB, Ubuntu LTS) and attach a static IP.
2. **[approval: domain or hostname]** Choose the hostname. Either a domain the owner controls (a DNS A record), or a free wildcard-DNS name for the static IP (for example `<ip>.sslip.io`; check that it works with Let's Encrypt before relying on it).
3. Install Node.js 24.22.3, Docker Engine and Caddy. Create a service user `revenant` with rootless Docker.
4. Pull the runner image by its index digest: `docker pull node:24.22.3-bookworm@sha256:9d266751…7496`. The index includes `linux/amd64`, checked November 23. Do not pull by tag.
5. **[approval: public repository]** Clone the frozen release tag. Run `npm ci --ignore-scripts`, `npm test`, `npm run typecheck` and `npm run build:web`.
6. Install `deploy/revenant.service` and `deploy/journald-revenant.conf`. Fill `/etc/revenant/revenant.env` from `deploy/revenant.env.example` (mode 0640, never in the repository).
7. Install `deploy/Caddyfile` with the approved hostname. The Caddyfile has not been validated: run `caddy validate` on the host first.
8. Firewall: allow only 22 (SSH, restricted to the owner's IP) and 80/443.
9. Turn on automatic Lightsail snapshots (daily, keep 7).
10. Run `node scripts/probe-runner-limits.ts` as user `revenant`. **All probes must pass, or stop here.**
11. Run acceptance on the host:
    - `node scripts/check-runner-storage.ts` (8/8);
    - `node scripts/verify-demo.ts 3 --data-dir /var/lib/revenant/acceptance/verify` (3 restored);
    - `node scripts/verify-demo-negative.ts --data-dir /var/lib/revenant/acceptance/negative` (still_failing);
    - `node scripts/verify-demo.ts 1 --data-dir /var/lib/revenant/runner` while the service runs (must refuse, exit 3);
    - from the owner's machine: `node scripts/smoke-web.mjs` against the build, and `node scripts/accept-web.mjs --base https://<host>`;
    - one live import.

    Record the results, the host and the image IDs in `docs/build-log.md`. The receipts must say which host produced them.
12. Freeze: tag the deployed commit. Do not redeploy during judging except for an outage fix, and record any redeploy.

## Operating through judging

- Check once a day: health endpoint, one demo verification, free disk.
- Watch the cost in the Lightsail console. A billing alarm needs **[approval]**.
- After judging (after January 30, 2027), delete the instance, its snapshots and the static IP. An unattached static IP is billed.

## Risks

| Risk | Mitigation |
|---|---|
| Rootless Docker does not enforce a runner limit | Test step 5 of the required work first. If a limit cannot be enforced, use the wrapper, or option B. |
| The GitHub quota is exhausted during judging | Server token. The UI already reports `rate_limited` with partial coverage. |
| Judges trigger many verifications | Single-flight plus the planned per-IP cooldown |
| The instance is lost | Daily snapshots. The repository and the fixture can be rebuilt from the tag. |
| Windows-only checks so far | Step 10 repeats every check on Linux before the URL is submitted |
