---
name: extract-recipes
description: Read existing code for one user flow and draft UX recipes (one per user-visible state change), have them independently reviewed, and confirm the ones that hold. Use when the user types /extract-recipes <flow> [source paths].
argument-hint: <flow> [source paths]
disable-model-invocation: true
---

# /extract-recipes $ARGUMENTS

Turn existing behavior into recipes: the first argument is the flow name (kebab-case, e.g. `checkout`); the rest are source paths to start from (optional).

This is **read-only on source code**. You write only under `.workstation/flows/<flow>/`, plus DEC files for questions.

## 0. Preconditions

- The active role must be `recipe-extractor` or an active card (usually a `discover` card, or the lock-behavior phase of another card). If it's neither, ask the human to run `! node .workstation/bin/set-role.mjs recipe-extractor` and wait. You can't switch to it yourself.
- Evidence points at code in the checkout you read (the card's checkout, or the main checkout). Record the commit: `git -C <checkout> rev-parse --short HEAD`, as `<file>:<line> @<commit>`.
- Read `.workstation/templates/recipe.md` (the format) and the profile's `proof` levels in `.workstation/profiles/<profile>/profile.json` + `.workstation/config.json`.
- If `.workstation/flows/<flow>/` already has recipes, read them. You are filling gaps and fixing drafts, not starting over.

## 1. Map the flow

Delegate to **card-explorer**: "Map every user-visible state of the `<flow>` flow starting from <paths>: screens, transitions, the user action that causes each, error/empty/loading/permission variants, and the file:line where each lives." If `graphify-out/` exists, it will use the graph.

## 2. Draft recipes

For each state change, write `.workstation/flows/<flow>/<NN>-<slug>.recipe.md` from the template:
- `NN` follows the flow order; variants of a step share the number with a letter (`03`, `03a` card declined, `03b` network error).
- **Given:** the starting state, including mocked API responses (there may be no real backend).
- **When:** exactly one user action. Two actions = two recipes.
- **Then:** 1 to 5 observable assertions: what the user sees, or what an outside observer can check. No implementation details.
- **Evidence:** the `file:line` where this behavior lives. A recipe without evidence can't be confirmed.
- `rules:` legacy rule ids it exercises (if `.workstation/knowledge/legacy/` has them); `components:` components involved.
- `proofLevel:` the lowest level that can prove every Then, among the levels that have a command. Usually flow-level for legacy code, since it needs no refactoring to test.
- Anything you can't settle from the code (does this really happen? is this a bug or a rule?): create `.workstation/knowledge/decisions/open/DEC-<next>.md` and add its id to the recipe's `open:`.

Leave every recipe `status: draft`. Then run `node .workstation/bin/check-recipes.mjs <flow>` and fix the structural problems.

## 3. Independent review

Delegate to **recipe-reviewer** with the flow and the draft ids.
- **Confirm list:** for each, run `node .workstation/bin/confirm-recipe.mjs <id> --by recipe-reviewer`.
- **Reject list:** fix the recipe and send it back to the reviewer once. If it's rejected again, leave it draft and tell the human why.
- **Missing states:** draft recipes for them and include them in the same review round.

Never write `status: confirmed` yourself. The hook blocks it, and the script is what makes confirmation mean something.

## 4. Finish

- `node .workstation/bin/gen-flows.mjs` to regenerate `.workstation/flows/<flow>/FLOW.md`.
- `node .workstation/bin/check-recipes.mjs <flow>` must pass.
- Report to the human: how many recipes (confirmed / draft), the open DECs that need their answer, and missing states that remain. Suggest `/prove-recipe` for the confirmed ones the next card depends on.
- If you ran as `recipe-extractor`, the recipes are on the knowledge repo's current branch, uncommitted: tell the human to review and commit them (`git -C .workstation add -A && git -C .workstation commit`), and to return the role: `! node .workstation/bin/set-role.mjs session`.
