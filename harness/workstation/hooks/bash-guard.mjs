#!/usr/bin/env node
// PreToolUse hook for Bash. Applies the write policy to shell commands, guards git and the
// GitHub CLI, and guards the role, loop-guard and knowledge-merge controls.
//
// Shell writes (best effort): redirects (> >> &>), tee, mv, cp, ln, rm, rmdir, touch,
// truncate, unlink, sed -i. Writes from inside programs (node -e, build tools) aren't visible.
import { existsSync, realpathSync } from "node:fs";
import { join, isAbsolute, resolve } from "node:path";
import {
  readStdin, projectRoot, currentRole, loadPolicy, checkGit, judgeWrite, gitContext,
  branchMatches, cardBranch, RECIPE_REL, deny, ws, maskShell, shellSegments, shellRedirects, shellWords,
} from "./lib.mjs";

const input = readStdin();
const command = input.tool_input?.command || "";
if (!command.trim()) process.exit(0);

const root = projectRoot(input);
if (!existsSync(ws(root).policy)) process.exit(0);
const cwd = input.cwd && existsSync(input.cwd) ? input.cwd : root;
const role = currentRole(root);
const policy = loadPolicy(root);
const g = policy.git;

// Quoted strings and heredoc bodies are masked: their contents are never read as shell syntax.
const masked = maskShell(command);
const segments = shellSegments(command);

