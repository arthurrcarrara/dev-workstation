---
type: maintain | modernize | new | discover
branch: <your-feature-branch>
status: draft
decisions: []
recipes: []
keeps: []
---
# CARD-000: <title>

## Goal (one sentence, user-facing)

## Behavior to keep (modernize) / Bug (maintain) / Need (new)

## Acceptance criteria
- [ ] ...

## Recipes
- `recipes:` the user-visible behavior this card delivers or fixes (flows/<flow>/<NN-slug>). For `new` cards they are the spec.
- `keeps:` existing behavior this card must not break (e.g. the legacy screens a new submodule plugs into). They must be locked before any code changes.

## Out of scope
