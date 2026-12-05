---
name: extract-recipes
description: Turn the behavior of one flow (from existing code, or from an agreed spec) into recipes, one per observable behavior change, have them independently reviewed, and confirm the ones that hold. Works for any interface: UI, API, CLI, jobs, events, libraries. Use when the user types /extract-recipes <flow> [source paths].
argument-hint: <flow> [source paths]
disable-model-invocation: true
---

# /extract-recipes $ARGUMENTS

The first argument is the flow name (kebab-case: `checkout`, `invoice-api`, `nightly-sync`, `cli-export`). The rest are where to start: source paths for existing behavior, or a spec/card for new behavior. A **flow** is any coherent piece of behavior: a user journey, an API workflow, a pipeline, a command.

You write only under `.workstation/flows/<flow>/`, plus DEC files for questions and rules in `.workstation/knowledge/rules/`. Source code is read-only here.

## 0. Preconditions

- The active role must be `recipe-extractor` or an active card (usually `discover`, or another card's lock-behavior phase). If it's neither, ask the human to run `! node .workstation/bin/set-role.mjs recipe-extractor` and wait. You can't switch to it yourself.
- Read `.workstation/templates/recipe.md` (the format) and the proof levels in `.workstation/profiles/<profile>/profile.json` + `.workstation/config.json`.
- If `.workstation/flows/<flow>/` already has recipes, read them. You are filling gaps and fixing drafts, not starting over.
- For existing behavior, record the commit you read: `git -C <checkout> rev-parse --short HEAD`.

## 1. Map the flow

Delegate to **card-explorer**: "Map every observable behavior of the `<flow>` flow starting from <paths>: each trigger (user action, request, command, schedule, event), what it causes, the error/empty/loading/permission variants, and the file:line where each lives." For new behavior, map it from the spec instead and note what's unspecified.

## 2. Draft recipes

For each behavior change, write `.workstation/flows/<flow>/<NN>-<slug>.recipe.md` from the template:
- **NN** follows the flow's order. Variants of a step share the number with a letter: `03` (paid), `03a` (card declined), `03b` (gateway timeout).
- **actor / surface:** who triggers it (`user`, `client`, `operator`, `system`, `schedule`) and where it's observed (`ui`, `api`, `cli`, `job`, `event`, `lib`).
- **Given:** the starting state, with external dependencies mocked (APIs, queues, clocks, time zones).
- **When:** exactly one trigger. Two triggers means two recipes.
- **Then:** 1 to 5 outcomes checkable from outside: what's shown, returned (status, body), printed, stored, sent or emitted. No implementation details.
- **Evidence:** `file:line @commit` for existing behavior, or the card/spec that defines new behavior. A recipe without evidence can't be confirmed.
- **rules:** the business rule ids it exercises. If a rule isn't recorded yet, add it to `.workstation/knowledge/rules/<domain>.md` (from the template), with its source.
- **proofLevel:** the lowest level that proves every Then, among those with a command. Existing code that's hard to unit test usually goes to `e2e` or `integration`, since that needs no refactoring.
- **Anything you can't settle** (is this a rule or a bug? does this path happen at all?): create `.workstation/knowledge/decisions/open/DEC-<next>.md` and add its id to `open:`.

Leave every recipe `status: draft`. Then run `node .workstation/bin/check-recipes.mjs <flow>` and fix the structural problems.

## 3. Independent review

Delegate to **recipe-reviewer** with the flow and the draft ids.
- **Confirm list:** for each, run `node .workstation/bin/confirm-recipe.mjs <id> --by recipe-reviewer`.
- **Reject list:** fix the recipe and send it back once. If it's rejected again, leave it draft and tell the human why.
- **Missing behaviors:** draft recipes for them and include them in the same review round.

Never write `status: confirmed` yourself. The hook blocks it, and the script is what makes confirmation mean something.

## 4. Finish

- `node .workstation/bin/gen-flows.mjs`, then `node .workstation/bin/check-recipes.mjs <flow>` must pass.
- Report: recipes confirmed / draft, open DECs needing the human's answer, missing behaviors that remain. Suggest `/prove-recipe` for the ones the next card depends on.
- If you ran as `recipe-extractor`, the recipes are uncommitted on the knowledge repo's current branch: tell the human to review and commit them (`git -C .workstation add -A && git -C .workstation commit`) and to return the role (`! node .workstation/bin/set-role.mjs session`).
