---
id: <flow>/<NN>-<slug>
flow: <flow>
step: <NN>
kind: happy
status: draft
rules: []
components: []
proofLevel: null
proof: null
open: []
confirmedBy: null
---
# <What the user sees change, in one line>

## Given
- <starting state: screen, data, user, mocked API responses>

## When
- <exactly ONE user action>

## Then
- <observable assertion 1>
- <1 to 5 assertions, each visible to the user or checkable from outside>

## Evidence
- <file:line where this behavior lives (required for extracted recipes)>

<!--
kind:       happy | edge | error | empty | loading | permission
status:     draft -> confirmed (scripts/confirm-recipe.mjs) -> locked (scripts/prove.mjs)
            Agents never write confirmed/locked by hand; the hook blocks it.
step:       two digits; variants share the number with a letter: 03, 03a, 03b
rules:      legacy rule ids this recipe proves (knowledge/legacy/)
components: components involved (feeds the knowledge graph)
proofLevel: one of the profile's proof levels (lowest that proves every Then)
proof:      path to the test that proves it
open:       DEC ids; a recipe with open DECs can't be confirmed
-->
