#!/usr/bin/env node
// Generate .workstation/INDEX.md from .workstation/policy.json, so the readable index can never
// drift from what the hooks enforce.
//   node .workstation/bin/gen-index.mjs           write
//   node .workstation/bin/gen-index.mjs --check   exit 1 if stale
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { rootOrExit, ws, loadPolicy } from "../hooks/lib.mjs";

const root = rootOrExit();
const policy = loadPolicy(root);
const fmt = (a) => (a && a.length ? a.map((r) => `\`${r}\``).join(", ") : "—");
const lg = policy.loopGuard;
const g = policy.git;

const out = [
  "# Workstation index and write boundaries",
  "",
  "> GENERATED from `.workstation/policy.json` by `node .workstation/bin/gen-index.mjs`. Do not edit by hand.",
  "> The hooks in `.workstation/hooks/` enforce exactly this. First matching row wins.",
  "",
  "Paths starting with `.workstation/` are workstation data (a local git repo, never committed to the project).",
  "Every other path is project code, judged inside the checkout of the card's branch.",
  "",
  "| Path | Kind | Create | Edit | Purpose |",
  "|---|---|---|---|---|",
  ...policy.rules.map((r) => `| \`${r.path}\` | ${r.kind}${r.claimsRequired ? " (claims)" : ""} | ${fmt(r.create)} | ${fmt(r.edit)} | ${r.description} |`),
  "",
  "## Roles",
  "",
  "- `session`: default when no role is set.",
  "- `card:<ID>`: the active card (one per project). Code writes limited to its claims, on its branch.",
  "- `rule-extractor`: records business rules from code, specs or stakeholders.",
  "- `recipe-extractor`: drafts recipes (observable behavior) for a flow.",
  "- `doc-sync`: edits shared knowledge outside a card. Rarely needed: cards update it on their own branch. Only you take it.",
  "",
  "Agents may only enter a card from `session` and return to `session`; the other roles are set by the human: `! node .workstation/bin/set-role.mjs <role>`.",
  "",
  ...(g?.enabled
    ? [
        "## Git scope",
        "",
        "- Cards pick up a feature branch **you create** (from your stable version): `node .workstation/bin/start-card.mjs --branch <branch> --type <type>`.",
        `- Code is written only in the checkout of that branch (where it's checked out, or a new worktree at \`${g.worktreeDir}\`).`,
        `- Protected (never written, committed, merged into or pushed by agents): ${fmt(g.protectedBranches)}.`,
        `- Work branches: ${fmt(g.workBranches)}. Any other branch, or a detached HEAD, is read-only for agents.`,
        "- The knowledge repo (`.workstation/`) has a branch with the same name per card; its `main` is stable knowledge. A card's knowledge reaches it once the card's code is merged (by itself, via `sync-knowledge.mjs`, or by you with `merge-knowledge.mjs`).",
        g.allowPush
          ? "- Agents may push work branches (never protected ones, never force)."
          : "- Agents work and commit locally only. Pushing, remote changes and GitHub writes are yours.",
        "- Force pushes, --no-verify, git config changes and history rewrites are human-only.",
        "",
      ]
    : []),
  "## Saving knowledge",
  "",
  (() => {
    const k = { autoCommit: true, autoMerge: "discover", mergeWhenShipped: true, ...(policy.knowledge || {}) };
    return `- ${k.autoCommit ? "A card's knowledge is committed on its own branch after every stage, plan approval, done or abort." : "Auto-commit is off: cards commit their knowledge at close."}\n- ${k.autoMerge === "always" ? "Every card's knowledge merges into stable when the card is done." : k.autoMerge === "discover" ? (k.mergeWhenShipped !== false ? "Discover cards merge into stable when done; other cards merge by themselves once their code is merged (checked at session start and before a new card starts: sync-knowledge.mjs)." : "Discover cards merge into stable when done; other cards wait for you to merge (merge-knowledge.mjs) after their code is merged.") : "You merge every card's knowledge yourself (merge-knowledge.mjs)."}`;
  })(),
  "",
  "## Loop guard",
  "",
  `Trips on real loops, not steady work: the same command ${lg.sameCommandMax ?? 5}+ times with no file changed in between, the same edit ${lg.sameEditMax ?? 2}+ times, a change undone and redone ${lg.revertMax ?? 2}+ times, more than ${lg.fileEditBudget ?? 40} edits to one code file (workstation documents don't count), or ${lg.toolCallsSinceProgressMax ?? lg.toolCallsMax ?? 400} tool calls, all counted since the last commit. The open DEC file stays writable after a trip. Reset (human): \`node .workstation/bin/reset-guard.mjs\`.`,
  "",
].join("\n");

const target = ws(root).index;
if (process.argv.includes("--check")) {
  if (!existsSync(target) || readFileSync(target, "utf8") !== out) {
    console.error(".workstation/INDEX.md is stale. Run: node .workstation/bin/gen-index.mjs");
    process.exit(1);
  }
  console.log(".workstation/INDEX.md is up to date.");
} else {
  writeFileSync(target, out);
  console.log("Wrote .workstation/INDEX.md");
}
