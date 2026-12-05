#!/usr/bin/env node
// Human-only. After a card's code is merged in the project, merge its knowledge branch into
// stable knowledge (the knowledge repo's main), one card at a time.
//   node .workstation/bin/merge-knowledge.mjs feature/loyalty-points
//   node .workstation/bin/merge-knowledge.mjs feature/loyalty-points --discard   (code was abandoned)
import { spawnSync } from "node:child_process";
import { rootOrExit, ws, git, currentRole } from "../hooks/lib.mjs";

const [branch, flag] = process.argv.slice(2);
const root = rootOrExit();
const w = ws(root);
const fail = (m) => {
  console.error(m);
  process.exit(1);
};
// A merge commit needs an author; machines with no git user (CI) get a local one.
const id = git(w.dir, "config", "user.email") ? [] : ["-c", "user.name=workstation", "-c", "user.email=workstation@localhost"];
const run = (...a) => {
  const r = spawnSync("git", ["-C", w.dir, ...id, ...a], { encoding: "utf8" });
  if (r.status !== 0) fail(`git ${a.join(" ")} failed:\n${r.stderr || r.stdout}`);
};
if (!branch) fail("Usage: merge-knowledge.mjs <branch> [--discard]");
if (currentRole(root).startsWith("card:")) fail("A card is still active. Close it first (set-role.mjs session).");
if (!git(w.dir, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) fail(`No knowledge branch '${branch}'.`);
if (git(w.dir, "status", "--porcelain")) fail("The knowledge repo has uncommitted changes. Commit or discard them first.");

run("switch", "main");
if (flag === "--discard") {
  run("branch", "-D", branch);
  console.log(`Discarded knowledge branch ${branch}. Stable knowledge is unchanged.`);
} else {
  run("merge", "--no-ff", "-m", `Knowledge from ${branch}`, branch);
  console.log(`Merged ${branch} into stable knowledge. The knowledge repo is on main.`);
}
