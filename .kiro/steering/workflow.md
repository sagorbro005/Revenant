# REVENANT working agreement

## Resuming in a fresh chat

Read in this order: `docs/STATUS.md`, `docs/roadmap.md`, the active spec in `.kiro/specs/`, then `REVENANT-Kiroween-2026-Plan.md` for the original blueprint. `docs/STATUS.md` names the next concrete task.

## Milestone loop

1. Write `requirements.md`, `design.md` and `tasks.md` for one milestone in `.kiro/specs/<name>/`.
2. **Stop and ask the owner to review requirements and design.** Do not implement before approval.
3. Implement the approved tasks. Run meaningful checks, fix failures, and only then tick the task. A passing suite that does not exercise a requirement does not verify it.
4. Update, at the end of every milestone:
   - `docs/STATUS.md`: what works and how to try it, checks run and results, known limitations and blockers, files changed, next concrete task.
   - `README.md`: keep it aligned with the working implementation only.
   - `docs/build-log.md`: actual Kiro usage and human/Codex contributions.
   - the spec's `tasks.md`: test results with runtime versions.
5. Commit locally with a message that says what changed and what was verified. Stage files by name. Never push.

## Reporting

State results as observed: the command, the runtime version, and the counts. Say "not verified" when it was not. Never claim eligibility, compliance or a prize outcome without supporting evidence.

## Before final submission

Read the current official rules at https://kiroween.devpost.com/rules (the fetch tool received HTTP 403 on November 22, so the owner may need to paste the text) and verify each deliverable against them. Re-check the plan's dates and requirements, because the plan may be outdated.

## Needs explicit owner approval each time

Creating or pushing to a GitHub repository, opening PRs or issues, deploying, publishing a video or post, submitting to Devpost, using paid services or model APIs, creating tokens, approving dependency install scripts, running imported repository code (only ever in the isolated runner).