// ---------- 1. Human-only controls ----------
// Agents may enter a card from 'session' and return to 'session' from any role. Taking another
// role, switching cards, resetting the loop guard and merging knowledge are the human's.
for (const m of masked.matchAll(/set-role\.mjs\s+([\w:-]+)(?:\s+([\w-]+))?/g)) {
  const [, kind, id] = m;
  const entering = kind === "card" && role === "session";
  const leaving = kind === "session" && role !== "session";
  if (!entering && !leaving) {
    deny(`Role guard: an agent cannot switch from '${role}' to '${kind}${id ? " " + id : ""}'. Agents may only enter a card from 'session' or return to 'session'. Ask the human to run: ! node .workstation/bin/set-role.mjs ${kind}${id ? " " + id : ""}`);
  }
}
if (/reset-guard\.mjs/.test(masked)) deny("Loop guard: only a human may reset the loop guard, after looking at why it tripped.");
if (/merge-knowledge\.mjs/.test(masked)) deny("Knowledge: merging a card's knowledge into stable knowledge is the human's, after the code is merged.");
// The console server and its inbox/reviews speak for the human: agents can't start it, call it or
// forge its records. (Checked on the raw command, so quoting or node -e doesn't hide it.)
if (/serve\.mjs/.test(command)) deny("Console: the console server is the human's. Ask them to run it in their own terminal: node .workstation/bin/serve.mjs");
if (/\b(addReview|addToInbox|writeInbox|takeInbox)\b|inbox\.jsonl|\.workstation\/reviews\//.test(command)) deny("Console: reviews and the console inbox are the human's record. Agents read them in the console's messages; they don't write them.");
if (/(127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(:\d+)?\/(api|events)\b/.test(command)) deny("Console: agents don't call the console server's API; its actions are the human's.");
if (/\/proc\/[^\s/]+\/(environ|cmdline)/.test(command)) deny("Console: reading other processes' environment is blocked (it would expose the console server's secret).");


// ---------- 2. Git ----------
const isProtected = (b) => branchMatches(g?.protectedBranches, b);
const HUMAN_ONLY = ["clean", "filter-branch", "filter-repo", "update-ref", "replace", "reflog", "gc", "prune"];
const CHANGES_CHECKOUT = ["commit", "merge", "rebase", "cherry-pick", "revert", "am", "pull", "reset", "apply", "restore", "rm", "mv"];

for (const seg of segments) {
  const t = shellWords(seg);
  if (t[0] !== "git" || !g?.enabled) continue;
  let i = 1;
  let dir = cwd;
  while (i < t.length && t[i].startsWith("-")) {
    if (t[i] === "-C") dir = resolve(cwd, t[++i] || ".");
    else if (t[i] === "-c") {
      const kv = t[++i] || "";
      if (/^core\.hookspath=|^alias\./i.test(kv)) deny(`Git scope: 'git -c ${kv}' is not allowed. Agents can't bypass or redefine git hooks or aliases.`);
    }
    i++;
  }
  const sub = t[i];
  const args = t.slice(i + 1);
  if (!sub) continue;
  const ctx = gitContext(dir);

  if (t.includes("--no-verify") || (sub === "commit" && args.includes("-n"))) deny("Git scope: --no-verify is not allowed. Hooks are part of the harness.");
  if (HUMAN_ONLY.includes(sub)) deny(`Git scope: 'git ${sub}' can destroy work or history; it's human-only.`);
  if (sub === "config" && !args.some((a) => ["--get", "--get-all", "--list", "-l", "--get-regexp"].includes(a))) deny("Git scope: agents can't change git config. Ask the human.");
  if (sub === "remote" && args[0] && !["-v", "show", "get-url"].includes(args[0])) deny("Git scope: agents can't add, change or remove remotes. Ask the human.");
  if (sub === "push") {
    if (!g.allowPush) deny("Git scope: agents work and commit locally only. Pushing to the remote is the human's (policy.json → git.allowPush is false). Tell the human the branch is ready.");
    if (args.some((a) => a.startsWith("--force") || ["-f", "--mirror", "--all", "--delete", "-d", "--prune"].includes(a))) deny("Git scope: force, mirror, --all, delete and prune pushes are human-only.");
    const refspecs = args.filter((a) => !a.startsWith("-")).slice(1);
    if (!refspecs.length && (!ctx?.branch || isProtected(ctx.branch))) deny(`Git scope: '${ctx?.branch ?? "detached HEAD"}' can't be pushed by agents.`);
    const own = role.startsWith("card:") ? cardBranch(root, role.slice(5)) : null;
    for (const spec of refspecs.length ? refspecs : [ctx.branch]) {
      if (spec.startsWith("+")) deny(`Git scope: '${spec}' is a force push; human-only.`);
      if (spec.startsWith(":")) deny(`Git scope: '${spec}' deletes a remote branch; human-only.`);
      const dest = (spec.includes(":") ? spec.split(":")[1] : spec === "HEAD" ? ctx?.branch : spec)?.replace(/^refs\/heads\//, "");
      if (!dest || isProtected(dest)) deny(`Git scope: pushing to '${dest ?? spec}' isn't allowed.`);
      if (own && dest !== own) deny(`Git scope: card ${role.slice(5)} pushes only its own branch '${own}'.`);
    }
  }
  if (sub === "branch" && args.some((a) => ["-d", "-D", "--delete", "-m", "-M", "--move", "-f", "--force", "-c", "-C"].includes(a))) {
    if (args.filter((a) => !a.startsWith("-")).some(isProtected)) deny("Git scope: deleting, renaming or forcing a protected branch is human-only.");
  }
  if (sub === "worktree" && args[0] === "remove" && args.some((a) => a === "--force" || a === "-f")) deny("Git scope: 'git worktree remove --force' can lose uncommitted work; human-only.");
  const restoresFiles = (sub === "checkout" && args.includes("--")) || (sub === "stash" && ["pop", "apply"].includes(args[0]));
  // The knowledge repo's main is stable knowledge, not the project's main. Committing there only
  // records files the boundary rules already allowed (an upgrade, a recipe drafted in session), so
  // it's fine outside a card. What must stay script-only is bringing a card's knowledge into it:
  // merge, rebase, cherry-pick, reset and the like go through sync-knowledge / merge-knowledge.
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const kMain = ctx && ctx.branch === "main" && real(ctx.top) === real(join(root, ".workstation"));
  if (kMain && ["commit", "rm", "mv", "restore"].includes(sub) && !role.startsWith("card:")) continue;
  if (kMain && CHANGES_CHECKOUT.includes(sub)) deny(`Knowledge: 'git ${sub}' on the knowledge repo's main changes stable knowledge; a card's knowledge reaches it only through sync-knowledge.mjs (once its code ships) or merge-knowledge.mjs (the human). Plain commits there are fine outside a card.`);
  if (CHANGES_CHECKOUT.includes(sub) || restoresFiles) {
    const reason = checkGit(root, policy, ctx, role);
    if (reason) deny(`${reason} (via: git ${sub})`);
  }
}

// ---------- 3. GitHub CLI: read-only unless pushing is allowed ----------
const GH_READ = {
  pr: ["view", "list", "diff", "status", "checks"],
  issue: ["view", "list", "status"],
  repo: ["view", "list"],
  run: ["view", "list", "watch"],
  workflow: ["view", "list"],
  release: ["view", "list"],
  auth: ["status"],
  search: null,
  browse: null,
  status: null,
};
for (const seg of segments) {
  const t = shellWords(seg);
  if (t[0] !== "gh" || g?.allowPush) continue;
  const [, group, action] = t;
  if (group === "api") {
    const method = t.find((a, i) => t[i - 1] === "-X" || t[i - 1] === "--method")?.toUpperCase();
    const hasFields = t.some((a) => ["-f", "-F", "--field", "--raw-field", "--input"].includes(a));
    if ((method && method !== "GET") || (!method && hasFields)) deny("GitHub scope: agents read from GitHub but don't write to it. That's the human's (git.allowPush is false).");
    continue;
  }
  const allowed = GH_READ[group];
  if (allowed === null) continue;
  if (!allowed || !allowed.includes(action)) deny(`GitHub scope: 'gh ${group}${action ? " " + action : ""}' changes GitHub; agents only read. PRs, merges, comments and releases are the human's.`);
}

// ---------- 4. Shell writes ----------
const targets = shellRedirects(command).filter((t) => !t.startsWith("&")).map((t) => [t, false]); // [path, isDelete]
for (const seg of segments) {
  const t = shellWords(seg);
  if (!t.length) continue;
  const cmd = t[0].split("/").pop();
  const args = t.slice(1).filter((a) => !a.startsWith("-"));
  if (cmd === "tee" || cmd === "touch" || cmd === "truncate") args.forEach((a) => targets.push([a, false]));
  else if (cmd === "mv" && args.length >= 2) {
    args.slice(0, -1).forEach((a) => targets.push([a, true]));
    targets.push([args.at(-1), false]);
  } else if ((cmd === "cp" || cmd === "ln") && args.length >= 2) targets.push([args.at(-1), false]);
  else if (["rm", "rmdir", "unlink"].includes(cmd)) args.forEach((a) => targets.push([a, true]));
  else if (cmd === "sed" && t.some((a) => /^-i/.test(a) || a === "--in-place")) (t.includes("-e") ? args : args.slice(1)).forEach((a) => targets.push([a, false]));
}

for (const [raw, isDelete] of targets) {
  if (raw.includes("$") || raw.startsWith("/dev/")) continue;
  const abs = isAbsolute(raw) ? raw : resolve(cwd, raw);
  const { reason, outside, t } = judgeWrite(root, abs, () => isDelete || existsSync(abs));
  if (outside && !gitContext(abs)) continue; // scratch space outside any repository (e.g. /tmp)
  if (t && RECIPE_REL.test(t.rel) && t.zone === "data") deny(`Recipes are changed with the Edit/Write tools (so status rules apply) or the recipe scripts, not the shell. (via shell: ${raw})`);
  if (reason) deny(`${reason} (via shell: ${raw})`);
}
process.exit(0);
