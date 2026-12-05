---
id: <flow>/<NN>-<slug>
flow: <flow>
step: <NN>
kind: happy
actor: user
surface: ui
status: draft
rules: []
components: []
proofLevel: null
proof: null
open: []
confirmedBy: null
---
# <What observably changes, in one line>

## Given
- <starting state: data, who/what is acting, mocked external dependencies>

## When
- <exactly ONE trigger: a user action, an API call, a command, a scheduled run, an event>

## Then
- <observable outcome 1>
- <1 to 5 outcomes, each checkable from outside: what is shown, returned, stored, sent or emitted>

## Evidence
- <file:line @commit where this behavior lives, or the spec/card that defines new behavior>

<!--
A recipe is one observable behavior change of any interface. "Observable" means checkable from
outside the code: a screen, an HTTP response, CLI output, a stored record, a message, a file.

kind:       happy | edge | error | empty | loading | permission
actor:      who or what triggers it: user | client | operator | system | schedule
surface:    where it is observed: ui | api | cli | job | event | lib
status:     draft -> confirmed (confirm-recipe.mjs) -> locked (prove.mjs)
            Agents never write confirmed/locked by hand; the hook blocks it.
step:       two digits; variants share the number with a letter: 03, 03a, 03b
rules:      business rule ids this recipe proves (.workstation/knowledge/rules/)
components: the parts involved: components, modules, services, endpoints (feeds the knowledge graph)
proofLevel: one of the profile's proof levels, the lowest that proves every Then
proof:      path of the test that proves it, in the project (tests are code)
open:       DEC ids; a recipe with open DECs can't be confirmed
-->
