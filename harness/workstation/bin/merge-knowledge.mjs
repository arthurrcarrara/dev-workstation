#!/usr/bin/env node
// Human-only. Merge a card's knowledge branch into stable knowledge (the knowledge repo's main),
// normally after the card's code is merged in the project. Discover cards (and every card, with
// policy knowledge.autoMerge = "always") are merged automatically when done.
//   node .workstation/bin/merge-knowledge.mjs feature/loyalty-points
//   node .workstation/bin/merge-knowledge.mjs feature/loyalty-points --discard   (code was abandoned)
import { spawnSync } from "node:child_process";
import { rootOrExit, ws, git, currentRole, mergeKnowledge } from "../hooks/lib.mjs";

const [branch, flag] = process.argv.slice(2);
const root = rootOrExit();
const w = ws(root);
const fail = (m) => {
  console.error(m);
  process.exit(1);
};
if (!branch) fail("Usage: merge-knowledge.mjs <branch> [--discard]");
if (currentRole(root).startsWith("card:")) fail("A card is still active. Close it first (set-role.mjs session).");
if (!git(w.dir, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) fail(`No knowledge branch '${branch}'.`);
if (git(w.dir, "status", "--porcelain")) fail("The knowledge repo has uncommitted changes. Commit or discard them first.");

if (flag === "--discard") {
  const run = (...a) => {
    const r = spawnSync("git", ["-C", w.dir, ...a], { encoding: "utf8" });
    if (r.status !== 0) fail(`git ${a.join(" ")} failed:\n${r.stderr || r.stdout}`);
  };
  run("switch", "-q", "main");
  run("branch", "-D", branch);
  console.log(`Discarded knowledge branch ${branch}. Stable knowledge is unchanged.`);
} else {
  const r = mergeKnowledge(root, branch);
  if (!r.ok) fail(r.msg);
  console.log(`${r.msg}. The knowledge repo is on main.`);
}
