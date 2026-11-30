#!/usr/bin/env node
// Start a card on a feature branch you created. Picks up the branch where it is checked out,
// or creates a worktree for it in .worktrees/. The knowledge repo switches to a branch with the
// same name, so the card's knowledge stays isolated until its code is merged.
//   node .workstation/bin/start-card.mjs --branch feature/loyalty-points --type new --title "Loyalty points" [--id CARD-7]
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { rootOrExit, ws, loadPolicy, currentRole, git, branchMatches, checkoutOf, loadProject, knowledgeSettings, commitKnowledge, syncKnowledge } from "../hooks/lib.mjs";

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const fail = (m) => {
  console.error(m);
  process.exit(1);
};
const root = rootOrExit();
const w = ws(root);
const g = loadPolicy(root).git;
const branch = opt("--branch");
const type = opt("--type");
const types = Object.keys(loadProject(root).profile.cardTypes);

if (!branch || !types.includes(type)) fail(`Usage: start-card.mjs --branch <your-feature-branch> --type <${types.join("|")}> [--title "..."] [--id CARD-ID]`);
const role = currentRole(root);
if (role.startsWith("card:")) fail(`Card ${role.slice(5)} is active. One card at a time: finish it or run 'node .workstation/bin/set-role.mjs session' first.`);
if (!git(root, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) fail(`Branch '${branch}' doesn't exist. Create it yourself first (git branch ${branch} <stable-version>); cards pick up your branch, they don't create it.`);
if (branchMatches(g.protectedBranches, branch)) fail(`'${branch}' is protected. Cards work on a feature branch you create from it.`);
if (!branchMatches(g.workBranches, branch)) fail(`'${branch}' isn't a work branch (${g.workBranches.join(", ")}).`);

// Code checkout: wherever the branch is already checked out, otherwise a new worktree.
let checkout = checkoutOf(root, branch);
if (!checkout) {
  checkout = resolve(root, g.worktreeDir.replace("{branch}", branch.replaceAll("/", "-")));
  if (existsSync(checkout)) fail(`${checkout} exists but isn't a checkout of ${branch}.`);
  const r = spawnSync("git", ["-C", root, "worktree", "add", checkout, branch], { encoding: "utf8" });
  if (r.status !== 0) fail(`git worktree add failed:\n${r.stderr}`);
}

// Knowledge: first bring in what earlier cards shipped, so this card starts from current stable.
const synced = syncKnowledge(root).results.filter((r) => r.merged || r.state === "closed").map((r) => r.msg);
// Then a same-named branch in the knowledge repo, from its main (stable knowledge).
if (git(w.dir, "status", "--porcelain")) fail("The knowledge repo (.workstation/) has uncommitted changes. Commit or discard them first.");
const kExists = git(w.dir, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
const sw = spawnSync("git", ["-C", w.dir, "switch", ...(kExists ? [branch] : ["-c", branch, "main"])], { encoding: "utf8" });
if (sw.status !== 0) fail(`Couldn't switch the knowledge repo to ${branch}:\n${sw.stderr}`);

const nc = spawnSync("node", [join(w.dir, "bin", "new-card.mjs"), ...(opt("--id") ? [opt("--id")] : []), "--type", type, "--branch", branch, ...(opt("--title") ? ["--title", opt("--title")] : [])], { cwd: root, encoding: "utf8" });
if (nc.status !== 0) fail(nc.stderr);
const id = nc.stdout.trim();
spawnSync("node", [join(w.dir, "bin", "set-role.mjs"), "card", id], { cwd: root });
const policyAll = loadPolicy(root);
const saved = knowledgeSettings(policyAll).autoCommit ? commitKnowledge(root, branch, `${id}: created`) : "knowledge: auto-commit off";

for (const m of synced) console.log(m);
console.log(`Card ${id} started (${type}).
  code:      ${branch} at ${checkout}
  knowledge: .workstation/ on ${branch} (from stable main); ${saved}
  role:      card:${id}
Next, in Claude Code from ${root}:  /work-card ${id}`);
