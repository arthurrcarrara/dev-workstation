# Developer workstation

A stack-agnostic harness for AI-assisted development with Claude Code. It lives **inside each project but invisible to it**: nothing is committed to the project, and nothing touches your user-level Claude settings. It keeps agents within boundaries, stops loops, gives every card a checked path from "ready" to "done", and builds up knowledge of the project (business rules, behavior recipes, decisions, debt) as you work.

It works with any scope: frontend, backend, CLI tools, jobs, libraries, new code or old. Nothing in the core assumes a stack; stack specifics live in profiles and in each project's config.

Everything is enforced by hooks and scripts, not by asking the agent nicely.

## Layout in a project

```
<project>/                      your repo, unchanged
  .claude/settings.local.json   the workstation hooks (merged with yours)
  .claude/skills/  .claude/agents/   /work-card, /console, /extract-recipes, /prove-recipe + subagents
  .workstation/                 its own local git repo: the project's knowledge
    policy.json  config.json    boundaries, sensors and proof commands  (yours to edit)
    INDEX.md                    generated from the policy
    knowledge/                  brief, business rules (rules/), decisions (DEC, ADR), debt, architecture
    flows/<flow>/               recipes (observable behavior) + generated FLOW.md
    cards/<ID>/                 spec, plan, tasks, claims, log, pr.md
    bin/ hooks/ profiles/ templates/   harness copy (refreshed by the installer, not knowledge)
    reviews/<kind>/<id>.jsonl   your verdicts from the live console (approve / changes / comment)
    state/                      active role, loop-guard counters, console inbox, console.html (the UI, regenerated)
  .worktrees/<branch>/          checkouts of your feature branches, when not checked out elsewhere
```

All of it is listed in the project's `.git/info/exclude`: the project's local ignore file, which isn't shared and applies to all its worktrees. `git status` in the project stays clean.

## Install

```bash
node install.mjs ../my-project                    # from this repo
```
Re-running it upgrades the harness and never touches the project's policy, config or knowledge. If your policy is older than the harness, the installer says so; `--reset-policy` adopts the current default and keeps yours as `policy.json.bak`. Then set the project's commands in `.workstation/config.json`:

```json
{
  "profile": "generic",
  "sensors": { "test": "npm test", "lint": "npm run lint", "typecheck": null, "build": null },
  "proof":   { "unit": "npm test -- {file}", "integration": null, "e2e": "npx playwright test {file}" }
}
```
Use whatever your stack runs: `pytest {file}`, `go test ./...`, `dotnet test`, `bats {file}`. Commands run in the card's checkout with its own tools first on `PATH`: `.venv/bin` (or `venv/bin`) and `node_modules/.bin`, when they exist. So `pytest` means the project's virtualenv pytest, with no activation or config change; override the folders with `"toolPaths"` in `config.json`. Proof levels are `unit`, `integration` and `e2e` by default; a stack profile can add its own (e.g. `component` for UI).

To remove it: delete `.workstation/`, `.worktrees/` (after `git worktree prune`), the workstation entries in `.claude/` and the block in `.git/info/exclude`.

## How work flows

1. **You create a feature branch** from your stable version: `git branch feature/invoice-export v1.4.0`. The workstation never creates or chooses branches.
2. **Start Claude Code in the project root** and run `/work-card new "Export invoices as CSV"`.
   - Claude asks which branch and which type, then runs `start-card.mjs`.
   - That picks up your branch where it's checked out, or creates a worktree for it in `.worktrees/`.
   - The knowledge repo moves to a branch with the same name, and the card becomes active.
3. **The pipeline runs** (below). Code is written only in your branch's checkout, within the card's claims.
4. **Everything is committed locally.** Code goes on your branch. Knowledge saves itself on the knowledge repo's same-named branch after every stage (see "Saving knowledge"). `pr.md` holds a PR description.
5. **You review and push.** Agents never push, never open PRs, never write to GitHub.
6. **After the code is merged,** the card's knowledge moves into stable knowledge (the knowledge repo's `main`) by itself: at the start of every session and before the next card starts, `sync-knowledge.mjs` asks GitHub (read-only, `gh pr list`) whether the PR merged, or, without `gh`, whether the pushed branch is in the remote's default branch as of your last fetch. A PR closed without merging is reported, never discarded for you: if the code was abandoned, `! node .workstation/bin/merge-knowledge.mjs feature/invoice-export --discard` drops it (and the same script without `--discard` merges by hand). A `discover` card has no code, so its knowledge merges as soon as it's done. Set `knowledge.mergeWhenShipped: false` in policy.json to merge everything by hand. The console's Now tab shows whatever is left.

