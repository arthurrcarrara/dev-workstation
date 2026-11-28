#!/usr/bin/env node
// Start a card in its own branch and worktree, so it never touches protected branches and
// can run in parallel with other cards (each worktree has its own role file).
//   node scripts/start-card.mjs CARD-12 --type new --title "Loyalty submodule" [--base main]
// Creates branch card/CARD-12 from the base branch, a worktree at ../<repo>.worktrees/CARD-12
// (policy.git), scaffolds cards/CARD-12 inside it and sets its role to card:CARD-12.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { loadPolicy, gitContext } from "../.claude/hooks/lib.mjs";

const args = process.argv.slice(2);
const id = args[0];
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const root = process.cwd();
const policy = loadPolicy(root);
const g = policy.git;
const ctx = gitContext(root);

const fail = (m) => {
  console.error(m);
  process.exit(1);
};
if (!/^[\w-]+$/.test(id || "") || !opt("--type")) fail('Usage: start-card.mjs <CARD-ID> --type <type> [--title "..."] [--base <branch>]');
if (!g?.enabled) fail("Git scope is disabled in policy.json; use scripts/new-card.mjs instead.");
if (!ctx) fail("Not a git repository.");

const run = (cmd, a, cwd = root) => {
  const r = spawnSync(cmd, a, { cwd, encoding: "utf8" });
  if (r.status !== 0) fail(`${cmd} ${a.join(" ")} failed:\n${r.stderr || r.stdout}`);
  return r.stdout.trim();
};

const base = opt("--base") || g.baseBranch;
const branch = g.cardBranch.replace("{id}", id);
const mainTop = resolve(ctx.common, ".."); // main worktree root (common dir is <main>/.git)
const wt = resolve(mainTop, g.worktreeDir.replace("{repo}", basename(mainTop)).replace("{id}", id));

if (spawnSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", base]).status !== 0) fail(`Base branch '${base}' not found.`);
if (spawnSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", branch]).status === 0) fail(`Branch '${branch}' already exists. Resume it in its worktree (git worktree list).`);
if (existsSync(wt)) fail(`${wt} already exists.`);

run("git", ["worktree", "add", "-b", branch, wt, base]);
const newCard = ["scripts/new-card.mjs", id, "--type", opt("--type"), ...(opt("--title") ? ["--title", opt("--title")] : [])];
run("node", newCard, wt);
run("node", ["scripts/set-role.mjs", "card", id], wt);

console.log(`Card ${id} started.
  branch:   ${branch} (from ${base})
  worktree: ${wt}
  role:     card:${id} (in that worktree only)
Next:
  cd ${wt} && claude
  /work-card ${id}`);
