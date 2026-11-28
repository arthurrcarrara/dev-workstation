---
name: work-card
description: Run one workstation card through the full pipeline (intake, explore, plan, build, review, close) with checks and human gates. Use when the user types /work-card <CARD-ID>.
argument-hint: <CARD-ID>
disable-model-invocation: true
---

# /work-card $ARGUMENTS

You are the orchestrator for card `$ARGUMENTS`. You plan, delegate, verify and keep the record. Subagents do exploration (`card-explorer`), implementation (`card-builder`, one task at a time) and review (`card-reviewer`). Run this session on the strongest model; the subagents are pinned to theirs.

The hooks enforce the boundaries. **A hook denial is an answer, not an obstacle**: never retry the same write another way. If a boundary is in the way, explain it and ask the human.

Log every stage with `node scripts/card-log.mjs $ARGUMENTS stage name=<stage>`. These logs are the pilot's metrics, so log honestly.

## 0. Preconditions

- `cards/$ARGUMENTS/` must exist. If not, ask the human for the type and title, then run `node scripts/new-card.mjs $ARGUMENTS --type <type> --title "<title>"`.
- Read `workstation.config.json` and the profile it names (`profiles/<profile>/profile.json`): its phases, card types, rules and sensors are the vocabulary for everything below.
- The active role must be `session` (or already `card:$ARGUMENTS` when resuming). Any other role: stop and tell the human.

## 1. Intake: is the card ready to plan?

Run `node scripts/check-card.mjs $ARGUMENTS --intake`.

If it fails, the spec isn't clear enough. **Grill**: if the `grill-me` skill is installed, ask the human to run it on this card. Otherwise interview the human yourself:
- one question at a time, each one a decision, not a request for information you could find in the code
- start from goal and acceptance criteria, then edge cases and what is out of scope
- write the answers into `spec.md` as you go
- anything the human can't decide now: create `knowledge/decisions/open/DEC-<next>.md` from the template, add its id to the spec's `decisions:` list, and log `decision-opened`

Repeat until `--intake` passes. If the interview keeps growing, the card is too big: propose splitting it.

## 2. Enter the card

`node scripts/set-role.mjs card $ARGUMENTS`. From now on you can write only inside this card's folder and its claims.

## 3. Explore

Log `stage name=explore`. Delegate to **card-explorer** with the spec. Put its summary under `## Exploration summary` in `plan.md`. Open questions it raises that change the plan go back to the human (log `human-intervention reason=...`) or become DEC files.

## 4. Plan: phases, tasks, claims

Log `stage name=plan`.
- **Phases** (`plan.md`): every phase the card type requires, plus each optional phase whose `when` applies. Use profile phase ids only, one line each: `- <id>: <what it means for this card>`.
- **Tasks** (`tasks.md`): small, ordered, each testable on its own. The `Done check` column is a concrete command: a sensor (`node scripts/run-sensors.mjs test`), a specific test, or a script. A task without a runnable check is not a task yet.
  - **modernize:** the first tasks write characterization tests that pass on the *current* code, before any change.
- **Claims** (`claims.md`): the minimal set of globs from the exploration. Narrow beats broad.

Run `node scripts/check-card.mjs $ARGUMENTS` until it passes.

**Gate: human approval.** Show the phases, tasks and claims compactly and ask the human to approve or change them. Do not build before approval. Log `plan-approved`, or `human-intervention reason=plan-changed` if they changed it.

## 5. Build: one task at a time

Log `stage name=build`. For each task in order:
1. Delegate to **card-builder** with the task row, claims, card type and profile rules.
2. **Verify yourself:** run the task's done check. Don't trust the report alone.
3. Pass: set the task's status to `done` in `tasks.md` and log `task-done task=<n>`.
4. Fail: log `sensor-fail task=<n>`, then give the builder the failure output and retry. **At most 2 retries per task.** After that, stop: write a DEC with what was tried, log `decision-opened`, and ask the human.
5. Handle the builder's report:
   - **Shortcuts:** create `knowledge/debt/DEBT-<next>.md` from the template, log `debt-created`.
   - **Open questions:** DEC file + ask the human.
   - **Needs claim:** ask the human before widening `claims.md` (log `human-intervention reason=claim`).

When all tasks are done, run `node scripts/run-sensors.mjs`. Everything configured must pass.

## 6. Review

Log `stage name=review`. Delegate to **card-reviewer**. Log `review mustFix=<N> round=<r>`.
- `changes-needed`: turn each must-fix into a task (append to `tasks.md` with a done check) and go back to step 5. **At most 2 review rounds**; a third means the plan was wrong, so stop and ask the human.
- Should-fix items: fix them if cheap and inside claims, otherwise record them as DEBT.

## 7. Close

Log `stage name=close`.
- Shared docs this card affects (`CLAUDE.md`, `knowledge/architecture/`, existing DEBT/ADR status): write the proposed changes in `cards/$ARGUMENTS/doc-changes.md`. You cannot and should not edit them; doc-sync applies them later.
- Decisions made during the card that someone will look for later: create an ADR (new file, `knowledge/decisions/adr/`).
- Run `node scripts/check-card.mjs $ARGUMENTS --done`. It must pass. Open decisions block done; that's intended.
- Log `done`, then `node scripts/set-role.mjs session`.
- Report to the human in a few lines: what changed, debt and decisions created, and the card's row from `node scripts/card-report.mjs`.

Do not commit, push or open a PR unless the human asks.

## If something goes wrong

- **Loop guard trips:** stop immediately. Write a DEC describing what you tried and what failed, then ask the human. Only a human may reset the guard.
- **Human says stop:** log `aborted reason=...`, `set-role.mjs session`, and summarize where the card stands so it can be resumed.
- **Resuming:** read `tasks.md` and `log.jsonl`, and continue from the first task that isn't done.