So stable knowledge only ever describes code that actually shipped. One card is active per project at a time.

## Saving knowledge

Set in `policy.json` → `knowledge`:

| Setting | Default | Effect |
|---|---|---|
| `autoCommit` | `true` | After every stage, plan approval, done or abort, the card's knowledge is committed on its own knowledge branch. Nothing sits unsaved. |
| `autoMerge` | `"discover"` | When a card is done: `"discover"` merges discover cards into stable right away, since they change no code. `"always"` merges every card without waiting for its code to be merged. `false` leaves all merging to you. |
| `mergeWhenShipped` | `true` | Every other card's knowledge merges into stable by itself once its code is merged (PR merged on GitHub, or pushed branch in the remote's default branch). Checked at session start and before a new card starts. A closed, unmerged PR is reported and left for you. |

If an automatic merge hits a conflict, it's aborted and the branch is left as it was; the console then asks you to merge by hand.

## The console: your UI for the development

`.workstation/state/console.html` is one page with everything, regenerated by Claude at every stage and whenever it needs you (or by you: `node .workstation/bin/gen-console.mjs`, or `/console` in the session). Open it in your browser.

It has tabs, and everything inside them has its own address too: a card and its section (`#card/CARD-3/log`), a decision (`#decisions/ADR-004`), a document (`#docs/brief`), a rule's trace (`#rules/R-SYNC-001`), a changed file, a debt item. So the browser's Back button works, you can bookmark any view, and a **← Back** button with a breadcrumb sits on top of every detail page (Esc works too). Long documents, lists and logs are collapsible sections with **Expand all / Collapse all**; searching (`/`) opens the sections that match.

| Tab | What it shows |
|---|---|
| **Now** | What needs you, with ready-to-paste messages: answer an open decision, approve or change a plan, reset a tripped loop guard, push a finished branch (with its PR description), merge knowledge. Beside it: the active card, health, recent activity. |
| **Board** | Cards by stage (intake → explore → plan → build → review → close → done), filterable by type. |
| **Card** | One card: stage stepper, then Spec, Plan & tasks, Claims, Recipes (delivered and kept), Log, PR. |
| **Docs** | The project's brief, architecture and glossary, plus accepted decisions. |
| **Rules & recipes** | Business rules (click one to trace it: source → decision → recipes → tests → cards) and recipes by flow with status, actor, surface and proof. |
| **Trace map** | Every link in the knowledge on one page: rules and decisions → recipes → proof tests → cards. Click anything to light up its chain; filter by flow. **Show gaps** lists what the links don't cover: rules no recipe cites, proven rules still unlocked, recipes without a proof test or a card, proof files that can't be found, citations that point nowhere. |
| **Decisions** | Open questions with an answer box, accepted ADRs with their history. |
| **Changes** | What the current card changed in knowledge vs stable, file by file, and branches waiting to merge. |
| **Debt** | Shortcuts taken on purpose: open, scheduled, paid. |
| **Metrics** | Cards done, first-review-clean rate, your interventions, loop trips; per-card table. |
| **Settings** | Read-only view of checks, git scope, knowledge saving, loop guard, outside access, boundaries, and the installed workstation version. |

The page is private: it lives in `state/` (never committed, not even to the knowledge repo) and loads nothing from the internet. Opened as a file, its buttons copy a message that you paste into the Claude session.

### Interactive console (live, no copy and paste)

Run the console server in **your own terminal** (not through Claude), from the project:

```bash
node .workstation/bin/serve.mjs --open      # prints http://127.0.0.1:4777/?t=<secret> and opens it
```

Now the page is live: it updates within a second when the session writes a spec, plan, ADR, rule or log entry, and its buttons act:

