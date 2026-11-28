#!/usr/bin/env node
// PreToolUse hook for Bash. Applies the write policy to shell commands, guards git, and
// guards the role and loop-guard controls.
//
// Shell writes (best effort): redirects (> >> &>), tee, mv, cp, ln, rm, rmdir, touch,
// truncate, unlink, sed -i. Writes made from inside programs (node -e, python, build tools)
// are not visible here.
//
// Git: agents change files and history only on work branches. Never on protected branches,
// never force, never skip hooks, never change git config or rewrite history.
import { existsSync } from "node:fs";
import { join, isAbsolute, resolve } from "node:path";
import {
  readStdin, projectDir, currentRole, loadPolicy, checkWrite, checkGit, resolveTarget,
  gitContext, branchMatches, deny,
} from "./lib.mjs";

const input = readStdin();
const command = input.tool_input?.command || "";
if (!command.trim()) process.exit(0);

const sessionRoot = projectDir(input);
const cwd = input.cwd && existsSync(input.cwd) ? input.cwd : sessionRoot;
const here = gitContext(cwd);
const hereRoot = here?.top || sessionRoot;
const role = currentRole(hereRoot);
const policy = existsSync(join(hereRoot, ".workstation", "policy.json")) ? loadPolicy(hereRoot) : loadPolicy(sessionRoot);

// ---------- 1. Role and guard controls ----------
// Agents may enter a card from 'session' and leave a card back to 'session'. Everything else
// (doc-sync, legacy-inspector, recipe-extractor, switching cards, resetting the loop guard) is human-only.
for (const m of command.matchAll(/set-role\.mjs\s+([\w:-]+)(?:\s+([\w-]+))?/g)) {
  const [, kind, id] = m;
  const entering = kind === "card" && role === "session";
  const leaving = kind === "session" && role.startsWith("card:");
  if (!entering && !leaving) {
    deny(`Role guard: an agent cannot switch from '${role}' to '${kind}${id ? " " + id : ""}'. Agents may only enter a card from 'session' or return to 'session'. Ask the human to run: node scripts/set-role.mjs ${kind}${id ? " " + id : ""}`);
  }
}
if (/reset-guard\.mjs/.test(command)) deny("Loop guard: only a human may reset the loop guard, after looking at why it tripped.");

