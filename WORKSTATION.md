# Developer workstation: step 1 (boundaries + loop guard)

This layer keeps agents from blurring knowledge, decisions and debt, and from looping.
Everything is enforced by Claude Code hooks, not by asking the agent nicely.

## What's here

```
.workstation/policy.json        single source of truth for write boundaries + loop limits
.claude/settings.json           registers the two PreToolUse hooks
.claude/hooks/boundary-guard.mjs  blocks writes the policy doesn't allow for the active role
.claude/hooks/loop-guard.mjs      circuit breaker: repeated commands, file thrashing, call budget
docs/INDEX.md                   GENERATED from policy.json (never hand-edited)
knowledge/
  legacy/        business rules extracted from the legacy app   (legacy-inspector only)
  decisions/open/  unresolved questions, DEC-xxx                 (anyone)
  decisions/adr/   accepted decisions, ADR-xxx                   (append-only)
  debt/            tech debt register, DEBT-xxx                  (cards create, doc-sync updates)
  architecture/    living overview                               (doc-sync only)
  generated/       graph and inventories                         (scripts only)
cards/_TEMPLATE/  spec, plan, tasks, claims, doc-changes
scripts/
  set-role.mjs     set the active role
  gen-index.mjs    regenerate docs/INDEX.md (--check for CI)
  reset-guard.mjs  clear loop-guard counters
  test-hooks.mjs   27 boundary + loop checks (run in CI)
```

Requires Node 18+. No dependencies.

## Install into your repo

1. Copy these files into the repo root. If you already have `.claude/settings.json`, merge the `hooks` block.
2. `node scripts/gen-index.mjs && node scripts/test-hooks.mjs`
3. Commit. Add `node scripts/gen-index.mjs --check && node scripts/test-hooks.mjs` to CI.

## Daily use

```bash
node scripts/set-role.mjs card CARD-123      # before an agent works a card
node scripts/set-role.mjs legacy-inspector   # before extracting legacy rules
node scripts/set-role.mjs doc-sync           # before applying shared-doc changes
node scripts/set-role.mjs session            # back to normal
```

A card agent can only write code listed in `cards/<ID>/claims.md`. Two cards whose claims overlap must not run at the same time.

## Changing a boundary

Edit `.workstation/policy.json` (humans only), then `node scripts/gen-index.mjs`. The index and the enforcement can't drift because one is generated from the other.

## The loop guard

It blocks the next tool call when one session runs the same command more than 5 times, edits the same file more than 8 times, or exceeds 400 tool calls. The agent is told to write what it tried into a `DEC-` file and ask you. After you've looked: `node scripts/reset-guard.mjs`. Tune the limits in `policy.json`.

## Known gaps (to close in later steps)

- **Shell writes bypass the boundary hook.** `echo > file` via Bash isn't checked; only the Write/Edit tools are. Next step: a Bash hook that blocks redirects and `mv`/`cp`/`rm` into protected paths, plus a pre-commit check that runs the same policy against `git diff`.
- **Role switching is trusted.** An agent could run `set-role.mjs` itself. In step 3 the `/work-card` and `/doc-sync` skills will set the role, and a Bash hook will block agents from calling `set-role.mjs`.
- **Claim overlap between cards** is not checked yet. That belongs to the board (step 4).
- **Never add a Stop hook that always blocks.** It forces Claude to keep going and creates exactly the infinite loop this guard prevents. If you add one later, it must check `stop_hook_active`.