| You do | What happens |
|---|---|
| **Approve plan** / **Request changes** | Logs `plan-approved` (or the change request) on the card and tells the session. |
| **Send answer** to an open decision | The session records it (resolves the DEC, writes an ADR) and continues. |
| **Approve / Request changes / Comment** on a spec, plan, doc, ADR, rule, recipe, diagram or debt item | Records your verdict in `.workstation/reviews/` and tells the session. Approving a draft rule marks it `confirmed` (and `locked` if its recipes are already proven); approving a draft recipe runs `confirm-recipe` (it refuses if the recipe has no evidence or open decisions). |
| **Merge into stable** / **Discard**, **Reset the loop guard**, **Mark debt scheduled/paid** | Runs the workstation's own script directly. No tokens. |
| **Message the session** | Free text to Claude. |

**How it reaches Claude.** Actions for Claude go to `state/inbox.jsonl`. The `inbox.mjs` hook (installed for `Stop` and `UserPromptSubmit`) hands them over: when Claude finishes its current step it continues with them, and otherwise they're attached to your next message. The **To the session** panel shows what's waiting (you can withdraw it) and what was delivered. A session that's idle waiting for you can't be woken from outside: type anything (or just "go") and it picks them up. This works wherever Claude Code runs against this folder (terminal, VS Code, the desktop app's Code tab); not in cloud sessions.

**Diagrams.** Mermaid `sequenceDiagram` and `flowchart`/`graph` blocks in any knowledge doc or spec are drawn in the page (offline, no library), each with its source and its own review bar. Each recipe flow also gets a generated flow diagram you can approve. Ask Claude to put flows, sequences and state models in mermaid blocks, and review them as pictures.

**Safety.** The server listens on 127.0.0.1 only. The link's secret is made at start-up, kept only in memory, and becomes a `SameSite=Strict`, HTTP-only cookie. Actions must come from the page itself (origin, host and a custom header are checked). They are a fixed list that run the workstation's own scripts; nothing pushes, touches code, or writes protected branches. Agents can't start the server, call its API, write the inbox or forge reviews (bash-guard and the boundary policy block it). Stop it with Ctrl+C; the static page keeps working.

## Card types

| Type | For | Required phases | Writes code |
|---|---|---|---|
| `maintain` | Fix and keep running | understand, implement, verify | yes |
| `modernize` | Same behavior, better implementation | understand, **lock-behavior**, implement, verify | yes |
| `new` | Something that did not exist | understand, **spec**, implement, verify | yes |
| `discover` | Gather knowledge: rules, recipes, brief, open questions | understand, document | **no** |

`discover` is how the workstation learns a project before changing it: mapping existing behavior, recording business rules, and finding open questions, before any code changes. Its recipes then become the `keeps` of the cards that change that area.

## The pipeline: /work-card

| Stage | Who | Gate |
|---|---|---|
| Intake | orchestrator; grills you if the spec is unclear | `check-card --intake` |
| Explore | **card-explorer** (haiku, read-only) | summary in plan.md |
| Plan | orchestrator: phases, tasks with done checks, claims | `check-card` + **your approval** |
| Build | **card-builder** (sonnet), one task at a time; the orchestrator re-runs each done check | max 2 retries per task, then a DEC and you |
| Review | **card-reviewer** (opus), never the author | must-fix = 0; max 2 rounds, then you |
| Close | orchestrator: brief/architecture updates, ADRs, pr.md, local commits | `check-card --done` |

Run the session on your strongest model: it plans and verifies; the subagents are pinned to theirs.
`/prove-recipe` hands proof tests to **recipe-prover** (haiku), which writes one test per recipe
(Given → setup, When → one trigger, each Then → one assertion); card-builder stays on sonnet for code.

## Recipes: observable behavior

A **flow** (a user journey, an API workflow, a pipeline, a command) is split into **recipes**, one per observable behavior change, on any interface:
- **Given:** a starting state (including mocked API responses)
- **When:** exactly one trigger: a user action, an API call, a command, a scheduled run, an event
- **Then:** 1 to 5 outcomes checkable from outside: what's shown, returned, printed, stored, sent or emitted
- **Evidence:** `file:line @commit`

Each recipe also says who triggers it (`actor`: user, client, operator, system, schedule) and where it's observed (`surface`: ui, api, cli, job, event, lib). Proving every recipe proves the flow.

**Lifecycle:** `draft` → `confirmed` → `locked`.
- **Confirmed:** by `confirm-recipe.mjs`, which requires evidence and no open decisions.
- **Locked:** by `prove.mjs`, only when the proof test actually passes.
- Agents can't write `confirmed` or `locked` by hand; a locked recipe can only change by explicitly unlocking it; modernize cards can't unlock at all.

**Proof tests are code:** they live in the project, on your branch. Recipes live in the workstation and point to them.

| In the card spec | Meaning |
|---|---|
| `recipes:` | what the card delivers. For `new`, these are the spec, and their tests must fail first (`prove.mjs --expect-fail`). |
| `keeps:` | existing behavior the card must not break. This forces the `lock-behavior` phase: they're proven on the current code before anything changes. |

A card is done only when all its recipes and keeps are locked.

## Business rules

`.workstation/knowledge/rules/<domain>.md` holds the project's rules in business language, whatever their origin. Each rule records its source:
- `code: file:line @commit`, read from existing code
- `spec: <card or doc>`
- `stakeholder: <who>, <date>`

Rules go `draft` → `confirmed` → `locked`:
- **Confirmed** by you: approve it in the console.
- **Locked** once it is confirmed and every recipe citing it in `rules:` is proven. `prove.mjs` locks the
  rules a recipe cites when it locks that recipe; approving a draft rule whose recipes are already proven
  locks it at once; `lock-rules.mjs` catches up any others (`--check` only lists them). "Proven by" is filled in.
  A draft rule never locks on a passing test alone: the test shows the code does it, not that it's the rule you want.

Two more statuses mark rules that no recipe needs to cite: `superseded` (another rule replaced it) and
`constraint` (scope or architecture, not behavior a test can show). The trace map doesn't count them as gaps.
Cards and the `rule-extractor` role write rules.

## Boundaries

`.workstation/INDEX.md` lists every rule; it's generated from `policy.json`, so the two can't drift apart. In short:
- **Harness:** hooks, scripts, profiles, templates, policy, config, `.claude` files and git internals. Humans only.
- **Generated files:** `INDEX.md`, `FLOW.md` and graphs. Written only by scripts.
- **Shared knowledge:** the brief, architecture docs and debt. A card updates them directly on its own knowledge branch, and you review them when you merge that branch, so there's no separate doc-sync step.
- **Decisions:** open ones (DEC) are open to anyone; accepted ones (ADR) are append-only.
- **Cards:** each card's folder is written only by that card; its log only by scripts.
- **Business rules:** written by cards or `rule-extractor`.
- **Outside the project:** nothing, except Claude Code's memory folder for *this* project (`~/.claude/projects/<project>/memory/`), so Claude can remember your preferences and decisions across sessions. Other projects' memory and Claude's settings stay off limits. Extra paths can be allowed in `policy.json` → `outside.allow`.
- **Code:** only in the checkout of the active card's branch, and only within its claims. Discover cards write none.

## Git scope

- Agents write code only in a checkout that's on the **card's own branch**, the one you handed over. Your main checkout is untouched unless that branch is checked out there.
- **Protected branches** (`main`, `master`, `develop`, `release/*`, `hotfix/*`), other branches, a detached HEAD and other repositories are read-only.
- **Everything stays local** (`allowPush: false`): no `git push`, no remote changes, no `gh pr create/merge/comment`, no `gh api` writes. Reading (`git fetch`, `gh pr view`) is fine.
- **Always human-only:** `--no-verify`, `git -c core.hooksPath=…`, git config changes, `clean`, `filter-branch`, `update-ref`, `reflog`, `gc`, deleting or renaming protected branches, and `worktree remove --force`.
- **The knowledge repo has its own rules.** Its `main` is not your project's `main`. A card commits knowledge only on its same-named branch. Outside a card, agents may commit on the knowledge `main` (an upgrade, a recipe drafted in session). A card's knowledge reaches it only through a merge: `sync-knowledge.mjs` once the code has shipped, or `merge-knowledge.mjs` by you.

## Shell commands

The shell guard applies the same rules to commands that write files: redirects (`>`, `>>`), `tee`, `mv`, `cp`, `ln`, `rm`, `touch`, `truncate`, `sed -i`. Text inside quotes and heredoc bodies is never read as shell syntax, so a commit message containing `<noreply@…>` or `a > b` is just text.

## Roles

`session` (default), `card:<ID>` (the active card), `rule-extractor`, `recipe-extractor` and `doc-sync`. Agents may enter a card from `session`, and return to `session` from any role. Taking any other role is yours: `! node .workstation/bin/set-role.mjs <role>`. Resetting the loop guard and merging knowledge are also yours.

## Loop guard

It trips on **real loops, not steady work**. Everything is counted since the last commit on any local branch (project, worktrees or knowledge repo), so a long card that keeps committing never trips it.

| Trips when the agent… | Default |
|---|---|
| runs the same command again with no file changed in between | more than 5 times |
| makes the exact same edit to a file again | more than 2 times |
| undoes and redoes the same change (or flips a file between two versions) | more than 2 times |
| edits one **code** file an unusual number of times | more than 40 edits |
| makes many tool calls without a commit | 400 calls |

Edits to workstation documents (`.workstation/cards/`, `flows/`, `knowledge/`) never count toward the per-file budget: recording ten answers into `spec.md` one by one is normal work. Running tests after every change is normal too, because a file change resets the command count.

When it trips, it stays tripped until a commit or your reset, but still lets the agent write the DEC it asks for (`escapePaths`); blocked calls aren't counted. The agent records what it tried in that DEC and asks you. After you've looked: `node .workstation/bin/reset-guard.mjs`. The limits are in `policy.json` → `loopGuard`.

## Metrics for validating the process

`node .workstation/bin/card-report.mjs` shows, per card:
- hours
- review rounds, and whether the first review was clean
- must-fix findings
- your interventions
- loop trips and sensor failures
- decisions and debt created

## Scripts (.workstation/bin)

| Script | Purpose |
|---|---|
| `start-card.mjs --branch <b> --type <t> [--title] [--id]` | pick up your branch, mirror the knowledge branch, create and activate the card |
| `check-card.mjs <ID> [--intake\|--done]` | definition of ready / done |
| `run-sensors.mjs [names]` | the project's checks, in the card's checkout |
| `check-recipes.mjs [flow]` · `confirm-recipe.mjs <id> --by <who>` · `prove.mjs <id> [--expect-fail]` · `gen-flows.mjs` | recipes |
| `lock-rules.mjs [--check]` | lock confirmed rules whose recipes are all proven |
| `gen-console.mjs` · `serve.mjs [--port] [--open]` | the console page · the live, interactive console (yours to run) |
| `card-log.mjs` · `card-report.mjs` | metrics |
| `set-role.mjs` · `reset-guard.mjs` · `merge-knowledge.mjs <branch> [--discard]` | controls (the last two are yours) |
| `doctor.mjs [--check]` | checks and repairs the knowledge repo: commits workstation files, moves a card's stray changes to its branch, puts the repo on the active card's branch with stable knowledge in. Safe for agents |
| `sync-knowledge.mjs [--quiet]` | merges finished cards' knowledge once their code has shipped (also runs at session start and in `start-card.mjs`) |
| `gen-index.mjs [--check]` · `new-card.mjs` | internals |

## Known gaps

- **Writes from inside programs** (`node -e`, a build tool) aren't visible to the hooks. The git rules still stop them reaching a protected branch through a commit.
- **One active card per project.** Parallel cards would need a role per checkout.
- **Sessions must start in the project root.** The hooks live in `.claude/settings.local.json` there, and a session started inside a worktree wouldn't load them.
- **Never add a Stop hook that always blocks.** It forces Claude to keep going: the exact loop the guard prevents. (`inbox.mjs` blocks a stop only to deliver new console messages, each once.)
- **An idle session can't be woken by the console.** Console messages arrive when Claude finishes a step or with your next message.
- **Diagrams:** only mermaid `sequenceDiagram` and `flowchart`/`graph` are drawn; other kinds show their source.

## Developing the workstation

```
install.mjs                     installer
harness/workstation/            → <project>/.workstation/  (bin, hooks, profiles, templates, seed)
harness/claude/                 → <project>/.claude/       (skills, agents, settings.hooks.json)
tests/test-workstation.mjs      end-to-end: installs into a real temp project and exercises everything
```
