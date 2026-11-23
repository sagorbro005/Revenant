# Deployment plan (not executed)

Status: **plan only, November 23, 2026.** Nothing has been provisioned, published or paid for. Every step marked **[approval]** needs the owner's explicit approval for that action (steering rule 9).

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

These are not built yet:

1. **Rate limits.** Per-IP limits on `POST /api/imports` and `POST /api/demo/verifications`. Verification is single-flight today, but there is no cooldown.
2. **Host handling.** The API rejects any `Host` header that is not a loopback name (`forbidden_host`) and requires `Origin` to match `Host`. Behind Caddy, the public hostname must be explicitly configurable (for example `REVENANT_PUBLIC_HOST`), with tests. Do not relax the check to "any host". The server keeps binding to 127.0.0.1.
3. **GitHub quota.** A server-side, read-only, fine-grained `GITHUB_TOKEN` **[approval: creating a token]**. Without it, every judge shares 60 requests an hour from the server's IP. A small import uses about 6 to 12 of them.
4. **Disk bounds.** Cap the stored verifications and retained logs, for example by keeping the last 50. Rotate the server log.
5. **Docker access.** Membership in the `docker` group is root-equivalent. Use rootless Docker for the service user, then confirm that the runner's limits (`--memory`, `--pids-limit`, `--cpus`, `--read-only`, `--user`) still apply. If they do not, give the service user a fixed wrapper that runs only the commands `docker-args.ts` builds.
6. **Platform checks.** Check on the deployment image that `better-sqlite3` loads after `npm ci --ignore-scripts`. Only the Windows build has been checked. Also check that `pinnedImageId()` and the container's image ID agree under the Linux image store.

## Steps

1. **[approval: AWS spend]** Create one Lightsail Linux instance (4 GB, Ubuntu LTS) and attach a static IP.
2. **[approval: domain or hostname]** Choose the hostname. Either a domain the owner controls (a DNS A record), or a free wildcard-DNS name for the static IP (for example `<ip>.sslip.io`; check that it works with Let's Encrypt before relying on it).
3. Install Node.js 24.22.3, Docker Engine and Caddy. Create a service user `revenant` with rootless Docker.
4. Pull the runner image by its index digest: `docker pull node:24.22.3-bookworm@sha256:9d266751…7496`. The index includes `linux/amd64`, checked November 23. Do not pull by tag.
5. **[approval: public repository]** Clone the frozen release tag. Run `npm ci --ignore-scripts`, `npm test`, `npm run typecheck` and `npm run build:web`.
6. Write a systemd unit for `npm run serve` as `revenant`, with `REVENANT_DB=/var/lib/revenant/revenant.db`, the hostname setting and `GITHUB_TOKEN` from an environment file readable only by `revenant` (mode 600, never in the repository). Set it to restart on failure.
7. Configure Caddy: HTTPS for the hostname, proxying to `127.0.0.1:4180`. Keep the app's CSP and security headers; do not let Caddy override them.
8. Firewall: allow only 22 (SSH, restricted to the owner's IP) and 80/443.
9. Turn on automatic Lightsail snapshots (daily, keep 7).
10. Run acceptance on the host:
    - `node scripts/verify-demo.ts 3` (3 restored);
    - `node scripts/verify-demo-negative.ts` (still_failing);
    - from the owner's machine: `node scripts/smoke-web.mjs` against the build, and `node scripts/accept-web.mjs --base https://<host>`;
    - one live import.

    Record the results, the host and the image IDs in `docs/build-log.md`. The receipts must say which host produced them.
11. Freeze: tag the deployed commit. Do not redeploy during judging except for an outage fix, and record any redeploy.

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
