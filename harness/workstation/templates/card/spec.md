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
- `recipes:` the observable behavior this card delivers or fixes (.workstation/flows/<flow>/<NN-slug>). For `new` cards they are the spec.
- `keeps:` existing behavior this card must not break (the screens, endpoints, commands or jobs this card plugs into or touches). They must be locked before any code changes.

## Out of scope
