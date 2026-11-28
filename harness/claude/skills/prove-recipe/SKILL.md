---
name: prove-recipe
description: Write the test that proves one confirmed UX recipe, run it, and lock the recipe when it passes (or confirm it fails first, for new behavior). Use when the user types /prove-recipe <flow>/<NN-slug>, or from /work-card.
argument-hint: <flow>/<NN-slug> [--expect-fail]
disable-model-invocation: true
---

# /prove-recipe $ARGUMENTS

Prove recipe `.workstation/flows/<id>.recipe.md` with a test, then lock it. Locking is done only by `node .workstation/bin/prove.mjs`, which actually runs the test.

## 1. Check the recipe

- It must be `confirmed` (or `locked` when re-proving). If it's `draft`, stop: it needs `/extract-recipes` review or `node .workstation/bin/confirm-recipe.mjs` first.
- Read `proofLevel` and the matching command in the profile's `proof` (overridden by `.workstation/config.json` → `proof`). If that level has no command, stop and tell the human which command to configure, e.g. `"flow": "npx playwright test {file}"`.

## 2. Write the proof test

Delegate to **card-builder** with: the recipe, the proof level, the test conventions of the project (find an existing test of the same level and follow it), and these rules:
- **Given** becomes the test setup. Mock API responses as the recipe says; don't call a real backend.
- **When** becomes exactly one user action.
- **Each Then becomes one assertion,** on what the user sees or what is observable. No assertions on internals.
- Name the test after the recipe id, so a failure points back to it.
- Put the test where the project keeps tests of that level. When working inside a card, it must be within the card's claims.

Then set the recipe's `proof:` to the test path (an edit to the recipe that does not touch `status`).

## 3. Run it

- **Existing behavior** (extracted recipes, `keeps`): `node .workstation/bin/prove.mjs <id>`. It must pass against the current code. If it fails, either the test is wrong (fix it) or the recipe is wrong (back to draft with a DEC). Never change the code to make a characterization test pass.
- **New behavior, test first** (`--expect-fail` in the arguments, or a `new` card before implementation): `node .workstation/bin/prove.mjs <id> --expect-fail`. It must fail now. Lock it later by running `prove.mjs <id>` without the flag once the behavior is built.

## 4. Report

One line: the recipe id, the test path, and the result (locked / fails as expected / failed and why).