const tokenize = (s) => (s.match(/"[^"]*"|'[^']*'|[^\s]+/g) || []).map((t) => t.replace(/^(["'])(.*)\1$/, "$2"));
const segments = command.split(/&&|\|\||;|\||\n/).map((s) => s.trim()).filter(Boolean);

// ---------- 2. Git ----------
const g = policy.git;
const isProtected = (b) => branchMatches(g?.protectedBranches, b);
const HUMAN_ONLY = ["clean", "filter-branch", "filter-repo", "update-ref", "replace", "reflog", "gc", "prune"];
const CHANGES_WORKTREE = ["commit", "merge", "rebase", "cherry-pick", "revert", "am", "pull", "reset", "apply", "restore", "rm", "mv"];

for (const seg of segments) {
  let t = tokenize(seg);
  while (t.length && (/^\w+=/.test(t[0]) || t[0] === "sudo" || t[0] === "command")) t.shift();
  if (t[0] !== "git" || !g?.enabled) continue;

  // global options before the subcommand
  let i = 1;
  let dir = cwd;
  while (i < t.length && t[i].startsWith("-")) {
    if (t[i] === "-C") dir = resolve(cwd, t[++i] || ".");
    else if (t[i] === "-c") {
      const kv = t[++i] || "";
      if (/^core\.hookspath=|^core\.hooksPath=|^alias\./i.test(kv)) deny(`Git scope: 'git -c ${kv}' is not allowed. Agents can't bypass or redefine git hooks or aliases.`);
    }
    i++;
  }
  const sub = t[i];
  const args = t.slice(i + 1);
  if (!sub) continue;
  const ctx = gitContext(dir);
  const subRole = currentRole(ctx?.top || hereRoot);

  if (t.includes("--no-verify") || (sub === "commit" && args.includes("-n"))) {
    deny("Git scope: --no-verify is not allowed. Hooks are part of the harness.");
  }
  if (HUMAN_ONLY.includes(sub)) deny(`Git scope: 'git ${sub}' can destroy work or history; it's human-only.`);
  if (sub === "config" && !args.some((a) => ["--get", "--get-all", "--list", "-l", "--get-regexp"].includes(a))) {
    deny("Git scope: agents can't change git config. Ask the human.");
  }
  if (sub === "push" && !g.allowPush) {
    deny("Git scope: agents work and commit locally only. Pushing to the remote is done by the human (policy.json → git.allowPush is false). Tell the human the branch is ready to push.");
  }
  if (sub === "remote" && args[0] && !["-v", "show", "get-url"].includes(args[0])) {
    deny("Git scope: agents can't add, change or remove remotes. Ask the human.");
  }
  if (sub === "push") {
    if (args.some((a) => ["-f", "--force", "--force-with-lease", "--force-if-includes", "--mirror", "--all", "--delete", "-d", "--prune"].includes(a) || a.startsWith("--force"))) {
      deny("Git scope: force, mirror, --all, delete and prune pushes are human-only.");
    }
    const positional = args.filter((a) => !a.startsWith("-"));
    const refspecs = positional.slice(1);
    if (refspecs.length === 0) {
      if (!ctx?.branch) deny("Git scope: pushing from a detached HEAD isn't allowed.");
      if (isProtected(ctx.branch)) deny(`Git scope: '${ctx.branch}' is protected; agents never push it. Push a work branch and open a PR.`);
    }
    for (const spec of refspecs) {
      if (spec.startsWith("+")) deny(`Git scope: '${spec}' is a force push; human-only.`);
      if (spec.startsWith(":")) deny(`Git scope: '${spec}' deletes a remote branch; human-only.`);
      const dest = (spec.includes(":") ? spec.split(":")[1] : spec === "HEAD" ? ctx?.branch : spec)?.replace(/^refs\/heads\//, "");
      if (!dest || isProtected(dest)) deny(`Git scope: pushing to '${dest ?? spec}' isn't allowed; protected branches change only through reviewed PRs.`);
      if (subRole.startsWith("card:") && dest !== g.cardBranch.replace("{id}", subRole.slice(5))) {
        deny(`Git scope: card ${subRole.slice(5)} pushes only its own branch '${g.cardBranch.replace("{id}", subRole.slice(5))}'.`);
      }
    }
    if (subRole.startsWith("card:") && refspecs.length === 0) {
      const reason = checkGit(policy, ctx, subRole);
      if (reason) deny(reason);
    }
  }
  if (sub === "branch" && args.some((a) => ["-d", "-D", "--delete", "-m", "-M", "--move", "-f", "--force", "-c", "-C"].includes(a))) {
    const named = args.filter((a) => !a.startsWith("-"));
    if (named.some(isProtected)) deny("Git scope: deleting, renaming or forcing a protected branch is human-only.");
  }
  if (sub === "worktree" && args[0] === "remove" && args.some((a) => a === "--force" || a === "-f")) {
    deny("Git scope: 'git worktree remove --force' can lose uncommitted work; human-only.");
  }
  const restoresFiles = (sub === "checkout" && args.includes("--")) || (sub === "stash" && ["pop", "apply"].includes(args[0]));
  if (CHANGES_WORKTREE.includes(sub) || restoresFiles) {
    const reason = checkGit(policy, ctx, subRole);
    if (reason) deny(`${reason} (via: git ${sub})`);
  }
}

// ---------- GitHub CLI: read-only for agents unless pushing is allowed ----------
const GH_READ = {
  pr: ["view", "list", "diff", "status", "checks"],
  issue: ["view", "list", "status"],
  repo: ["view", "list"],
  run: ["view", "list", "watch"],
  workflow: ["view", "list"],
  release: ["view", "list"],
  search: null, // any
  browse: null,
  status: null,
  auth: ["status"],
};
for (const seg of segments) {
  let t = tokenize(seg);
  while (t.length && (/^\w+=/.test(t[0]) || t[0] === "sudo" || t[0] === "command")) t.shift();
  if (t[0] !== "gh" || g?.allowPush) continue;
  const [, group, action] = t;
  if (group === "api") {
    const method = t.find((a, i) => t[i - 1] === "-X" || t[i - 1] === "--method")?.toUpperCase();
    const hasFields = t.some((a) => ["-f", "-F", "--field", "--raw-field", "--input"].includes(a));
    if ((method && method !== "GET") || (!method && hasFields)) {
      deny("GitHub scope: agents can read from GitHub but not write to it (gh api with a write method or fields). That's the human's (policy.json → git.allowPush is false).");
    }
    continue;
  }
  const allowed = GH_READ[group];
  if (allowed === null) continue;
  if (!allowed || !allowed.includes(action)) {
    deny(`GitHub scope: 'gh ${group}${action ? " " + action : ""}' writes to or changes GitHub; agents only read. Opening PRs, merging, commenting and releases are the human's (policy.json → git.allowPush is false).`);
  }
}

// ---------- 3. Shell writes ----------
const targets = []; // [path, isDelete]
for (const m of command.matchAll(/(?:^|[^<>&\d-])(?:\d?>>?|&>>?)\s*([^\s;&|<>]+)/g)) {
  if (!m[1].startsWith("&")) targets.push([m[1], false]);
}
for (const segment of segments) {
  let t = tokenize(segment.replace(/(?:\d?>>?|&>>?)\s*[^\s;&|<>]+/g, " ").trim());
  while (t.length && (/^\w+=/.test(t[0]) || t[0] === "sudo" || t[0] === "command")) t.shift();
  if (!t.length) continue;
  const cmd = t[0].split("/").pop();
  const args = t.slice(1).filter((a) => !a.startsWith("-"));
  switch (cmd) {
    case "tee":
      args.forEach((a) => targets.push([a, false]));
      break;
    case "mv":
      if (args.length >= 2) {
        args.slice(0, -1).forEach((a) => targets.push([a, true]));
        targets.push([args.at(-1), false]);
      }
      break;
    case "cp":
    case "ln":
      if (args.length >= 2) targets.push([args.at(-1), false]);
      break;
    case "rm":
    case "rmdir":
    case "unlink":
      args.forEach((a) => targets.push([a, true]));
      break;
    case "touch":
    case "truncate":
      args.forEach((a) => targets.push([a, false]));
      break;
    case "sed":
      if (t.some((a) => /^-i/.test(a) || a === "--in-place")) (t.includes("-e") ? args : args.slice(1)).forEach((a) => targets.push([a, false]));
      break;
  }
}

for (const [raw, isDelete] of targets) {
  if (raw.includes("$") || raw.startsWith("/dev/")) continue;
  const abs = isAbsolute(raw) ? raw : resolve(cwd, raw);
  const tr = resolveTarget(sessionRoot, abs);
  if (tr.error) {
    if (!gitContext(abs)) continue; // scratch space outside any repository (e.g. /tmp)
    deny(`${tr.error} (via shell: ${raw})`);
  }
  if (/^flows\/[^_][^/]*\/[^/]+\.recipe\.md$/.test(tr.rel)) {
    deny(`Recipes are changed with the Edit/Write tools (so status rules apply) or the recipe scripts, not the shell. (via shell: ${raw})`);
  }
  const isEdit = isDelete || existsSync(join(tr.root, tr.rel));
  const reason = checkWrite(tr.root, tr.policy, tr.role, tr.rel, isEdit) || checkGit(tr.policy, tr.ctx, tr.role);
  if (reason) deny(`${reason} (via shell: ${raw})`);
}
process.exit(0);
