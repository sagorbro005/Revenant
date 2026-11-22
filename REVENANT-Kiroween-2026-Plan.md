# REVENANT Kiroween 2026 build and submission plan

**Evidence-Gated Software Resurrection Engine**

REVENANT helps maintainers recover abandoned GitHub software. It finds the last revision with evidence of working, shows what broke at the current revision, proposes the smallest supported repair, and runs the checks that decide whether the repair worked.

**Product promise.** If REVENANT presents a fact, the reader can inspect the record that supports that exact statement. Historical intent stays unknown when the available records fail to establish it.

**First release.** Read public GitHub repositories, analyze Node.js and TypeScript projects, and verify one repeatable modernization on a controlled repository. Enter **Resurrection**. The flagship demo brings a broken Sass asset pipeline back to life on Node.js 24 by migrating away from the retired Node Sass compiler.

## 1. Kiroween rules and entry plan

### Calendar

Dates below use Dhaka time. Devpost's clock controls the deadline. The build plan uses November 21 through December 4, fourteen calendar dates with a partial first day. [Devpost schedule](https://kiroween.devpost.com/details/dates) · [Official rules §1](https://kiroween.devpost.com/rules)

| Event | Dhaka time | Pacific reference |
|---|---|---|
| Registration opened | October 13, 2026, 9:30 p.m. | Oct 13, 8:30 a.m. PDT |
| Build and submission window opened | October 30, 2026, 10:00 p.m. | Oct 30, 9:00 a.m. PDT |
| Deadline to request Kiro credits | December 2, 2026, 2:00 a.m. | Dec 1, noon PST |
| Internal target for final submission | **December 4, 2026, 8:00 p.m.** | Dec 4, 6:00 a.m. PST |
| Registration and submission close | **December 5, 2026, 4:00 a.m.** | Dec 4, 2:00 p.m. PST |
| Judging opens | December 17, 2026, 3:00 a.m. | Dec 16, 1:00 p.m. PST |
| Judging closes | January 30, 2027, 3:00 a.m. | Jan 29, 1:00 p.m. PST |
| Winners expected | Around February 3, 2027, 11:00 p.m. | Feb 3, 9:00 a.m. PST |

### Eligibility and ownership

