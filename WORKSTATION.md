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
.claude/skills/extract-recipes/   /extract-recipes: existing code -> reviewed UX recipes
.claude/skills/prove-recipe/      /prove-recipe: one recipe -> test -> locked
.claude/agents/                   card-explorer (haiku), card-builder (sonnet), card-reviewer (opus), recipe-reviewer (opus)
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
cards/_TEMPLATE/   spec (type, recipes, keeps), plan (phases), tasks, claims, doc-changes
flows/<flow>/      UX recipes (NN-slug.recipe.md) + generated FLOW.md; template in flows/_TEMPLATE/
scripts/
  install.mjs      integrate the workstation into a project
  start-card.mjs   new card on its own branch + worktree (the normal way to start a card)
  new-card.mjs     scaffold a card from the template (used by start-card)
  set-role.mjs     set the active role
  check-card.mjs   definition of ready (--intake: spec only) / done for a card
  card-log.mjs     record a pipeline event in cards/<ID>/log.jsonl
  card-report.mjs  pilot metrics across cards
  check-recipes.mjs  validate recipe structure, lifecycle, proofs
  confirm-recipe.mjs draft -> confirmed (checks open decisions and evidence)
  prove.mjs        run a recipe's proof test; confirmed -> locked only if it passes
  gen-flows.mjs    regenerate flows/*/FLOW.md (--check for CI)
  run-sensors.mjs  run the project's test/lint/typecheck/build commands
  gen-index.mjs    regenerate docs/INDEX.md (--check for CI)
  reset-guard.mjs  clear loop-guard counters
  test-hooks.mjs        62 boundary, shell, role, recipe and loop checks
  test-integration.mjs  50 install / card / sensor / metrics / recipe checks
  test-git.mjs          63 git and GitHub scope checks on real repositories and worktrees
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
node scripts/start-card.mjs CARD-12 --type modernize --title "Cart total rewrite"
cd ../<repo>.worktrees/CARD-12 && claude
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

## UX recipes

A user flow is split into **recipes**, one per user-visible state change:

- **Given:** a starting state (including mocked API responses)
- **When:** exactly one user action
- **Then:** 1 to 5 observable assertions

Proving every recipe proves the flow.

```
flows/checkout/01-open-cart.recipe.md
flows/checkout/03-pay.recipe.md
flows/checkout/03a-card-declined.recipe.md   # variant: same step, letter suffix
flows/checkout/FLOW.md                       # generated index
```

**Lifecycle:** `draft` → `confirmed` → `locked`.
- **Confirmed:** checked against the code (Evidence) or agreed spec, with no open decisions. Done by `confirm-recipe.mjs`.
- **Locked:** a proof test passes. Done by `prove.mjs`.
- Agents can't write `confirmed` or `locked` by hand; the hook blocks it.
- A locked recipe can only be changed by explicitly unlocking it back to draft, and `modernize` cards can't unlock at all.

**Proof levels** (`unit`, `component`, `flow`) are stack-specific commands, set per project in `workstation.config.json`:

```json
{ "proof": { "component": "npx vitest run {file}", "flow": "npx playwright test {file}" } }
```

Use the lowest level that proves every Then. For legacy code, `flow` is usually best: it needs no refactoring to test.

**How cards use recipes** (`recipes:` and `keeps:` in the spec front matter):

| Card | `recipes:` (what it delivers) | `keeps:` (what it must not break) |
|---|---|---|
| new | the spec; tests written first and must fail (`prove.mjs --expect-fail`) | the existing screens it plugs into |
| modernize | — | the flow being modernized |
| maintain | the bug as a recipe, before the fix | — |

Any `keeps:` adds the `lock-behavior` phase: those recipes are proven on the current code before anything changes. A card is done only when all its recipes and keeps are locked.

### Example: a new submodule inside a legacy app

```bash
node scripts/install.mjs ../legacy-app
# in workstation.config.json: "proof": { "flow": "npx playwright test {file}" }
! node scripts/set-role.mjs recipe-extractor
/extract-recipes header src/layout/Header.jsx        # existing screens the submodule touches
! node scripts/set-role.mjs session
node scripts/new-card.mjs CARD-1 --type new --title "Loyalty submodule"
/work-card CARD-1
```

Inside `/work-card`:
- **Intake:** turns the submodule's behavior into recipes (the spec) and lists the extracted header recipes under `keeps:`.
- **Plan:** locks the keeps first, then writes failing tests for the new recipes.
- **Build:** makes them pass.
- **Review:** checks every Then is asserted and no keeps changed.

## Adding a stack profile

1. Copy `profiles/_TEMPLATE/` to `profiles/<stack>/`.
2. Add stack phases (e.g. `contract`, `components`, `a11y`), set default sensor and proof commands, add stack rules.
3. Projects pick it with `--profile <stack>` or in `workstation.config.json`.

The harness itself doesn't change when a new stack arrives.

## Changing a boundary

Edit `.workstation/policy.json` (humans only), then `node scripts/gen-index.mjs`. The index and the enforcement can't drift because one is generated from the other.

## The loop guard

It blocks the next tool call when one session runs the same command more than 5 times, edits the same file more than 8 times, or exceeds 400 tool calls. The agent is told to record what it tried in a `DEC-` file and ask you. After you've looked: `node scripts/reset-guard.mjs`. Tune the limits in `policy.json`.

## Git scope

Agents change files and history only on **work branches**, and **only locally**: pushing and anything else that writes to the remote is yours. Protected branches are only changed by humans. All of this is configured in `policy.json` → `git`:

| | Default |
|---|---|
| Protected (never written, committed, merged into or pushed by agents) | `main`, `master`, `develop`, `release/*`, `hotfix/*` |
| Work branches (agents may write) | `feature/*`, `fix/*`, `chore/*`, `card/*` |
| A card's branch | `card/{id}`: a card agent writes, commits and pushes only there |
| Card worktree | `../{repo}.worktrees/{id}` |
| `allowPush` | `false`: no `git push`, no remote changes, no GitHub writes (`gh pr create/merge/comment`, `gh api` with a write method). Reading (`git fetch`, `gh pr view`) is fine. |

Any other branch, or a detached HEAD, is read-only for agents.

**Card worktrees.** `start-card.mjs` creates the branch and its worktree, then scaffolds the card and sets the role *inside that worktree*. The role file is per worktree, so several cards can run in parallel, each in its own terminal, without sharing state. Writes are judged by the worktree they land in: its role, claims and branch.

**Git commands agents can't run:**
- any push, while `allowPush` is `false` (the default); adding or changing remotes
- even if you set `allowPush: true`: pushes to a protected branch (`git push origin main`, `HEAD:main`, or a bare `git push` from main); force pushes (`--force`, `--force-with-lease`, `+ref`); deleting remote branches; `--all`, `--mirror`, `--prune`; a card pushing any branch but its own
- commit, merge, rebase, pull, reset, cherry-pick, restore and `stash pop` while on a non-work branch
- skipping hooks: `--no-verify`, `-n`, `-c core.hooksPath=...`
- changing git config (reading is fine)
- `clean`, `filter-branch`, `update-ref`, `reflog`, `gc`, `prune`
- deleting or renaming a protected branch; `worktree remove --force`

**Scope:** writes into another repository are blocked; scratch files outside any repository (e.g. `/tmp`) are fine.

## Shell writes and roles

The shell guard applies the same policy to redirects, `tee`, `mv`, `cp`, `ln`, `rm`, `touch`, `truncate` and `sed -i`. Agents may only enter a card from `session` and return to `session`. Switching to `doc-sync` or `legacy-inspector`, jumping between cards, and resetting the loop guard are human-only.

## Known gaps (later steps)

- **Writes from inside programs** (`node -e`, a Python script, a build tool) aren't visible to the hooks. Planned: a pre-commit check that runs the policy against `git diff`.
- **Claim overlap between cards** is not checked yet. That belongs to the board.
- **Never add a Stop hook that always blocks.** It forces Claude to keep going and creates the infinite loop this guard prevents. If you add one, it must check `stop_hook_active`.
