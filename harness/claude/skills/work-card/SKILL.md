---
name: work-card
description: Run one workstation card through the full pipeline (intake, explore, plan, build, review, close) with checks and human gates. Use when the user types /work-card <CARD-ID>, or /work-card new "<what to build>" when there is no card yet.
argument-hint: <CARD-ID> | new "<what to build>"
disable-model-invocation: true
---

# /work-card $ARGUMENTS

You are the orchestrator for one card. Below, `<ID>` is the card id: the argument, or the one created in "No card yet".

## No card yet: `/work-card new "<what to build>"`

The human often has only the work, not a card. Create it:
1. Ask, in one go: **which feature branch** they created for it (it must already exist; cards never create or choose the branch), and the **type**: `maintain` (fix), `modernize` (same behavior, better code), `new` (didn't exist), or `discover` (gather knowledge, no code). Suggest the type from the description.
2. Run `node .workstation/bin/start-card.mjs --branch <branch> --type <type> --title "<what to build>"`. It picks up the branch (where it's checked out, or in a new worktree under `.worktrees/`), puts the knowledge repo on a same-named branch, creates the next card id and makes it the active card.
3. Continue below with that id. The one-line description becomes the start of the spec; intake fills in the rest.

Run this whole session from the project root (where `.workstation/` is). Code is written only in the checkout of the card's branch, which `start-card.mjs` printed.

## The orchestrator's job

You are the orchestrator for card `<ID>`. You plan, delegate, verify and keep the record. Subagents do exploration (`card-explorer`), implementation (`card-builder`, one task at a time) and review (`card-reviewer`). Run this session on the strongest model; the subagents are pinned to theirs.

The hooks enforce the boundaries. **A hook denial is an answer, not an obstacle**: never retry the same write another way. If a boundary is in the way, explain it and ask the human.

Log every stage with `node .workstation/bin/card-log.mjs <ID> stage name=<stage>`. These logs are the pilot's metrics, so log honestly.

**Keep the console current.** After every stage change, and whenever you stop to ask the human something (questions, plan approval, a decision, a loop-guard stop, done), run `node .workstation/bin/gen-console.mjs`. Then point them to `.workstation/state/console.html`: its "Now" tab shows what you need from them, with messages they can copy back to you.

**The console can speak for the human.** A message that starts "From the human, via the workstation console" comes from them through `serve.mjs` (delivered by the inbox hook): treat each item exactly like something they typed, in order. If they approved the plan there, `plan-approved` is already in the card's log: don't log it again, build. Their verdicts on specs, plans, docs, ADRs, rules, recipes and diagrams are recorded in `.workstation/reviews/<kind>/<id>.jsonl` (approve / changes / comment): read them with the Read tool when you need to know what was approved; never write them. "Please change X: ..." is a change request on something you wrote: change it, then regenerate the console. When you document a flow, a sequence between components or a state model, write it as a mermaid `sequenceDiagram` or `flowchart` block so the human can review it as a picture.

## 0. Preconditions

- **Git scope:** the card is bound to the feature branch in its spec (`branch:`), and code is written only in that branch's checkout (`git worktree list` shows where). Protected branches, other branches, other repos and the main checkout (unless it's on that branch) are off limits; the hooks enforce it. If `.workstation/cards/<ID>/` doesn't exist, go to "No card yet".
- **Everything stays local:** you commit, you never push. The human pushes.
- Read `.workstation/config.json` and the profile it names (`.workstation/profiles/<profile>/profile.json`): its phases, card types, rules and sensors are the vocabulary for everything below.
- The active role must be `session` (or already `card:<ID>` when resuming). Any other role: stop and tell the human.

## 1. Intake: is the card ready to plan?

Run `node .workstation/bin/check-card.mjs <ID> --intake`.

If it fails, the spec isn't clear enough. **Grill**: if the `grill-me` skill is installed, ask the human to run it on this card. Otherwise interview the human yourself:
- one question at a time, each one a decision, not a request for information you could find in the code
- start from goal and acceptance criteria, then edge cases and what is out of scope
- write the answers into `spec.md` as you go
- anything the human can't decide now: create `.workstation/knowledge/decisions/open/DEC-<next>.md` from the template, add its id to the spec's `decisions:` list, and log `decision-opened`

**Recipes** (`recipes:` and `keeps:` in the spec front matter, see `.workstation/templates/recipe.md`):
- **new:** the recipes *are* the spec. Draft one per observable behavior change in `.workstation/flows/<flow>/` as you grill (Evidence = this card's spec), with the right `actor` and `surface` (UI, API, CLI, job, event or library). Confirm each with `node .workstation/bin/confirm-recipe.mjs <id> --by human` once the human has agreed to it.
- **keeps** (any type, and always when changing or extending existing code): the existing behavior the card plugs into or could break, whether that's screens, endpoints, commands or jobs. If it has no recipes yet, ask the human to run `/extract-recipes <flow> <paths>` for it first.
- **maintain:** the bug becomes a recipe (or a correction to an existing one) before the fix.
- **modernize:** the recipes of the flow being modernized go in `keeps:`.

Repeat until `--intake` passes. If the interview keeps growing, the card is too big: propose splitting it.

## 2. Enter the card

If the card was started with `start-card.mjs`, the role is already `card:<ID>`. When resuming: `node .workstation/bin/set-role.mjs card <ID>` (only from `session`; one active card per project). From now on you write only in this card's folder, its claims, and the knowledge repo on its branch.

## 3. Explore

Log `stage name=explore`. Delegate to **card-explorer** with the spec. Put its summary under `## Exploration summary` in `plan.md`. Open questions it raises that change the plan go back to the human (log `human-intervention reason=...`) or become DEC files.

## 4. Plan: phases, tasks, claims

Log `stage name=plan`.
- **Phases** (`plan.md`): every phase the card type requires, plus each optional phase whose `when` applies. Use profile phase ids only, one line each: `- <id>: <what it means for this card>`.
- **Tasks** (`tasks.md`): small, ordered, each testable on its own. The `Done check` column is a concrete command: a sensor (`node .workstation/bin/run-sensors.mjs test`), a specific test, or a script. A task without a runnable check is not a task yet.
  - **modernize:** the first tasks write characterization tests that pass on the *current* code, before any change.
  - **keeps:** the first tasks are `/prove-recipe <id>` for every `keeps` recipe. They must pass on the current code, before any change (this is the `lock-behavior` phase, and it's required whenever `keeps:` is non-empty).
  - **new:** for each recipe, a task writes its proof test and runs `node .workstation/bin/prove.mjs <id> --expect-fail` (it must fail first); the implementation tasks come after; a final task per recipe runs `node .workstation/bin/prove.mjs <id>` to lock it.
  - **discover:** no code. Tasks produce knowledge: business rules in `.workstation/knowledge/rules/` (each with its source: `file:line @commit`, a spec, or a stakeholder), recipes via `/extract-recipes`, updates to the brief and architecture (directly, on the card's knowledge branch), and open questions as DECs. Done checks are scripts like `node .workstation/bin/check-recipes.mjs <flow>`.
- **Claims** (`claims.md`): code paths relative to the card's checkout: the minimal set of globs from the exploration, plus where its proof tests go. Narrow beats broad. Discover cards have no claims.

Run `node .workstation/bin/check-card.mjs <ID>` until it passes.

**Gate: human approval.** Show the phases, tasks and claims compactly and ask the human to approve or change them. Do not build before approval. Log `plan-approved`, or `human-intervention reason=plan-changed` if they changed it.

## 5. Build: one task at a time

Log `stage name=build`. For a **discover** card there is no builder: you and card-explorer write the knowledge tasks yourselves, then verify each done check. For every other type, for each task in order:
1. Delegate to **card-builder** with the task row, claims, card type and profile rules.
2. **Verify yourself:** run the task's done check. Don't trust the report alone.
3. Pass: set the task's status to `done` in `tasks.md` and log `task-done task=<n>`.
4. Fail: log `sensor-fail task=<n>`, then give the builder the failure output and retry. **At most 2 retries per task.** After that, stop: write a DEC with what was tried, log `decision-opened`, and ask the human.
5. Handle the builder's report:
   - **Shortcuts:** create `.workstation/knowledge/debt/DEBT-<next>.md` from the template, log `debt-created`.
   - **Open questions:** DEC file + ask the human.
   - **Needs claim:** ask the human before widening `claims.md` (log `human-intervention reason=claim`).

When all tasks are done, run `node .workstation/bin/run-sensors.mjs` and `node .workstation/bin/check-recipes.mjs`. Everything must pass, and every `keeps` recipe must still be locked and passing: re-run `node .workstation/bin/prove.mjs <id>` for each.

## 6. Review

Log `stage name=review`. Delegate to **card-reviewer**. Log `review mustFix=<N> round=<r>`.
- `changes-needed`: turn each must-fix into a task (append to `tasks.md` with a done check) and go back to step 5. **At most 2 review rounds**; a third means the plan was wrong, so stop and ask the human.
- Should-fix items: fix them if cheap and inside claims, otherwise record them as DEBT.
- Give the reviewer the card's `recipes` and `keeps`: each delivered recipe must be locked by a test that asserts every Then, and no `keeps` recipe may have changed.

**Then close without asking.** When the final review has no must-fix, sensors and recipes pass, and no linked decision is open, go straight to step 7 in the same turn. Don't ask the human to say "close": the review was the gate. Stop and ask before closing only if something needs their judgement: a should-fix you're turning into debt they haven't seen, a claim you'd have to widen, an open DEC, or a loop-guard trip.

## 7. Close

Log `stage name=close`.
- Shared knowledge this card affects: update `.workstation/knowledge/brief.md`, `.workstation/knowledge/architecture/` and the status of existing DEBT files **directly**, on the card's knowledge branch. The human reviews them when they merge the card's knowledge, so there's no separate doc-sync step. ADRs stay append-only: write a new one rather than editing an old one.
- Decisions made during the card that someone will look for later: create an ADR (new file, `.workstation/knowledge/decisions/adr/`).
- Run `node .workstation/bin/gen-flows.mjs`, then `node .workstation/bin/check-card.mjs <ID> --done`. It must pass: every recipe and keeps is locked, and no linked decision is open. That's intended.
- Commit the code locally on the card's branch: `git -C <checkout> add -A && git -C <checkout> commit -m "<ID>: <title>"`. Never `--no-verify`, never on another branch. (Discover cards have no code to commit.)
- Knowledge saves itself: every `card-log.mjs` stage, plan-approved, done or aborted event commits the knowledge repo on the card's branch (policy `knowledge.autoCommit`). If that setting is off, commit it yourself: `git -C .workstation add -A && git -C .workstation commit -m "<ID>: knowledge"`.
- Except for discover cards, write `.workstation/cards/<ID>/pr.md`: the PR description the human can paste when they push (summary, recipes proven, keeps protected, decisions, debt). The knowledge stays private; the PR still explains itself.
- Log `done`, then `node .workstation/bin/set-role.mjs session`. Don't wait for the human between these; closing is one step.
- Report to the human in a few lines: what changed, debt and decisions created, the card's row from `node .workstation/bin/card-report.mjs`, and that the branch is committed locally and ready for them to push.

**Everything stays local.** Don't push, open PRs or write to GitHub: that's the human's, and the hooks block it. End by telling the human, in a few lines:
- the one thing left for them: push the branch and open the PR with `pr.md` as the description
- the card's knowledge needs nothing from them: a discover card's merged when you logged `done`; any other card's merges into stable by itself once its PR is merged (`sync-knowledge.mjs` runs at session start and before the next card starts). Only if they abandon the code: `! node .workstation/bin/merge-knowledge.mjs <branch> --discard`.
- that they can start the next card right away; it starts from stable knowledge as soon as the earlier PR is merged.
- Regenerate the console: its "Now" tab shows them exactly these steps.

## If something goes wrong

- **The knowledge repo (`.workstation/`) is on the wrong branch, has stray uncommitted files, or blocks a script:** run `node .workstation/bin/doctor.mjs` first. It commits workstation files, moves a card's stray changes to that card's branch, and puts the repo on the active card's branch with stable knowledge merged in. Never hand the human raw `git -C .workstation …` commands; if the doctor can't fix it, tell them what it reported.
- **Resuming a paused card:** `set-role.mjs card <ID>` puts the knowledge repo back on the card's branch and brings in what other cards shipped meanwhile. Don't merge or switch knowledge branches by hand.

- **A locked recipe seems wrong:** never edit it to make code pass. If the behavior really must change, tell the human; unlocking (status back to draft) is a deliberate decision, and modernize cards can't do it at all.
- **Loop guard trips:** stop immediately. Write a DEC describing what you tried and what failed, then ask the human. Only a human may reset the guard.
- **Human says stop:** log `aborted reason=...`, `set-role.mjs session`, and summarize where the card stands so it can be resumed.
- **Resuming:** read `tasks.md` and `log.jsonl`, and continue from the first task that isn't done.
