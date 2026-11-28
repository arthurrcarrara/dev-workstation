# Docs index and write boundaries

> GENERATED from `.workstation/policy.json` by `node scripts/gen-index.mjs`. Do not edit by hand.
> The boundary hook (`.claude/hooks/boundary-guard.mjs`) enforces exactly this table. First matching row wins.

| Path | Kind | Create | Edit | Purpose |
|---|---|---|---|---|
| `.workstation/**` | harness | — | — | Policy, active role and guard state. Changed only by scripts or humans. |
| `.git/**` | harness | — | — | Git internals (hooks, config, refs). Never written by agents. |
| `.claude/hooks/**` | harness | — | — | Hook scripts. Agents cannot weaken their own harness. |
| `.claude/settings.json` | harness | — | — | Hook registration. Agents cannot weaken their own harness. |
| `.claude/skills/**` | harness | — | — | Workstation skills (/work-card). Agents cannot rewrite their own pipeline. |
| `.claude/agents/**` | harness | — | — | Subagent definitions and their model routing. Changed by humans only. |
| `profiles/**` | harness | — | — | Stack profiles (phases, sensors, rules). Changed by humans only. |
| `workstation.config.json` | harness | — | — | Project integration config (profile, sensor overrides). Changed by humans only. |
| `.github/workflows/**` | harness | — | — | CI pipelines are sensors. Agents cannot weaken them. |
| `docs/INDEX.md` | generated | — | — | Generated from .workstation/policy.json. Never hand-edited. |
| `knowledge/generated/**` | generated | — | — | Graphify output, component inventory. Rebuilt by scripts, never hand-edited. |
| `**/_TEMPLATE*` | human | — | — | Templates. Changed by humans only. |
| `**/_TEMPLATE/**` | human | — | — | Template folders. Changed by humans only. |
| `knowledge/legacy/**` | owned | `legacy-inspector` | `legacy-inspector` | Extracted legacy business rules, each with file:line source and inferred/confirmed status. |
| `knowledge/decisions/open/**` | open | `*` | `*` | Unresolved decisions (DEC-xxx). Anyone may open or update one; a card cannot close while a linked DEC is open. |
| `knowledge/decisions/adr/**` | append-only | `card:*`, `doc-sync` | — | Accepted decisions (ADR-xxx). New file per decision; existing ADRs are never edited, only superseded by a new one. |
| `knowledge/debt/**` | append-only | `card:*`, `doc-sync` | `doc-sync` | Tech debt register (DEBT-xxx), one file per item. Cards create; only doc-sync updates status. |
| `knowledge/architecture/**` | sync-only | `doc-sync` | `doc-sync` | Living architecture overview. Changed only by doc-sync, one card at a time. |
| `CLAUDE.md` | sync-only | `doc-sync` | `doc-sync` | Project instructions for Claude. Changed only by doc-sync. |
| `flows/*/FLOW.md` | generated | — | — | Flow index, generated from the recipes by scripts/gen-flows.mjs. Never hand-edited. |
| `flows/**` | recipes (claims) | `recipe-extractor`, `session`, `card:*` | `recipe-extractor`, `session`, `card:*` | UX recipes (one user-visible state change each). Drafted by recipe-extractor, a session or the owning card (which must claim the flow). Status moves to confirmed/locked only through scripts. |
| `cards/*/log.jsonl` | log | — | — | Card event log (pilot metrics). Written only through scripts/card-log.mjs and the hooks. |
| `cards/{id}/**` | card-owned | `card:{id}`, `session` | `card:{id}` | Per-card spec, plan, tasks, claims and proposed doc changes. A session may create a new card; only that card's agent edits it. |
| `**` | code (claims) | `*` | `*` | Everything else (application code, tests). A card agent may only touch files listed in its cards/<ID>/claims.md. |

## Roles

- `session`: default when no role is set (interactive work with a human).
- `card:<ID>`: an agent working one card. Code writes limited to `cards/<ID>/claims.md`.
- `legacy-inspector`: extracts business rules from the legacy app.
- `recipe-extractor`: drafts UX recipes for a flow (human-set, like the other non-card roles).
- `doc-sync`: applies proposed shared-doc changes, one card at a time.

Set with `node scripts/set-role.mjs <role> [ID]`.

## Git scope

- Protected (agents never write, commit, merge into or push): `main`, `master`, `develop`, `release/*`, `hotfix/*`
- Work branches (agents may write): `feature/*`, `fix/*`, `chore/*`, `card/*`
- A card writes, commits and pushes only on `card/{id}`, in its worktree `../{repo}.worktrees/{id}` (`node scripts/start-card.mjs`).
- Any other branch, or a detached HEAD, is read-only for agents. Force pushes, --no-verify, git config changes and history rewrites are human-only.
- Agents work and commit locally only. Pushing, remote changes and GitHub writes are the human's.

## Loop guard

Blocks after the same command runs 5 times, the same file is edited 8 times, or 400 tool calls in one session. Reset with `node scripts/reset-guard.mjs`.
