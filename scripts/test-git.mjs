#!/usr/bin/env node
// Git scope tests against real repositories and worktrees.  node scripts/test-git.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ws = process.cwd();
const tmp = mkdtempSync(join(tmpdir(), "ws-git-"));
const repo = join(tmp, "repo");
const other = join(tmp, "other");
mkdirSync(repo);
mkdirSync(other);
let failed = 0;
const check = (desc, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${desc}${ok ? "" : "  " + detail}`);
};
const sh = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: "utf8" });
const git = (args, cwd = repo) => sh("git", args, cwd);

// A project with the workstation installed and committed on main.
git(["init", "-q", "-b", "main"]);
git(["config", "user.email", "t@t"]);
git(["config", "user.name", "t"]);
git(["init", "-q", "-b", "main"], other);
sh("node", [join(ws, "scripts", "install.mjs"), repo], ws);
mkdirSync(join(repo, "src"));
writeFileSync(join(repo, "src", "a.ts"), "export const a = 1;\n");
git(["add", "-A"]);
git(["commit", "-q", "-m", "init"]);

const hook = (name, tool, toolInput, cwd = repo) =>
  spawnSync("node", [join(repo, ".claude", "hooks", name)], {
    input: JSON.stringify({ session_id: "g", cwd, tool_name: tool, tool_input: toolInput }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    encoding: "utf8",
  });
const write = (path, cwd) => hook("boundary-guard.mjs", "Write", { file_path: path, content: "x" }, cwd).status;
const bash = (command, cwd) => hook("bash-guard.mjs", "Bash", { command }, cwd).status;
const expect = (desc, want, got) => check(desc, got === want, `(expected ${want}, got ${got})`);

// ---- on main (protected) ----
expect("write on main is blocked", 2, write(join(repo, "src", "a.ts")));
expect("shell write on main is blocked", 2, bash("echo x > src/a.ts"));
expect("commit on main is blocked", 2, bash("git commit -m x"));
expect("merge into main is blocked", 2, bash("git merge feature/x"));
expect("restoring files on main is blocked", 2, bash("git checkout -- src/a.ts"));
expect("push of main (no refspec) is blocked", 2, bash("git push"));
expect("reading is fine on main", 0, bash("git status && git log --oneline -3"));
expect("switching branches is fine", 0, bash("git checkout feature/x"));
let r = sh("node", ["scripts/new-card.mjs", "CARD-1", "--type", "maintain"], repo);
check("new-card refuses a protected branch and points to start-card", r.status === 1 && /start-card/.test(r.stderr), r.stderr);

// ---- on a work branch ----
git(["switch", "-q", "-c", "feature/x"]);
expect("write on a feature branch is allowed", 0, write(join(repo, "src", "a.ts")));
expect("shell write on a feature branch is allowed", 0, bash("echo x > src/a.ts"));
expect("commit on a feature branch is allowed", 0, bash("git add -A && git commit -m x"));
expect("push of the feature branch is allowed", 0, bash("git push origin feature/x"));
expect("push without refspec from a feature branch is allowed", 0, bash("git push -u origin"));
expect("push to main is blocked", 2, bash("git push origin main"));
expect("push HEAD:main is blocked", 2, bash("git push origin HEAD:main"));
expect("force push is blocked", 2, bash("git push --force origin feature/x"));
expect("force push via + is blocked", 2, bash("git push origin +feature/x"));
expect("force-with-lease is blocked", 2, bash("git push --force-with-lease origin feature/x"));
expect("remote branch delete is blocked", 2, bash("git push origin :feature/x"));
expect("--no-verify is blocked", 2, bash("git commit --no-verify -m x"));
expect("commit -n (no-verify) is blocked", 2, bash("git commit -n -m x"));
expect("changing git config is blocked", 2, bash("git config core.hooksPath /dev/null"));
expect("reading git config is fine", 0, bash("git config --get user.name"));
expect("overriding hooksPath inline is blocked", 2, bash("git -c core.hooksPath=/dev/null commit -m x"));
expect("git clean is human-only", 2, bash("git clean -fdx"));
expect("deleting main is blocked", 2, bash("git branch -D main"));
expect("deleting another work branch is fine", 0, bash("git branch -D feature/old"));
expect("force-removing a worktree is blocked", 2, bash("git worktree remove --force ../x"));
expect("git internals are never written", 2, write(join(repo, ".git", "config")));

git(["switch", "-q", "-c", "experiment"]);
expect("write on a non-work branch is blocked", 2, write(join(repo, "src", "a.ts")));
git(["switch", "-q", "--detach"]);
expect("write on a detached HEAD is blocked", 2, write(join(repo, "src", "a.ts")));
git(["switch", "-q", "feature/x"]);

// ---- card worktree ----
git(["switch", "-q", "main"]);
r = sh("node", ["scripts/start-card.mjs", "CARD-9", "--type", "maintain", "--title", "Fix total"], repo);
const wt = join(tmp, "repo.worktrees", "CARD-9");
check("start-card creates the worktree", r.status === 0 && existsSync(wt), r.stdout + r.stderr);
check("start-card branch is card/CARD-9", git(["symbolic-ref", "--short", "HEAD"], wt).stdout.trim() === "card/CARD-9");
check("card is scaffolded in the worktree, not on main", existsSync(join(wt, "cards", "CARD-9", "spec.md")) && !existsSync(join(repo, "cards", "CARD-9")));
check("role is set in the worktree only", readFileSync(join(wt, ".workstation", "role"), "utf8").trim() === "card:CARD-9" && !existsSync(join(repo, ".workstation", "role")));
check("main worktree is untouched", git(["status", "--porcelain"]).stdout.trim() === "", git(["status", "--porcelain"]).stdout);
r = sh("node", ["scripts/start-card.mjs", "CARD-9", "--type", "maintain"], repo);
check("start-card refuses an existing card branch", r.status === 1);

expect("card writes its own folder in its worktree", 0, write(join(wt, "cards", "CARD-9", "tasks.md")));
expect("card writes are judged by the worktree even from the main session", 0, write(join(wt, "cards", "CARD-9", "plan.md"), repo));
expect("card still can't write unclaimed code", 2, write(join(wt, "src", "a.ts")));
expect("card commits on its own branch", 0, bash("git commit -m x", wt));
expect("card pushes its own branch", 0, bash("git push origin card/CARD-9", wt));
expect("card can't push another branch", 2, bash("git push origin feature/x", wt));
expect("git -C into the card worktree is judged there", 0, bash(`git -C ${wt} commit -m x`, repo));
expect("main session on main still can't write", 2, write(join(repo, "src", "a.ts"), repo));

// ---- other repositories ----
expect("writes into another repository are blocked", 2, write(join(other, "x.ts")));
expect("shell writes into another repository are blocked", 2, bash(`echo x > ${join(other, "x.ts")}`));
expect("scratch files outside any repository are fine", 0, bash(`echo x > ${join(tmp, "scratch.txt")}`));

rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
