---
name: prove-recipe
description: Write the test that proves one confirmed recipe (any interface - UI, API, CLI, job, event, library), run it, and lock the recipe when it passes, or check it fails first for new behavior. Use when the user types /prove-recipe <flow>/<NN-slug>, or from /work-card.
argument-hint: <flow>/<NN-slug> [--expect-fail]
disable-model-invocation: true
---

# /prove-recipe $ARGUMENTS

Prove recipe `.workstation/flows/<id>.recipe.md` with a test, then lock it. Only `node .workstation/bin/prove.mjs` locks a recipe, because it actually runs the test.

## 1. Check the recipe

- It must be `confirmed` (or `locked` when re-proving). If it's `draft`, stop: it needs review (`/extract-recipes`) or `node .workstation/bin/confirm-recipe.mjs` first.
- Read its `proofLevel` and the matching command in the profile's `proof` (overridden by `.workstation/config.json` → `proof`). If that level has no command, stop and tell the human which one to configure, e.g. `"e2e": "npx playwright test {file}"`, `"integration": "pytest {file}"`, `"unit": "go test ./... -run {file}"`.

## 2. Write the proof test

Delegate to **recipe-prover** with:
- the recipe and its proof level
- the project's test conventions: find an existing test of the same level and follow it
- these rules:
  - **Given** becomes the test setup. Mock external dependencies as the recipe says; never call real third-party services.
  - **When** becomes exactly one trigger: a click, a request, a command, a job run, an event published, a function call.
  - **Each Then becomes one assertion** on something observable: rendered output, response status and body, CLI output and exit code, a stored record, a message sent. No assertions on internals.
  - Name the test after the recipe id, so a failure points back to it.
  - Put the test where the project keeps tests of that level. Inside a card, it must be within the card's claims.

Then set the recipe's `proof:` to the test path, relative to the code checkout. That edit must not touch `status`.

## 3. Run it

- **Existing behavior** (extracted recipes, `keeps`): `node .workstation/bin/prove.mjs <id>`. It must pass against the current code. If it fails, either the test is wrong (fix it) or the recipe is wrong (back to draft, with a DEC). Never change the code to make a characterization test pass.
- **New behavior, test first** (`--expect-fail`, or a `new` card before implementation): `node .workstation/bin/prove.mjs <id> --expect-fail`. It must fail now. Once the behavior is built, run `prove.mjs <id>` without the flag to lock it.

## 4. Report

One line: the recipe id, the test path, and the result (locked / fails as expected / failed and why).
