# Developer workstation

A stack-agnostic harness for AI-assisted development with Claude Code. It keeps agents from blurring knowledge, decisions and debt, stops loops, and gives every card a checked path from "ready" to "done". It plugs into any project.

Everything is enforced by hooks and scripts, not by asking the agent nicely.

## What's here

```
.workstation/policy.json          write boundaries + loop limits (single source of truth)
.claude/settings.json             registers the PreToolUse hooks
.claude/hooks/boundary-guard.mjs  blocks writes the policy doesn't allow for the active role
.claude/hooks/loop-guard.mjs      circuit breaker: repeated commands, file thrashing, call budget
profiles/generic/                 stack-agnostic phases, card types, sensors, rules
profiles/_TEMPLATE/               start here for a stack profile (react-frontend, node-backend...)
workstation.config.json           per-project: which profile, sensor command overrides
docs/INDEX.md                     GENERATED from policy.json (never hand-edited)
knowledge/
  legacy/          business rules extracted from legacy code    (legacy-inspector only)
  decisions/open/  unresolved questions, DEC-xxx                (anyone)
  decisions/adr/   accepted decisions, ADR-xxx                  (append-only)
  debt/            tech debt register, DEBT-xxx                 (cards create, doc-sync updates)
  architecture/    living overview                              (doc-sync only)
  generated/       graph and inventories                        (scripts only)
cards/_TEMPLATE/   spec (with type), plan (phases), tasks, claims, doc-changes
scripts/
  install.mjs      integrate the workstation into a project
  set-role.mjs     set the active role
  check-card.mjs   definition of ready / done for a card
  run-sensors.mjs  run the project's test/lint/typecheck/build commands
  gen-index.mjs    regenerate docs/INDEX.md (--check for CI)
  reset-guard.mjs  clear loop-guard counters
  test-hooks.mjs        31 boundary + loop checks
  test-integration.mjs  17 install / card / sensor checks
```

Requires Node 18+. No dependencies.

## Integrate into a project

```bash
# from this repo
node scripts/install.mjs ../my-project                 # generic profile
node scripts/install.mjs ../my-project --profile react-frontend
node scripts/install.mjs ../my-project --upgrade       # update harness files later
```

The installer:
- copies the hooks, scripts and profiles
- seeds the policy and templates only if missing, so a project's own policy is never overwritten
- merges `.claude/settings.json` instead of replacing it
- extends `.gitignore`
- generates `docs/INDEX.md` and runs the self-test inside the project

Then set the project's real commands in `workstation.config.json`:

```json
{ "profile": "generic", "sensors": { "test": "npm test", "lint": "npm run lint", "typecheck": "npx tsc --noEmit", "build": null } }
```

## Card types

Defined in the profile, so a stack can add its own. The generic profile has three:

| Type | For | Required phases |
|---|---|---|
| `maintain` | Fix and keep running | understand, implement, verify |
| `modernize` | Same behavior, better implementation | understand, **lock-behavior**, implement, verify |
| `new` | Something that did not exist | understand, **spec**, implement, verify |

A card's agent can't write code until `cards/<ID>/spec.md` declares a valid `type`.

## A card's life

```bash
# 1. create cards/CARD-12/ from cards/_TEMPLATE (spec, plan, tasks, claims)
node scripts/check-card.mjs CARD-12            # ready? type, criteria, required phases, claims, done checks
node scripts/set-role.mjs card CARD-12         # agent may now write only its claimed files
node scripts/run-sensors.mjs                   # verify phase
node scripts/check-card.mjs CARD-12 --done     # all tasks done, no linked decision still open
node scripts/set-role.mjs session
```

## Adding a stack profile

1. Copy `profiles/_TEMPLATE/` to `profiles/<stack>/`.
2. Add stack phases (e.g. `contract`, `components`, `a11y`), set default sensor commands, add stack rules.
3. Projects pick it with `--profile <stack>` or in `workstation.config.json`.

The harness itself doesn't change when a new stack arrives.

## Changing a boundary

Edit `.workstation/policy.json` (humans only), then `node scripts/gen-index.mjs`. The index and the enforcement can't drift because one is generated from the other.

## The loop guard

It blocks the next tool call when one session runs the same command more than 5 times, edits the same file more than 8 times, or exceeds 400 tool calls. The agent is told to record what it tried in a `DEC-` file and ask you. After you've looked: `node scripts/reset-guard.mjs`. Tune the limits in `policy.json`.

## Known gaps (later steps)

- **Shell writes bypass the boundary hook.** Only the Write/Edit tools are checked. Planned: a Bash hook for redirects and `mv`/`cp`/`rm` into protected paths, plus a pre-commit check against `git diff`.
- **Role switching is trusted.** An agent could run `set-role.mjs` itself. Planned: `/work-card` and `/doc-sync` skills set the role; a Bash hook blocks agents from calling it.
- **Claim overlap between cards** is not checked yet. That belongs to the board.
- **Never add a Stop hook that always blocks.** It forces Claude to keep going and creates the infinite loop this guard prevents. If you add one, it must check `stop_hook_active`.
