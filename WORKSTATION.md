# Developer workstation

A stack-agnostic harness for AI-assisted development with Claude Code. It keeps agents from blurring knowledge, decisions and debt, stops loops, and gives every card a checked path from "ready" to "done". It plugs into any project.

Everything is enforced by hooks and scripts, not by asking the agent nicely.

## What's here

```
.workstation/policy.json          write boundaries + loop limits (single source of truth)
.claude/settings.json             registers the PreToolUse hooks
.claude/hooks/boundary-guard.mjs  blocks writes the policy doesn't allow for the active role
.claude/hooks/bash-guard.mjs      same policy for shell writes; guards role switching and guard reset
.claude/hooks/loop-guard.mjs      circuit breaker: repeated commands, file thrashing, call budget
.claude/skills/work-card/         /work-card: runs one card through the whole pipeline
.claude/agents/                   card-explorer (haiku), card-builder (sonnet), card-reviewer (opus)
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
  new-card.mjs     scaffold a card from the template
  set-role.mjs     set the active role
  check-card.mjs   definition of ready (--intake: spec only) / done for a card
  card-log.mjs     record a pipeline event in cards/<ID>/log.jsonl
  card-report.mjs  pilot metrics across cards
  run-sensors.mjs  run the project's test/lint/typecheck/build commands
  gen-index.mjs    regenerate docs/INDEX.md (--check for CI)
  reset-guard.mjs  clear loop-guard counters
  test-hooks.mjs        49 boundary, shell, role and loop checks
  test-integration.mjs  29 install / card / sensor / metrics checks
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

## Running a card: /work-card

```bash
node scripts/new-card.mjs CARD-12 --type modernize --title "Cart total rewrite"
```
Then in Claude Code: `/work-card CARD-12`. Run the session on your strongest model; the orchestrator plans and verifies, and subagents do the rest.

| Stage | Who | Gate |
|---|---|---|
| 1. Intake | orchestrator (grills you if the spec is unclear) | `check-card --intake` passes |
| 2. Enter card | `set-role card CARD-12` | from here, writes limited to the card + claims |
| 3. Explore | **card-explorer** (haiku, read-only; uses Graphify if present) | summary in plan.md |
| 4. Plan | orchestrator: phases, tasks with done checks, claims | `check-card` passes + **your approval** |
| 5. Build | **card-builder** (sonnet), one task at a time; orchestrator re-runs each done check | max 2 retries per task, then a DEC and you |
| 6. Review | **card-reviewer** (opus), never the author | must-fix = 0; max 2 rounds, then you |
| 7. Close | orchestrator: doc-changes, ADRs | `check-card --done`; back to `session` |

Shortcuts become DEBT files, unsettled questions become DEC files, and every stage is logged.

### Pilot metrics

```bash
node scripts/card-report.mjs
```
Per card: hours, review rounds, whether the first review was clean, must-fix count, human interventions, loop trips, sensor failures, decisions and debt created. These are the numbers that tell you whether the process works.

## Adding a stack profile

1. Copy `profiles/_TEMPLATE/` to `profiles/<stack>/`.
2. Add stack phases (e.g. `contract`, `components`, `a11y`), set default sensor commands, add stack rules.
3. Projects pick it with `--profile <stack>` or in `workstation.config.json`.

The harness itself doesn't change when a new stack arrives.

## Changing a boundary

Edit `.workstation/policy.json` (humans only), then `node scripts/gen-index.mjs`. The index and the enforcement can't drift because one is generated from the other.

## The loop guard

It blocks the next tool call when one session runs the same command more than 5 times, edits the same file more than 8 times, or exceeds 400 tool calls. The agent is told to record what it tried in a `DEC-` file and ask you. After you've looked: `node scripts/reset-guard.mjs`. Tune the limits in `policy.json`.

## Shell writes and roles

The shell guard applies the same policy to redirects, `tee`, `mv`, `cp`, `ln`, `rm`, `touch`, `truncate` and `sed -i`. Agents may only enter a card from `session` and return to `session`. Switching to `doc-sync` or `legacy-inspector`, jumping between cards, and resetting the loop guard are human-only.

## Known gaps (later steps)

- **Writes from inside programs** (`node -e`, a Python script, a build tool) aren't visible to the hooks. Planned: a pre-commit check that runs the policy against `git diff`.
- **Claim overlap between cards** is not checked yet. That belongs to the board.
- **Never add a Stop hook that always blocks.** It forces Claude to keep going and creates the infinite loop this guard prevents. If you add one, it must check `stop_hook_active`.