- Join through Devpost. Individuals must be of local age of majority. Teams are limited to three eligible members. Existing legal organizations can enter. Teams and organizations appoint an eligible representative. Eligible individuals can belong to multiple teams or enter individually. Check each entrant's residence and applicable restrictions, sponsor and judging relationships, and conflicts under §3. The November 16 update includes Australia. [Official rules §§2–4](https://kiroween.devpost.com/rules)
- Build REVENANT itself inside the window using Kiro IDE or CLI. If REVENANT implementation began before the opening, resolve eligibility in writing with the hackathon manager before relying on it as an entry. Preserve the actual first commit and build history. Use standard libraries and frameworks, disclose other pre-existing work incorporated, and document license and permission for code, data, assets and integrations. Verify any prior AWS or Devpost support against §4. [Official rules §§4, 11](https://kiroween.devpost.com/rules) · [Event overview and organizer contact](https://kiroween.devpost.com/)
- Make the demo fixture an original, labeled test subject. Distinguish it from the REVENANT source repository. Cite the official history of Node Sass and label the fixture's deliberately broken state. If using a real third-party repository as an additional example, first confirm its license and establish reproducible evidence of its failure and recovery. [Official rules §§4, 7](https://kiroween.devpost.com/rules) · [Sass project announcement](https://sass-lang.com/blog/node-sass-is-end-of-life/)
- Registered participants can request a one-time 4,000-credit grant, subject to review. Have the correct Kiro user or associated AWS account ID and allow 48 business hours. The Resources page describes the Didit government-ID and selfie check for the grant. Redeem by December 4 Pacific time. Redeemed credits expire January 1 at 1:59 p.m. Dhaka time. Check regional Kiro availability before selecting a feature or model. [Devpost resources](https://kiroween.devpost.com/resources) · [Official rules §4](https://kiroween.devpost.com/rules)

### Submission requirements

| Requirement | Deliverable and release check |
|---|---|
| Working app using Kiro | Functioning HTTPS demo with a one-click fixture. Open in a clean browser and complete a fresh run. Provide the app URL and keep access free through judging. Put any judge-only credentials and instructions in the designated Devpost field. |
| Public open-source GitHub repo | Include all functional source, assets and reproducible setup instructions. Pick an OSI-approved license such as MIT if the team owns the code and can use it. Verify that GitHub detects the license and an anonymous clone includes root `.kiro/` and its subdirectories. |
| Category and text | Select Resurrection. Describe the obsolete workflow, the maintainer problem, the actual execution scope and the verified recovery. Use English for all material or provide English translations as required. |
| Demo video | Upload to **public YouTube** and link it in Devpost. Target 2:45. Show the working web app, Kiro integration, and a failing-to-passing outcome. Use original or cleared material and verify the video from a signed-out browser. |
| How Kiro was used | Describe actual specs, steering, hooks, MCP and property-based tests. Include specific decisions, a real regression or failing test if discovered, and links to the corresponding project files. |
| Final submission | Save a draft early. Before the internal deadline, submit and check that Devpost shows it as submitted. Freeze a public release tag and the judging deployment. Rule §5 limits post-deadline submission changes, with narrow organizer-approved exceptions. |

[Devpost submission overview](https://kiroween.devpost.com/#requirements) · [Official rules §§4–5](https://kiroween.devpost.com/rules)

### Judging and optional prizes

Stage one checks theme fit and use of the required tools. Stage two gives equal weight to Potential Impact, Technological Implementation, Design, Innovation/Idea, and Presentation, with 10 points each. A tie triggers fresh judging at 20 points per criterion, increasing the maximum by 10 per subsequent round if needed. Overall prizes are $30,000, $20,000 and $10,000. The four category prizes are $5,000 each. A project can win one overall or category prize and can also win bonus prizes. [Event overview and prize list](https://kiroween.devpost.com/) · [Official rules §§6, 8](https://kiroween.devpost.com/rules)

| Judging criterion | What REVENANT should show |
|---|---|
| Potential Impact | A maintainer can identify the last supported baseline, inspect the failure, and leave with a usable patch and run report. |
| Technological Implementation | Show a Kiro spec tied to an invariant, a hook running its test, and Kiro calling the actual MCP server. |
| Design | One clear workflow from import to verification. Source links, diff and test outcomes stay visible and keyboard accessible. |
| Innovation/Idea | Show an explicit source, an evidence-backed inference, and a question the product leaves unanswered. Show why a real but irrelevant source cannot turn into a fact. |
| Presentation | Lead with the broken build and finish with the recovered artifact. Show the same Node runtime on both sides. |

| Bonus | Eligibility and entry |
|---|---|
| Best Demo | $1,000. Highest Presentation result among qualifying entries in the top 10% overall. The main submission is sufficient. |
| Best Student Project | One per category. $1,500 and one year of Kiro Pro Max. All team members must be enrolled at recognized institutions. Supply the requested LinkedIn, student email, year, degree and school details, with proof if requested. |
| Best Startup Project | $10,000. Confirm founder status and provide LinkedIn and the startup site. |
| Best Ghost of Kiroween Past | $2,000. Confirm 2025 registration, which Devpost verifies. The 2026 project still must be new. |
| Best Kiro Crew App | $1,000. Requires a newly created Crew app, separate public GitHub repo under the matching account, and a feature write-up. The Kiro team reviews qualifying entries from the top 50. A REVENANT MCP server alone does not meet this bonus requirement. |
| Blog Post | 2,000 credits each, up to 100 qualifying entries ranked by score. Publish about Kiro and the build on a third-party blog during the window, mention Kiroween 2026, and link it in the form. |
| Social Blitz | Three months of Kiro Pro+ each, up to five. Publish within the window, begin the public post with `#KiroweenHackathon26`, describe how Kiro affected the build, and link the post. |

Prioritize the main entry and Best Demo. Fit a short technical blog into the final day only after the core submission is ready. Claim eligibility-based bonuses only if the team meets their conditions. [Devpost prizes and bonus requirements](https://kiroween.devpost.com/) · [Devpost resources](https://kiroween.devpost.com/resources) · [Official rules §§4, 6, 8](https://kiroween.devpost.com/rules)

### Remaining official terms

| Sections | What to account for |
|---|---|
| Preamble and §§1–2 | Entry is free and agreement to the rules is part of submission. AWS sponsors and Devpost administers. No late submissions or deadline extensions. |
| §4 | Distinct multiple entries are allowed. Originals, rights and testing obligations apply to each. Entrants select one main category. The other three are Frankenstein for unexpected integrations, Skeleton Crew for a reusable template with two distinct applications, and Costume Contest for a strong Halloween interface. |
| §§7, 10 | Entrants retain their submission IP and grant judging and publicity rights. Section 7 covers promotional use during the submission window and for three years thereafter. Check the publicity terms with every contributor whose name, voice or image appears. |
| §8 | Prizes require winner verification. Prepare to return applicable forms within 10 business days if contacted. Account for tax and banking obligations, and agree who receives and distributes a team prize. |
| §§9, 11–13 | Review the releases and liability provisions, disqualification and cancellation powers, and individual arbitration and New York governing-law provisions where applicable. The rules prevail over conflicting event copy. Request written clarification about ambiguous terms before the deadline. |
| §§14–15 | Devpost terms apply with the event rules controlling conflicts for this event. Review the privacy policies before supplying personal information. |

[Official rules §§7–15](https://kiroween.devpost.com/rules) · [Devpost terms](https://info.devpost.com/terms) · [Devpost privacy policy](https://info.devpost.com/privacy) · [AWS privacy notice](https://aws.amazon.com/privacy/)

## 2. Product requirements

**Primary user.** A maintainer or adopter evaluating a public GitHub project that no longer builds. The key question is which revision the evidence supports, what changed, and what can be demonstrated to work today.

| ID | Feature | Acceptance criterion |
|---|---|---|
| R1 | Import a public GitHub repo | Accept a repository URL or open the demo in one click. Resolve and show the default branch, pinned head SHA and import coverage. Re-import with the same records and verify that history does not grow. Render a partial report on partial source access. |
| R2 | Repository archaeology | Show a clickable history of commits, tags/releases, issues, PRs and CI. Link issues and PRs to commits only where GitHub metadata or Git history establishes the relationship. Show searchable evidence, author, dates and source types. |
| R3 | Last-known-good reconstruction | Show the nearest ancestor with trustworthy, relevant CI or a repeatable historical run, with SHA, checks, runtime where known, and the source. Show the last known good as unknown if evidence is missing or inconclusive. |
| R4 | Evidence and diagnosis | Label every historical or diagnostic assertion STATED, INFERRED or NO EVIDENCE. Show known failures, relevant dependency facts and open issues. Every fact resolves to its source text or recorded observation. Conflicting sources remain inspectable. |
| R5 | Project drift | Compare approved documentation patterns with current configuration or executable imports from the same SHA. Both sides open at their cited lines. Ambiguous adapters, conditional imports and unsupported rules surface with appropriate uncertainty. |
| R6 | Recovery plan | List steps in dependency order, starting with reproducing the failure and then proposing the least invasive supported edit. Every step includes evidence, rationale, expected outcome and proposed verification. |
| R7 | Verified repair | Preview the exact diff, ask the user to run verification and show before/after outcomes. Export the exact tested patch and its verification receipt. Preserve the original working tree and GitHub repository. |
| R8 | Kiro MCP | Install the stdio server in Kiro, discover and call six tools, and return the same validated evidence and repair records as the web app. |

**Execution scope.** Any eligible public repo can be imported for static archaeology within the documented limits. Only the pinned Node fixture profile can run the hosted verification path. Other Node projects get findings and candidate guidance where supported. Other ecosystems get clearly labeled static analysis. Private repositories, other hosts, communication integrations, security scanning and automatic edits or pushes are outside the first release. A downloadable patch is the release handoff. If GitHub write-back is added later, it needs a separate authenticated action approving the exact repo, base SHA and patch hash, with a fresh base check before the write.

## 3. Flagship resurrection

**Target.** Build an original fixture such as `revival-sass-demo`, a small Sass theme compiler with a working browser theme preview when its assets build. Use the actual Node Sass 9 binding in the fixture. Sass retired Node Sass in 2024 and archived its repository. Its published compatibility table includes Node 20. REVENANT restores the ability to compile the same theme on a supported runtime using Dart Sass. Use the project name in explanatory text with due attention to the event's media rules and original artwork for the demo. [Node Sass retirement](https://sass-lang.com/blog/node-sass-is-end-of-life/) · [Node Sass compatibility table](https://github.com/sass/node-sass#node-version-support-policy) · [Dart Sass compile API](https://sass-lang.com/documentation/js-api/functions/compile/) · [Node.js release schedule](https://nodejs.org/en/about/previous-releases)

1. Create the fixture's original source, documented compile contract, sample SCSS and an independent expected CSS assertion. Use GitHub Actions to run build and tests on one pinned Node 20 Linux x64 revision. Publish an optional `v1.0.0` at that SHA after the actual run passes. Label all authored history as a fixture and use actual timestamps.
2. Create a broken head by targeting Node 24 in `package.json` and CI while leaving the legacy compiler import and older documented runtime intact. Record an actual failed build on that revision. Add an issue reproducing the runtime failure and a PR documenting the runtime change. Leave the original compiler choice unexplained so the demo can answer that question honestly.
3. On import, show the older green CI record and the failing head. Cite the exact runtime setting, import or lockfile entry and reproduced failure. Expose two separate facts about the docs and code, then a scoped finding about their mismatch. If the error differs from the expected binding incompatibility, report the actual cause and fix the fixture before recording.
4. Have REVENANT propose the recipe that swaps the dependency, updates the lockfile and replaces the compiler adapter with Dart Sass. Change any affected setup instruction. Keep the test and CI commands, assertions, runtime, SCSS input and expected CSS unchanged across the comparison.
5. Click **Run verification**. Show the unmodified head failing and the patched candidate passing locked installation, build, tests and the independent CSS smoke check in fresh Node 24 sandboxes. Open the generated theme preview and export the patch and receipt.

**Day-one experiment.** Prove this matrix before investing in the dashboard. Use the old runtime only to establish and reproduce the historical fixture baseline in a controlled environment. A pinned Node 20 native binding, source blob hashes and dependency integrity must match the fixture manifest. If offline cache provisioning takes too long, use two prebuilt dependency layers derived from the respective frozen lockfiles. Label that fallback as using locked, prebuilt dependencies, and preserve the same Node 24 base image, commands and independent assertions. If the local runner cannot be ready, use a dedicated, preconfigured runner for the exact same fixture and record real results. A saved report may illustrate a prior run when clearly dated. Keep an actual runnable verification path for judges.

## 4. Technical stack and system boundaries

| Layer | Selection and build approach |
|---|---|
| Web | React, Vite, TypeScript and plain CSS or CSS Modules. Use React Flow for parent edges and clickable milestones, with an equivalent keyboard-friendly timeline. |
| API | Node.js 24 LTS, Fastify and Zod. Serve the SPA and same-origin JSON API from one service. Use npm workspaces, a committed lockfile, strict TypeScript and reproducible builds. [Node.js releases](https://nodejs.org/en/about/previous-releases) |
| Domain and data | Shared TypeScript package for source resolution, claim policy, baseline selection and report views. SQLite using `better-sqlite3`, WAL, foreign keys, migrations and FTS5. One API instance owns the database. Test FTS5 and driver availability on the deployment image first. |
| Repository ingestion | Octokit for GitHub REST metadata and selected file blobs. GitHub data stays read-only. Fetch explicit revisions and record coverage. Keep one hosted ingestion job active initially, with bounded queue, retries and cache. [GitHub commits API](https://docs.github.com/en/rest/commits/commits) · [GitHub workflow runs API](https://docs.github.com/en/rest/actions/workflow-runs) · [GitHub API best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) |
| AI | One server-side Bedrock Converse adapter with a region-available model that supports structured output. Supply only selected evidence, typed candidate facts and allowed action IDs. Local Zod validation remains mandatory. Deterministic retrieval, reporting and the fixture repair recipe work if the model is unavailable. [Bedrock structured outputs](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html) |
| Verification | Dedicated Linux worker running pinned Docker images, a versioned fixture manifest, a trusted test harness and offline npm cache. Separate worker host from public API and datastore. [Docker network isolation](https://docs.docker.com/engine/network/drivers/none/) · [Docker resource limits](https://docs.docker.com/engine/containers/resource_constraints/) |
| Kiro | Official MCP TypeScript server SDK over stdio. Handshake in the actual Kiro client on day one, then pin the compatible SDK. The local adapter calls the same REST service and can target localhost or the hosted demo. [MCP TypeScript server SDK](https://github.com/modelcontextprotocol/typescript-sdk/tree/main/packages/server) · [Kiro MCP configuration](https://kiro.dev/docs/mcp/configuration/) |
| QA and hosting | Vitest, fast-check, Playwright and GitHub Actions. Docker Compose for local setup. Deploy the web/API on a small Linux VPS behind Caddy with TLS and persistent SQLite storage. Use a separate runner VPS or equivalent isolated job service. Size the pair after measuring fixture memory and disk use and retain both through judging. [Lightsail instance options](https://aws.amazon.com/lightsail/pricing/) |

```mermaid
flowchart LR
    Browser --> API
    Kiro --> MCP["REVENANT MCP server"]
    MCP --> API
    API --> Domain["Ingestion, evidence policy, and reports"]
    Domain --> GitHub
    Domain --> DB[(SQLite)]
    Domain --> AI["Structured AI suggestions"]
    API --> Jobs["Verification job queue"]
    Worker["Separate verification worker"] --> Jobs
    Worker --> Sandbox["Offline fixture sandbox"]
```

Suggested repository layout.

```text
apps/web/                   React screens and timeline
apps/api/                   Routes, ingestion jobs and job endpoints
apps/mcp/                   stdio adapter and protocol tests
apps/worker/                Trusted runner controller and receipt capture
packages/domain/            Claims, baseline, drift, repair and report policy
packages/contracts/         Zod schemas shared by clients and API
fixtures/                   Fixture profile, test contract and synthetic import samples
.kiro/                      Actual project specs, steering, hooks, agents and MCP config
.github/workflows/          CI for REVENANT
docs/                       Hosting, judges' walkthrough, Kiro write-up and attribution
LICENSE
README.md
```

## 5. Evidence integrity

### Claim model

| Status | Rendering contract | Example |
|---|---|---|
| **STATED** | Render a verbatim, attributed excerpt from a validated source span, or a templated observation from a validated file, metadata record or measured run. Show its origin as Maintainer statement, Repository record, or Measured run. | “CI run X reported that the build job passed on SHA Y.” |
| **INFERRED** | Render an application-authored, conditional interpretation from an allowed relation and resolved supporting observations. Show what can weaken the interpretation and any conflicting evidence. | “The failure is consistent with a runtime mismatch” with links to the runtime change, existing dependency and reproduced error. |
| **NO EVIDENCE** | Render a bounded unknown. Include searched sources, revision, date range and whether the scan was partial. | “No documented reason for choosing this compiler was found in the 18 records searched.” |

A maintainer quote proves what the record says. It supports attribution to the recorded account and only the scope of the quote. Event time, author time, and retrieval time have distinct fields. For public comments and PRs, store the stable source identity plus a revision digest and edit timestamp when available. An edited or deleted source can leave a valid historical snapshot with an unavailable current link. The drawer must say which one the user is viewing.

### Validation pipeline

1. **Ingest independently.** Give each record a server-issued opaque ID and store repository ID, GitHub or runner identity, evidence kind, source and retrieval timestamps, native locator, content hash and verification state. Use full SHAs and 1-indexed line spans for files. Use canonical GitHub URLs for issues, PRs, commits and runs. Include linked SHAs and file paths where the source actually establishes them. A missing association remains empty.
2. **Derive admissible observations.** Deterministic readers parse known file/config fields, resolve exact quote offsets or lines, and extract observed run facts. Store the originating record or span, repository and snapshot IDs, and extractor version. Record contradictions without deducing historical intent from implementation alone.
3. **Accept narrow model output.** The model can rank retrieved spans, select observation IDs, choose allowlisted hypothesis or repair IDs, and prioritize approved tasks. It cannot supply quote text, SHAs, URLs, paths, line ranges or unrestricted factual prose for publication. Reject undeclared fields. For open-ended why questions, retrieve literal passages or use a typed inference only when the policy allows it.
4. **Match the evidence to the assertion.** Validate repository and snapshot scope, integrity hash, record kind, span bounds, expected typed value, and prerequisites for the inference. A valid ID to an unrelated file cannot support a claim. A code import can prove an import exists. For a rationale, surface the exact, attributed excerpt from a structurally matched decision record. For unstructured issue or PR text, return relevant passages as attributed search results, with the rationale question left open unless the available claim rule supports it. Model relevance ranking never upgrades a claim to a verified rationale.
5. **Publish one checked representation.** Only the domain service can produce `ReportView`. Generate links from repository and source metadata. The web, API, export and MCP endpoints serialize the checked representation and resolve evidence again where required. Reject malformed drafts. Missing or invalid references yield a bounded unknown or suppress the claim. Keep run and source availability separate from claim status.

Example internal input for a typed finding. Prefixes illustrate internal record IDs.

```json
{
  "kind": "documented_runtime_differs",
  "observationIds": ["obs_runtime_docs", "obs_runtime_ci"]
}
```

The application verifies that the first observation came from the supported documentation parser, the second from the current CI configuration parser, both belong to the same snapshot, and their runtime versions differ. A factual sentence about an actual measured build requires a separate runner observation. The LLM never receives a publishing or execution tool. Kiro can paraphrase an MCP response in its own chat, so the evidence guarantee covers REVENANT reports and tool outputs. Give Kiro steering instructions to preserve the distinction and demonstrate opening the original sources.

**Historical decisions.** An optional Kiro hook can remind maintainers to record a consequential change in an ADR when an implementation task changes an architectural boundary. It proposes a reminder, and a person supplies and approves the rationale. Commit messages remain evidence only for what their author actually wrote.

## 6. Ingestion, baseline and drift

**Bounded read.** Normalize an HTTPS GitHub repository URL, reject user credentials and unexpected host/port/query/path, then construct API URLs from the canonical owner and repository returned by GitHub. Fetch the default branch head once and pin it. Start with up to 100 reachable commits, 20 releases, 50 issues, 50 PRs, 50 workflow runs and 30 selected small text files. Keep each source's pages, time window, truncation and errors in an explicit coverage record. Prefer configuration, lockfiles, manifests, ADRs, README and bounded entrypoints. Fetch by SHA. Treat binary files, submodules, symlinks, oversized files and unsupported encodings as omitted inputs with a reason. Use defensive time/size limits, honor rate-limit responses, and retain immutable prior reports when a new import fails.

**Stable identity and time.** Use GitHub's repository ID to survive renames. Store commit identity by repository ID and SHA, source events by provider ID and event kind, and mutable revisions by content digest. Preserve explicit parent edges. Traverse first-parent history for the ordered baseline candidates and include bounded merged branches in the graph where their parent edges are available. Use a stable topological order with SHA tie-breaking for the graph, and display timestamps as context. Retry by upserting records and acquiring an expiring job lease. Atomically publish a finished report after coverage, evidence and source references are consistent. Keep report identity based on head, normalized source revision set and analyzer version, and keep separate import attempts for diagnostics.

**Pick the nearest evidenced baseline.**

1. Walk from the pinned head down the default branch's first-parent chain, newest by ancestry. Consider head if it qualifies.
2. Tie CI runs to the exact SHA. Require the relevant build and test jobs to have completed successfully and inspect results/attempt order. Include required non-CI checks only where a trusted recorded run establishes them. Exclude skipped/cancelled jobs and unrelated workflows. Missing job details, reruns with contradictory outcomes or a changed check contract reduce the confidence or disqualify the candidate. Allow a matching old environment and label it explicitly.
3. Choose the nearest qualifying candidate, and show check names, run ID, attempt, result, timestamp, runtime if evidenced and source. Treat release tags as milestones and candidates for reproduction. A release label alone never establishes a working build.
4. If coverage is bounded, call it the latest verified revision **within the scanned history**. If there is no qualifying run, show unknown. On the demo, compare baseline and head by SHA with selected file diffs and CI outcomes. Report the head's current reproduced result separately.

**Implement two drift rules.** The primary rule compares a documented Node runtime with the CI or declared runtime. The second compares an explicitly documented compiler or database adapter with an active entrypoint import and relevant package/config evidence. Use TypeScript's parser for static imports where available. Transitive dependencies, comments, optional imports and a driver lockfile alone do not establish which backend runs. If both paths are plausible, show both observations with the conflict.

## 7. Repair state and verification

Build a deterministic `node-sass-to-dart-sass` recipe for the fixture's exact input shape. The plan can select the recipe when the matching evidence and static preconditions exist. The recipe emits a unified diff for approved files. When the adapter shape differs, give the user a scoped recovery task and require a manual engineering investigation.

| Step | Enforcement |
|---|---|
| Prepare | Pin base SHA, expected file hashes, candidate diff hash, candidate file-tree digest, dependency cache digests and verifier profile version. Refuse edits outside the recipe's allowlist or edits to tests/check policy. |
| Review | Show the exact diff and verification contract. **Run verification** enqueues the displayed candidate on its exact base. A revised patch version needs fresh review and a new run. |
| Before | Run the unchanged fixture at the current head in a fresh Node 24 sandbox. Store install, build, test and smoke outputs as structured check records. Preserve a genuine failure signature and exit code. |
| After | Apply the exact candidate to a clean copy and run the same check contract, fixture inputs and Node runtime. Record the results with the candidate digest. |
| Commit the result | The trusted runner controller records each command's exit code and status plus runtime, timestamps and bounded log/artifact hashes. A known fingerprint and required checks all passing yields `verified`. Only a reproduced before failure plus verified after success establishes `restored`. A skipped required check, infrastructure error, timeout or stale candidate is never a pass. |
| Deliver | Offer the exact patch and a structured receipt with before SHA, candidate digest, image/fixture/check versions, timestamps, outcomes and an output artifact link. Preserve old runs by fingerprint. |

**Runner boundary.** Pass only preapproved fixture profile IDs, pinned SHAs and candidate digests through an authenticated queue. Validate the manifest on both sides. The controller starts short-lived, non-root containers with no network, application secrets, writable host paths or Docker socket. Use a read-only base and a bounded scratch filesystem, drop privileges and cap CPU, memory, processes, execution time and output. Use fixed argument arrays and verified package caches with lifecycle hooks disabled during install. Keep signing/authentication and final exit-code capture outside the target process. Render logs as escaped text and redact sensitive values. Verify CSS via trusted assertions or a separate parser outside the candidate's control. Treat resource exhaustion and environment failures as distinct from code failures. [Docker network isolation](https://docs.docker.com/engine/network/drivers/none/) · [Docker resource limits](https://docs.docker.com/engine/containers/resource_constraints/)

**Initial operating limits.** One verification per fingerprint at a time, with idempotent retries. Start with 1 vCPU, 512 MiB RAM, 64 processes, 90 seconds per phase and 256 KiB of displayed logs per phase, then adjust from real rehearsal data. Target a fresh fixture report in under 20 seconds after cached fetches and a cold verification within two minutes. Instrument queue depth, run duration, check outcomes and source fetch errors. Show progress if they exceed the targets. Back up SQLite and retain the release image, fixture and reproducible runner profile through judging.

## 8. API, storage and MCP

| Resource | Contract |
|---|---|
| `POST /api/imports` | Takes a public GitHub URL. Returns an import ID and accepted status. A pollable job exposes progress and per-source coverage. |
| `GET /api/reports/:reportId` | Returns the validated report view with pinned revision, baseline, timeline, claim groups and recovery tasks. |
| `GET /api/reports/:reportId/evidence` | Searches normalized observations by text and filters within report scope. Individual evidence routes open a vetted excerpt and permalink. A decision query returns a matched decision record or bounded unknown alongside related results. |
| `POST /api/reports/:reportId/repairs` | Prepares the supported recipe and returns a versioned candidate, digest and diff. |
| `POST /api/repairs/:repairId/verifications` | Accepts a reviewed candidate hash. Queues the pinned fixture check profile and returns an idempotent verification ID. |
| `GET /api/verifications/:verificationId` | Returns states, check records and artifact references. Patch and receipt downloads use the same immutable version. |

Tables cover repositories, import attempts, source records and revisions, commit parents, snapshots, observations, reports and claim references, repair candidates, verification jobs, checks and artifacts. Add unique constraints for provider identities and verification fingerprints, and foreign keys for associations. Use a transactional lease with expiry for worker recovery. Make terminal results immutable and job attempts inspectable. Validate report, evidence and repair identifiers against the relevant session or shared fixture. Keep user imports private to the initiating browser session until users deliberately export them. Keep infrastructure authentication separate from usage access.

| Kiro MCP tool | Inputs and outputs |
|---|---|
| `get_revival_report` | `reportId` → pinned revision, coverage, validated findings and repair state |
| `search_project_evidence` | `reportId, query, type?, cursor?` → bounded source and spans with attribution |
| `check_project_drift` | `reportId` → drift observations, interpretation and affected paths |
| `get_last_known_good_state` | `reportId` → baseline state, exact SHA, checks, environment and citations |
| `get_recovery_plan` | `reportId` → ordered tasks, evidence, preconditions and required checks |
| `verify_repair` | `repairId, verificationId` → existing run status and receipt, or a prompt to queue it in the web app |

The MCP server exposes a read-only view, validates inputs and sends logs to stderr. A local REVENANT API, a shared hosted demo report or an explicitly supplied private session credential can provide the data. Put safe sample config in `.kiro/settings/mcp.json` and load credentials from the environment. Participate in an actual Kiro call during development. Once the demo fixture exists, ask Kiro which evidence justifies changing the Sass adapter and which checks prove the migration. [Kiro MCP configuration](https://kiro.dev/docs/mcp/configuration/)

## 9. Screens and demo flow

- **Home.** GitHub URL entry, **Analyze repository**, and **Try the demo**. State the supported verification profile before users submit. Show one progress label and useful recovery messages while importing.
- **Report.** Lead with the head result, last-known-good SHAs and their checks, and the next action. Follow with history, findings and recovery sections. Graph nodes show commits, release milestones and CI results, with a timeline for keyboard and mobile navigation.
- **Evidence drawer.** Open the record behind a claim. Show exact excerpt, author or machine source, timestamp, revision, coverage and GitHub permalink. Add search and a guided decision query such as **Why was this compiler chosen?** Show a bounded result with the records searched and any relevant passages. Provide before/after comparisons for drift.
- **Repair.** Present the diff, changed files and required checks, then the explicit run control. Render check outcomes side by side with runtime and revision labels and offer the patch and receipt for download. Render the regenerated theme using a trusted preview template with validated CSS isolated from the application.

Use a restrained dark theme with readable type, warm accents and text labels for all statuses. Keep focus anchored when opening a drawer, support keyboard dismissal, and make the verification state visible to assistive tech. Default to the before/after workflow for the fixture. Measure time to first actionable finding, run duration and required checks passed on clean rehearsals. Use measured values in submission copy if they help the story.

## 10. Kiro development work

Create four feature specs in Kiro with `requirements.md`, `design.md` and `tasks.md`. Link R1–R8 to acceptance tests and use Kiro to execute implementation tasks, review diffs and revise failed tests. [Kiro Specs](https://kiro.dev/docs/specs/)

| Spec | Requirements and first executable task |
|---|---|
| Ingestion and history | R1–R3. Implement deterministic import from a recorded GitHub response and test duplicates, branch movement and parent ordering before adding live requests. |
| Evidence and diagnosis | R4–R5. Implement observation construction and the claim gate, then run the unrelated-citation test across API, MCP and export. |
| Restoration and verification | R6–R7. Reproduce the Sass failure on the pinned runtime and execute the initial repair matrix before building the repair UI. |
| MCP and judge experience | R8. Connect Kiro to the first evidence endpoint, expand to all six tools, and exercise the hosted judge walkthrough. |

- **Steering.** Store always-on instructions for evidence generation, trust boundaries and read-only integration. Direct Kiro to add new fact types via the shared domain policy and include evidence coverage and failure cases in acceptance tests.
- **Hooks.** After a Kiro task that changes claims, run `npm run test:evidence`. After a repair task, run the supported fixture regression suite. Add an on-demand demo readiness check. Put equivalent commands in CI so manual edits receive the same validation. Generate the hooks from the installed Kiro version and show a genuine run. [Kiro hooks](https://kiro.dev/docs/hooks/)
- **Agents.** Start with Archaeologist for bounded retrieval and Evidence Auditor for counterexamples and claim-policy review. Add a Restoration Engineer profile for the approved repair pathway if it improves the workflow. Keep writing permissions out of the archaeology and audit agents. Save concrete artifacts showing how an agent influenced an implementation decision. [Kiro project configuration](https://kiro.dev/docs/cli/chat/configuration/)
- **Build record.** Capture spec and acceptance-test links, real hook output, MCP tool results, and design changes while working. In the Kiro write-up, discuss what the team learned from specs and generated tests with one detailed example. Record only tools actually used.

## 11. Acceptance tests and release gates

| Gate | Verification |
|---|---|
| Evidence integrity | Property-test generated IDs, invalid spans, altered hashes, wrong-repo and wrong-snapshot references, unrelated real IDs and malformed drafts. No factual view can render unless its typed observation and source resolve. Cover web API, export and MCP paths with integration tests. |
| Missing and conflicting evidence | Generate empty, truncated and contradictory sources. Verify NO EVIDENCE never becomes STATED from a model suggestion. Keep disagreements visible. Show a rationale only as an attributed, resolvable excerpt. |
| Idempotent ingestion | Permute pages and retries, import twice and rerun concurrent imports. Event counts and published report identity stay stable for the same source set. Move the head and verify that a new snapshot preserves the previous one. |
| Stable history | Generate acyclic commit graphs with skewed clocks and reordered source pages. Parent edges remain correct, traversal deterministic and default-branch baseline selection stable. |
| Baseline provenance | Exercise a green release without CI, unrelated green jobs, a skipped test, contradictory reruns and a true passing ancestor. Only the last case qualifies under a strict profile, or a separately recorded local reproduction. |
| Repair correctness | Generate check matrices and identity mismatches. Any failed, timed-out, skipped or missing required after-check prevents verification. Identical inputs reuse the same in-flight job. A stale or changed patch cannot inherit a prior pass. |
| End-to-end result | Run the fixture from a clean browser and a clean checkout. Observe head build failure, validated evidence, candidate diff, actual after-build/test passes and visible recovered CSS output. Import a different public repo and verify static analysis and coverage disclosures. |
| Resilience and usability | Exercise unavailable GitHub/AI, missing docs, rate-limit backoff, worker restart, queue pressure, duplicate clicks, narrow viewport and keyboard navigation. Confirm the fixture can be rerun and the saved result carries its timestamp. |

Maintain one deliberate negative fixture for a tempting but unsupported “why” claim and one where the selected fake fix leaves the build broken. Keep verification failure cards in the product for judges to inspect. Run `npm ci`, type checks, domain and property tests, then a fixture and Playwright smoke test in release CI.

## 12. Delivery schedule

The schedule assumes one focused builder. For two or three teammates, split ingestion/evidence, runner/fixture, and UI/submission, with one owner for the shared contracts and one person responsible for final submission.

| Dhaka date | Build work | Exit condition |
|---|---|---|
| Nov 21 | Eligibility, Kiro access, fixture choice and install. Create Kiro specs and pin environments. Spike Node 20, Node 24 and Dart Sass cases. | Reproducible three-case matrix or a narrowed fixture with the same rescue goal. |
| Nov 22 | Create public REVENANT and fixture repos if entering, capture real CI runs, add issue/PR and original smoke contract. Prove worker isolation and deploy a minimal web health endpoint. | Actual green ancestor and broken head, working runner, Kiro MCP handshake. |
| Nov 23–24 | Ingestion, SQLite, timeline data, GitHub retries and coverage, claim types, stable source refs and baseline selector. | CLI/API imports real records and returns a successful ancestor or a bounded unknown. |
| Nov 25–26 | Evidence drawer, history graph, source search, drift and prioritized repair tasks. Add hostile model-output and wrong-source tests. | Browser report supports the broken head diagnosis without model prose. |
| Nov 27–28 | Candidate builder, run queue, worker logs, check receipts and CSS smoke assertion. Add one Bedrock adapter if access is tested. | Clean failed-before/green-after fixture in local and hosted environments. |
| Nov 29 | Wire all MCP tools, steering and hooks. Run the Kiro walkthrough against the same report. | Actual Kiro tool call with opened evidence and matching receipt. |
| Nov 30 | Code freeze candidate, test on second repo and another browser, improve mobile and keyboard use, confirm ops backups. Save Devpost draft. | Full end-to-end rehearsals with repeatable timings and a clean public repo. |
| Dec 1–2 | Fix release blockers only, capture Kiro examples, record the video and publish it publicly, write judges' instructions. | 2:45 video, working app and public repo links ready. |
| Dec 3 | Clean-room rehearsal, verify links signed out, tag the submission version and freeze the judging deployment. | Full checklist passed and demo can rerun after an API restart. |
| Dec 4 | Complete Devpost form, make final verification run and submit by 8:00 p.m. Dhaka. If time permits, link an eligible blog post before submitting. | Final entry status confirmed with eight hours until the official hard deadline. |

**Scope decisions.** Keep the evidence gate, baseline, actual repair, source drawer, fixture and judge access. A simple history graph plus timeline satisfies the interaction requirement. Cut automatic PR publication, additional recipes, extra agent profiles, model refinements and cosmetic animations first. If AI credentials are blocked, the deterministic workflow remains demonstrable and the submission accurately describes where Kiro was used. If the demo cannot restore a real failing workflow through the working app, treat it as a release blocker and narrow the fixture instead of presenting an explanatory dashboard as a resurrection.

## 13. Demo and submission copy

**Video plan, 2:45.**

| Time | Show |
|---|---|
| 0:00–0:20 | Show the theme pipeline failing on Node 24. Explain why a retired compiler leaves a maintainer with a broken workflow. |
| 0:20–0:50 | Open REVENANT's timeline. Click the previous green SHA and its CI run. Open the evidence behind the runtime and compiler mismatch. |
| 0:50–1:10 | Ask why the original author chose the compiler. Show NO EVIDENCE and the scanned sources, then show the evidence for the current diagnosis. |
| 1:10–1:40 | Review the compiler migration diff and start verification. If the recording compresses a wait, label the edit and show the actual run receipts and timestamps. |
| 1:40–2:05 | Show before and after on the same Node 24 runtime, the passing tests, and the restored theme rendered in the browser. |
| 2:05–2:30 | Show Kiro calling REVENANT MCP and inspect the corresponding spec, test or hook that helped build the evidence guard. |
| 2:30–2:45 | Download the patch and verification receipt. Close with the one-click demo route for judges. |

**Devpost description draft.** REVENANT helps maintainers bring broken open-source projects back into service. Give it a GitHub repository and it builds a source-linked timeline, finds the latest supported baseline, and proposes recovery steps. In our demo a retired Sass compiler leaves a theme build broken on Node.js 24. REVENANT traces the break, proposes a small migration, and verifies the repaired build and output on the same runtime. Every factual finding opens its source, and a missing rationale stays unknown.

**Release checklist.** Confirm entry and project dates, permissions and third-party disclosures, public GitHub and detected license, tracked root `.kiro/`, working app with an inspectable fresh run, reproducible setup, public YouTube video, English submission materials, Kiro write-up, Resurrection selected, and backup copies of the exact submitted version and the Devpost confirmation. Keep the judging demo operational through January 30 at 3:00 a.m. Dhaka time.
