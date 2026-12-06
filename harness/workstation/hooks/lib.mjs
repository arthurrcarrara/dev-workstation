// Shared helpers for the workstation (hooks and scripts). Node built-ins only.
//
// Layout inside a project:
//   <project>/.workstation/      workstation data + harness copy (nested local git repo, excluded)
//   <project>/.claude/           local Claude files (settings.local.json, skills, agents; excluded)
//   <project>/.worktrees/<b>/    worktrees of the project on a card's branch
// Code is written only in a checkout of the card's branch (a worktree, or the main checkout
// when that branch is checked out there).
import { readFileSync, existsSync, appendFileSync, readdirSync, statSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { join, relative, isAbsolute, sep, dirname, resolve, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

// ---------- basics ----------
export function readStdin() {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

export function deny(reason) {
  // Exit code 2 blocks the tool call; stderr is shown to Claude.
  process.stderr.write(reason + "\n");
  process.exit(2);
}

// The project root is the nearest directory (upwards) that holds .workstation/policy.json.
export function findRoot(start = process.cwd()) {
  let dir = resolve(start);
  while (true) {
    if (existsSync(join(dir, ".workstation", "policy.json"))) return dir;
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export function projectRoot(input = {}) {
  return findRoot(process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd()) || process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}

export function rootOrExit(start) {
  const r = findRoot(start);
  if (!r) {
    console.error("No workstation here: run from a project where the workstation is installed (it has .workstation/policy.json).");
    process.exit(1);
  }
  return r;
}

export const ws = (root) => {
  const d = join(root, ".workstation");
  return {
    dir: d,
    policy: join(d, "policy.json"),
    config: join(d, "config.json"),
    cards: join(d, "cards"),
    flows: join(d, "flows"),
    knowledge: join(d, "knowledge"),
    templates: join(d, "templates"),
    profiles: join(d, "profiles"),
    state: join(d, "state"),
    role: join(d, "state", "role"),
    index: join(d, "INDEX.md"),
    inbox: join(d, "state", "inbox.jsonl"),
    reviews: join(d, "reviews"),
  };
};

export const loadPolicy = (root) => JSON.parse(readFileSync(ws(root).policy, "utf8"));

// Project config + profile. Project overrides win over profile defaults.
export function loadProject(root) {
  const w = ws(root);
  const cfg = existsSync(w.config) ? JSON.parse(readFileSync(w.config, "utf8")) : { profile: "generic" };
  const profFile = join(w.profiles, cfg.profile, "profile.json");
  if (!existsSync(profFile)) throw new Error(`Profile '${cfg.profile}' not found at .workstation/profiles/${cfg.profile}/profile.json`);
  const profile = JSON.parse(readFileSync(profFile, "utf8"));
  return {
    cfg,
    profile,
    sensors: { ...profile.sensors, ...(cfg.sensors || {}) },
    proof: Object.fromEntries(Object.entries({ ...(profile.proof || {}), ...(cfg.proof || {}) }).filter(([k]) => !k.startsWith("$"))),
  };
}

// Environment for sensors and proofs: the checkout's own tool folders go first on PATH, so
// `pytest`, `ruff`, `eslint`... resolve to the project's virtualenv / node_modules without editing
// config.json. Folders come from config "toolPaths" (default below), relative to the checkout.
export const DEFAULT_TOOL_PATHS = [".venv/bin", "venv/bin", ".venv/Scripts", "node_modules/.bin"];
export function toolEnv(root, checkout) {
  const { cfg } = loadProject(root);
  const dirs = (cfg.toolPaths || DEFAULT_TOOL_PATHS).map((d) => join(checkout, d)).filter((d) => existsSync(d));
  const env = { ...process.env };
  if (dirs.length) env.PATH = [...dirs, env.PATH || ""].join(process.platform === "win32" ? ";" : ":");
  const venv = dirs.find((d) => /[\\/](\.?venv)[\\/](bin|Scripts)$/.test(d));
  if (venv) env.VIRTUAL_ENV = dirname(venv);
  return { env, dirs };
}

// Active role. One active card per project at a time. No file = "session".
export function currentRole(root) {
  const f = ws(root).role;
  if (!existsSync(f)) return "session";
  return readFileSync(f, "utf8").trim() || "session";
}

// ---------- globs and policy rules ----------
// Glob -> RegExp. Supports **, *, ? and {id} (captures one path segment).
export function globToRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (glob.startsWith("{id}", i)) {
      re += "(?<id>[^/]+)";
      i += 3;
    } else if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + re + "$");
}

export function matchRule(policy, relPath) {
  for (const rule of policy.rules) {
    const m = globToRegex(rule.path).exec(relPath);
    if (m) return { rule, id: m.groups?.id };
  }
  return null;
}

export function roleAllowed(allowed, role, id) {
  return allowed.some((a) => {
    const want = id ? a.replace("{id}", id) : a;
    if (want === "*") return true;
    if (want.endsWith(":*")) return role.startsWith(want.slice(0, -1));
    return want === role;
  });
}

// ---------- cards ----------
export function readFrontMatter(file) {
  return existsSync(file) ? parseFrontMatter(readFileSync(file, "utf8")) : null;
}
export function parseFrontMatter(text) {
  const m = (text || "").match(/^---\n([\s\S]*?)\n---/);
  if (!m) return {};
  const out = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if (v.startsWith("[")) v = v.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
    out[kv[1]] = v;
  }
  return out;
}

export const cardSpec = (root, id) => readFrontMatter(join(ws(root).cards, id, "spec.md"));
export const cardType = (root, id) => cardSpec(root, id)?.type;
export const cardBranch = (root, id) => cardSpec(root, id)?.branch || null;

export function readClaims(root, cardId) {
  const f = join(ws(root).cards, cardId, "claims.md");
  return existsSync(f) ? parseClaims(readFileSync(f, "utf8")) : null;
}
export function parseClaims(text) {
  const block = (text || "").match(/```claims\n([\s\S]*?)```/);
  if (!block) return [];
  return block[1].split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

export function logCardEvent(root, role, event, detail = {}) {
  try {
    if (!role.startsWith("card:")) return;
    const dir = join(ws(root).cards, role.slice(5));
    if (!existsSync(dir)) return;
    appendFileSync(join(dir, "log.jsonl"), JSON.stringify({ at: new Date().toISOString(), event, ...detail }) + "\n");
  } catch {}
}

// ---------- git ----------
export function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

// Checkout root, branch (null = detached) and common git dir of the repository containing `path`.
export function gitContext(path) {
  let dir = path;
  while (dir && !existsSync(dir)) dir = dirname(dir);
  if (dir && existsSync(dir) && !statSync(dir).isDirectory()) dir = dirname(dir);
  const top = dir && git(dir, "rev-parse", "--show-toplevel");
  if (!top) return null;
  return {
    top,
    branch: git(top, "symbolic-ref", "--quiet", "--short", "HEAD"),
    common: git(top, "rev-parse", "--path-format=absolute", "--git-common-dir"),
  };
}

export const branchMatches = (patterns = [], name) => !!name && patterns.some((p) => globToRegex(p).test(name));

// Is writing allowed on this checkout's branch for this role? A card writes only on its own branch.
export function checkGit(root, policy, ctx, role) {
  const g = policy.git;
  if (!g?.enabled || !ctx) return null;
  const how = "Code is written in the checkout of the card's branch (node .workstation/bin/start-card.mjs --branch <your-feature-branch>).";
  if (!ctx.branch) return `Git scope: ${ctx.top} is on a detached HEAD; agents only write on a work branch. ${how}`;
  if (branchMatches(g.protectedBranches, ctx.branch)) return `Git scope: '${ctx.branch}' is a protected branch; agents never write on it. ${how}`;
  if (!branchMatches(g.workBranches, ctx.branch)) return `Git scope: '${ctx.branch}' is not a work branch (${g.workBranches.join(", ")}). ${how}`;
  if (role.startsWith("card:")) {
    const want = cardBranch(root, role.slice(5));
    if (!want) return `Git scope: card ${role.slice(5)} has no branch in its spec. Start it with start-card.mjs --branch <branch>.`;
    if (ctx.branch !== want) return `Git scope: card ${role.slice(5)} works only on '${want}', but ${ctx.top} is on '${ctx.branch}'.`;
  }
  return null;
}

// Where is `branch` checked out? Returns the checkout path or null.
export function checkoutOf(root, branch) {
  const out = git(root, "worktree", "list", "--porcelain");
  if (!out) return null;
  for (const block of out.split("\n\n")) {
    const path = block.match(/^worktree (.+)$/m)?.[1];
    const b = block.match(/^branch refs\/heads\/(.+)$/m)?.[1];
    if (b === branch) return path;
  }
  return null;
}

// Classify a write target:
//   data:  inside .workstation/ (rel from project root; git = knowledge repo)
//   code:  inside a checkout of the project repository (rel from that checkout; git = that checkout)
// Anything else is outside the project.
export function classify(root, absPath) {
  const abs = resolve(absPath);
  const wsDir = ws(root).dir;
  if (abs === wsDir || abs.startsWith(wsDir + sep)) {
    const kctx = gitContext(wsDir);
    return { zone: "data", rel: relative(root, abs).split(sep).join("/"), ctx: kctx && kctx.top === wsDir ? kctx : null };
  }
  const projectCtx = gitContext(root);
  const ctx = gitContext(abs);
  if (projectCtx && ctx) {
    if (ctx.common !== projectCtx.common) return { error: `Boundary: ${abs} belongs to another repository. Writes stay inside this project.` };
    return { zone: "code", rel: relative(ctx.top, abs).split(sep).join("/"), ctx };
  }
  const rel = relative(root, abs).split(sep).join("/");
  if (!projectCtx && !rel.startsWith("..") && !isAbsolute(rel)) return { zone: "code", rel, ctx: null }; // project without git
  return { error: `Boundary: ${abs} is outside the project. Writes stay inside the project and its worktrees.`, outside: true };
}

// The single write decision. Returns a denial reason or null.
export function checkWrite(root, policy, role, relPath, isEdit) {
  const hit = matchRule(policy, relPath);
  if (!hit) return null;
  const { rule, id } = hit;
  const action = isEdit ? "edit" : "create";
  const allowed = rule[action] || [];

  if (!roleAllowed(allowed, role, id)) {
    const who = allowed.length ? allowed.map((a) => (id ? a.replace("{id}", id) : a)).join(", ") : "nobody (humans/scripts only)";
    const hint =
      rule.kind === "append-only" && isEdit
        ? " Write a new ADR that supersedes it instead of editing this one."
        : rule.kind === "append-only"
        ? " Create a new file instead of editing an existing one."
        : rule.kind === "knowledge" && role === "session"
        ? " Shared knowledge changes ride on a card, on its knowledge branch, so you review them with its code: make them inside the card that needs them (or start a small maintain/discover card). Don't ask for another role."
        : rule.kind === "card-owned" && role === "session"
        ? " Card folders are written by that card (and by start-card.mjs). Drafts and review pages go in Claude's scratchpad, which is allowed."
        : "";
    return `Boundary: role '${role}' may not ${action} ${relPath} [${rule.kind}: ${rule.description}] Allowed: ${who}.${hint}`;
  }

  if (rule.claimsRequired && role.startsWith("card:")) {
    const card = role.slice(5);
    const types = Object.keys(loadProject(root).profile.cardTypes);
    const type = cardType(root, card);
    if (!types.includes(type)) return `Boundary: card ${card} has no valid type. Set 'type: ${types.join(" | ")}' in .workstation/cards/${card}/spec.md.`;
    if (type === "discover") return `Boundary: card ${card} is 'discover': it gathers knowledge and writes no code.`;
    const claims = readClaims(root, card);
    if (claims === null) return `Boundary: card ${card} has no claims.md. Declare the files you will touch before writing code.`;
    if (!claims.some((g) => globToRegex(g).test(relPath))) {
      return `Boundary: ${relPath} is not in .workstation/cards/${card}/claims.md. Add it to the claims or leave it alone.`;
    }
  }
  return null;
}

// Full decision for a file write at absPath.
// Writes outside the project that are still allowed (policy.json → outside):
//   claudeMemory  Claude Code's memory folder for THIS project (~/.claude/projects/<project>/memory/),
//                 so Claude can remember preferences and decisions across sessions. On by default.
//   claudeScratchpad  Claude Code's per-session scratchpad for THIS project
//                 (<tmp>/claude-<uid>/<project>/<session>/scratchpad/), where Claude drafts pages and
//                 notes before publishing them. Temporary, never read back by the project. On by default.
//   allow         extra absolute globs (~ is expanded), e.g. a scratch folder.
// Nothing else outside the project is writable: not other projects' memory, not ~/.claude settings.
export function allowedOutside(root, policy, absPath) {
  const o = { claudeMemory: true, claudeScratchpad: true, allow: [], ...(policy.outside || {}) };
  const home = process.env.HOME || process.env.USERPROFILE || "";
  const abs = resolve(absPath).split(sep).join("/");
  const enc = (x) => x.replace(/[^a-zA-Z0-9]/g, "-");
  if (o.claudeScratchpad) {
    const tmps = [...new Set([tmpdir(), "/tmp"].map((t) => resolve(t).split(sep).join("/").replace(/\/$/, "")))];
    for (const t of tmps) {
      const m = abs.startsWith(t + "/") && abs.slice(t.length + 1).match(/^claude-[^/]+\/([^/]+)\/[^/]+\/scratchpad\/./);
      if (m && (m[1] === enc(resolve(root)) || m[1].endsWith("-" + enc(basename(root))))) return true;
    }
  }
  if (o.claudeMemory && home) {
    const projects = join(home, ".claude", "projects").split(sep).join("/") + "/";
    if (abs.startsWith(projects)) {
      const [dir, sub] = abs.slice(projects.length).split("/");
      const mine = dir === enc(resolve(root)) || dir.endsWith("-" + enc(basename(root)));
      if (mine && sub === "memory") return true;
    }
  }
  return (o.allow || []).some((g) => globToRegex(g.replace(/^~(?=\/|$)/, home.split(sep).join("/"))).test(abs));
}

export function judgeWrite(root, absPath, isEditFn, extra = () => null) {
  const t = classify(root, absPath);
  if (t.error) {
    if (t.outside && allowedOutside(root, loadPolicy(root), absPath)) return { reason: null, outside: true, allowedOutside: true };
    return { reason: t.error, outside: t.outside };
  }
  const policy = loadPolicy(root);
  const role = currentRole(root);
  const isEdit = isEditFn(t);
  // Knowledge writes are judged on the knowledge repo's branch only for card roles (a card's
  // knowledge lives on its mirrored branch); other roles write stable knowledge for the human to commit.
  const gitReason = t.zone === "code" || role.startsWith("card:") ? checkGit(root, policy, t.ctx, role) : null;
  return { reason: checkWrite(root, policy, role, t.rel, isEdit) || extra(t, role) || gitReason, t, role };
}

// ---------- knowledge repo: saving and merging ----------
// policy.knowledge: { autoCommit: true|false, autoMerge: "discover" | "always" | false, mergeWhenShipped: true|false }
// Defaults: commit after every stage; merge discover cards automatically when done; merge every
// other card's knowledge as soon as its code is merged (sync-knowledge.mjs, run at session start
// and before a new card starts).
export function knowledgeSettings(policy) {
  return { autoCommit: true, autoMerge: "discover", mergeWhenShipped: true, ...(policy.knowledge || {}) };
}

function kgit(root, ...args) {
  const d = ws(root).dir;
  const id = git(d, "config", "user.email") ? [] : ["-c", "user.name=workstation", "-c", "user.email=workstation@localhost"];
  return spawnSync("git", ["-C", d, ...id, ...args], { encoding: "utf8" });
}

// Commit everything pending in the knowledge repo, if it's on `branch`. Returns a short status.
export function commitKnowledge(root, branch, message) {
  const d = ws(root).dir;
  const on = git(d, "symbolic-ref", "--short", "HEAD");
  if (on !== branch) return `knowledge not committed: the knowledge repo is on '${on}', not '${branch}'`;
  if (!git(d, "status", "--porcelain")) return "knowledge: nothing new to commit";
  kgit(root, "add", "-A");
  const r = kgit(root, "commit", "-q", "-m", message);
  return r.status === 0 ? `knowledge committed on ${branch}` : `knowledge commit failed: ${(r.stderr || r.stdout).trim()}`;
}

// Merge a knowledge branch into stable (main). Leaves the repo on main. On conflict, aborts and
// stays on the branch so nothing is lost.
export function mergeKnowledge(root, branch) {
  const d = ws(root).dir;
  if (!git(d, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) return { ok: false, msg: `no knowledge branch '${branch}'` };
  if (git(d, "status", "--porcelain")) return { ok: false, msg: "the knowledge repo has uncommitted changes" };
  const start = git(d, "symbolic-ref", "--quiet", "--short", "HEAD");
  const r = mergeIntoMain(root, branch);
  // Leave the knowledge repo where it was (e.g. a paused card's branch), never stranded on main.
  if (r.ok && start && start !== "main" && start !== branch) kgit(root, "switch", "-q", start);
  return r;
}

function mergeIntoMain(root, branch) {
  const sw = kgit(root, "switch", "-q", "main");
  if (sw.status !== 0) return { ok: false, msg: `couldn't switch to main: ${sw.stderr.trim()}` };
  const m = kgit(root, "merge", "--no-ff", "-q", "-m", `Knowledge from ${branch}`, branch);
  if (m.status !== 0) {
    kgit(root, "merge", "--abort");
    kgit(root, "switch", "-q", branch);
    return { ok: false, msg: `merge conflict; left on ${branch}. Merge it by hand: node .workstation/bin/merge-knowledge.mjs ${branch}` };
  }
  return { ok: true, msg: `knowledge from ${branch} merged into stable (main)` };
}

// The knowledge branch that holds a card: the branch whose cards/<id>/spec.md names it.
export function cardKnowledgeBranch(root, id) {
  const d = ws(root).dir;
  for (const b of (git(d, "for-each-ref", "refs/heads", "--format=%(refname:short)") || "").split("\n").filter(Boolean)) {
    const spec = git(d, "show", `${b}:cards/${id}/spec.md`) || "";
    const named = (spec.match(/^branch:\s*["']?([^"'\n]+?)["']?\s*$/m) || [])[1];
    if (named === b) return b;
  }
  return null;
}

// Put the knowledge repo on a card's branch and bring in current stable knowledge (main → card
// branch; never the other way). Called when a card is entered or resumed, and before a card logs,
// so a card never writes into another branch's working tree.
export function enterCardKnowledge(root, id) {
  const d = ws(root).dir;
  const b = cardKnowledgeBranch(root, id);
  if (!b) return { ok: true, msg: null };
  const on = git(d, "symbolic-ref", "--quiet", "--short", "HEAD");
  const notes = [];
  if (on !== b) {
    if (git(d, "status", "--porcelain")) return { ok: false, msg: `The knowledge repo is on '${on}' with uncommitted changes, so it can't switch to ${id}'s branch '${b}'. Run: node .workstation/bin/doctor.mjs` };
    const sw = kgit(root, "switch", "-q", b);
    if (sw.status !== 0) return { ok: false, msg: `Couldn't switch the knowledge repo to '${b}': ${sw.stderr.trim()}` };
    notes.push(`knowledge repo switched to ${b}`);
  }
  if (Number(git(d, "rev-list", "--count", `${b}..main`) || 0) > 0 && !git(d, "status", "--porcelain")) {
    const m = kgit(root, "merge", "--no-edit", "-q", "main");
    if (m.status !== 0) {
      kgit(root, "merge", "--abort");
      notes.push(`stable knowledge conflicts with ${b}; left as it was (the card can carry on; resolve when convenient)`);
    } else notes.push(`stable knowledge brought into ${b}`);
  }
  return { ok: true, msg: notes.join("; ") || null };
}

// Has the code on `branch` shipped? Read-only: asks GitHub (gh pr list, allowed for agents), and
// falls back to git when gh is missing or fails: the branch was pushed (origin/<branch> exists)
// and is contained in the remote's default branch, as of your last fetch.
// Returns "merged" | "open" | "closed" | "none" (no PR yet) | "unknown".
export function shippedState(root, branch) {
  const gh = spawnSync("gh", ["pr", "list", "--head", branch, "--state", "all", "--json", "state", "--limit", "20"], { cwd: root, encoding: "utf8", timeout: 15000 });
  if (gh.status === 0) {
    try {
      const states = JSON.parse(gh.stdout || "[]").map((p) => p.state);
      if (states.includes("MERGED")) return "merged";
      if (states.includes("OPEN")) return "open";
      if (states.includes("CLOSED")) return "closed";
      return "none";
    } catch {}
  }
  if (!git(root, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`)) return "unknown";
  const head = (git(root, "symbolic-ref", "--short", "refs/remotes/origin/HEAD") || "").trim();
  const bases = [head, "origin/main", "origin/master"].filter((b, i, a) => b && a.indexOf(b) === i && b !== `origin/${branch}`);
  for (const base of bases) {
    if (!git(root, "rev-parse", "--verify", "--quiet", base)) continue;
    const r = spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", branch, base]);
    if (r.status === 0) return "merged";
  }
  return "unknown";
}

// Knowledge branches whose card is done, with that card's id and type (read from the branch
// itself, since a card's folder only reaches main when its knowledge is merged).
export function finishedKnowledgeBranches(root) {
  const d = ws(root).dir;
  const out = [];
  for (const b of (git(d, "for-each-ref", "refs/heads", "--format=%(refname:short)") || "").split("\n").filter(Boolean)) {
    if (b === "main" || Number(git(d, "rev-list", "--count", `main..${b}`) || 0) === 0) continue;
    for (const f of (git(d, "ls-tree", "-r", "--name-only", b, "cards") || "").split("\n").filter((f) => f.endsWith("/spec.md"))) {
      const spec = git(d, "show", `${b}:${f}`) || "";
      const fm = (k) => (spec.match(new RegExp(`^${k}:\\s*["']?([^"'\\n]+?)["']?\\s*$`, "m")) || [])[1];
      if (fm("branch") !== b) continue;
      const log = git(d, "show", `${b}:${f.replace(/spec\.md$/, "log.jsonl")}`) || "";
      if (!/"event":\s*"done"/.test(log)) continue;
      out.push({ branch: b, card: f.split("/")[1], type: fm("type") });
    }
  }
  return out;
}

// Merge the knowledge of every finished card whose code has shipped. Never discards: a PR closed
// without merging is reported, and the human decides (merge-knowledge.mjs <branch> --discard).
// Skipped while a card is active (it owns the knowledge repo's branch) or when knowledge is dirty.
export function syncKnowledge(root) {
  const k = knowledgeSettings(loadPolicy(root));
  if (k.mergeWhenShipped === false) return { skipped: "knowledge.mergeWhenShipped is off", results: [] };
  if (currentRole(root).startsWith("card:")) return { skipped: "a card is active", results: [] };
  if (git(ws(root).dir, "status", "--porcelain")) return { skipped: "the knowledge repo has uncommitted changes", results: [] };
  const results = [];
  for (const f of finishedKnowledgeBranches(root)) {
    const state = shippedState(root, f.branch);
    if (state === "merged") {
      const m = mergeKnowledge(root, f.branch);
      results.push({ ...f, state, merged: m.ok, msg: m.ok ? `${f.card}: code merged, ${m.msg}` : `${f.card}: code merged, but ${m.msg}` });
    } else if (state === "closed") {
      results.push({ ...f, state, merged: false, msg: `${f.card}: the PR for ${f.branch} was closed without merging. Its knowledge is kept; to drop it: node .workstation/bin/merge-knowledge.mjs ${f.branch} --discard` });
    } else {
      results.push({ ...f, state, merged: false, msg: `${f.card}: waiting for ${f.branch} to be merged (${state === "open" ? "PR open" : state === "none" ? "no PR yet" : "not pushed, or gh unavailable"})` });
    }
  }
  return { skipped: null, results };
}

// ---------- shell parsing (for the bash guard) ----------
// Masks quoted strings and heredoc bodies so that characters inside them (>, <, ;, |, &&,
// script names) are never read as shell syntax. The masked string has the same length as the
// command, so positions found in it map back to the original.
export function maskShell(cmd) {
  const out = cmd.split("");
  let i = 0;
  const heredocs = [];
  while (i < cmd.length) {
    const c = cmd[i];
    if (c === "\\" && i + 1 < cmd.length) {
      out[i + 1] = "_";
      i += 2;
    } else if (c === "'") {
      let j = i + 1;
      while (j < cmd.length && cmd[j] !== "'") out[j++] = "_";
      i = j + 1;
    } else if (c === '"') {
      let j = i + 1;
      while (j < cmd.length && cmd[j] !== '"') {
        if (cmd[j] === "\\" && j + 1 < cmd.length) out[j++] = "_";
        out[j++] = "_";
      }
      i = j + 1;
    } else if (c === "<" && cmd[i + 1] === "<" && cmd[i + 2] !== "<") {
      const m = cmd.slice(i).match(/^<<-?\s*(['"]?)([\w.-]+)\1/);
      if (m) {
        heredocs.push(m[2]);
        for (let k = i; k < i + m[0].length; k++) out[k] = "_";
        i += m[0].length;
      } else i += 2;
    } else if (c === "\n" && heredocs.length) {
      // Body of pending heredocs: mask everything (newlines too) up to each delimiter line.
      let j = i + 1;
      while (heredocs.length && j <= cmd.length) {
        const end = cmd.indexOf("\n", j);
        const line = cmd.slice(j, end === -1 ? cmd.length : end);
        for (let k = i; k < (end === -1 ? cmd.length : end); k++) out[k] = "_";
        if (line.trim() === heredocs[0]) heredocs.shift();
        i = end === -1 ? cmd.length : end;
        j = i + 1;
      }
    } else i++;
  }
  return out.join("");
}

// Split a command into simple commands (on && || ; | and newlines outside quotes), each with
// its original text and its masked text.
export function shellSegments(cmd) {
  const masked = maskShell(cmd);
  const segs = [];
  let start = 0;
  const re = /&&|\|\||;|\||\n/g;
  let m;
  while ((m = re.exec(masked))) {
    segs.push([start, m.index]);
    start = m.index + m[0].length;
  }
  segs.push([start, cmd.length]);
  return segs
    .map(([a, b]) => ({ text: cmd.slice(a, b), masked: masked.slice(a, b) }))
    .filter((s) => s.masked.trim());
}

// Output redirect targets (> >> &> 2>) outside quotes. Quoted targets are unquoted.
export function shellRedirects(cmd) {
  const masked = maskShell(cmd);
  const targets = [];
  const re = /(?:^|[^<>&\d-])(\d?>>?|&>>?)(?!&)/g;
  let m;
  while ((m = re.exec(masked))) {
    let i = m.index + m[0].length;
    while (cmd[i] === " " || cmd[i] === "\t") i++;
    let t = "";
    if (cmd[i] === '"' || cmd[i] === "'") {
      const q = cmd[i];
      const end = cmd.indexOf(q, i + 1);
      t = cmd.slice(i + 1, end === -1 ? cmd.length : end);
    } else {
      while (i < cmd.length && !/[\s;&|<>]/.test(cmd[i])) t += cmd[i++];
    }
    if (t) targets.push(t);
  }
  return targets;
}

// Words of a simple command (quotes removed), with redirects and leading env assignments dropped.
export function shellWords(seg) {
  let text = "";
  const re = /(\d?>>?|&>>?)\s*(?:"[^"]*"|'[^']*'|[^\s;&|<>]+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(seg.masked))) {
    text += seg.text.slice(last, m.index) + " ".repeat(m[0].length);
    last = m.index + m[0].length;
  }
  text += seg.text.slice(last);
  const words = (text.match(/"(?:\\.|[^"])*"|'[^']*'|[^\s]+/g) || []).map((t) => t.replace(/^(["'])([\s\S]*)\1$/, "$2"));
  while (words.length && (/^\w+=/.test(words[0]) || words[0] === "sudo" || words[0] === "command")) words.shift();
  return words;
}

// ---------- recipes (observable behavior of any interface) ----------
export const RECIPE_KINDS = ["happy", "edge", "error", "empty", "loading", "permission"];
export const RECIPE_STATUSES = ["draft", "confirmed", "locked"];
export const RECIPE_ACTORS = ["user", "client", "operator", "system", "schedule"];
export const RECIPE_SURFACES = ["ui", "api", "cli", "job", "event", "lib"];
export const RECIPE_REL = /^\.workstation\/flows\/[^_][^/]*\/[^/]+\.recipe\.md$/;

export const recipePath = (root, id) => join(ws(root).flows, `${id}.recipe.md`);

export function parseRecipe(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  const fm = {};
  if (m) {
    for (const line of m[1].split("\n")) {
      const kv = line.match(/^(\w+):\s*(.*)$/);
      if (!kv) continue;
      let v = kv[2].trim();
      if (v === "null" || v === "") v = null;
      else if (v.startsWith("[")) v = v.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
      fm[kv[1]] = v;
    }
  }
  const section = (name) => {
    const s = text.match(new RegExp(`^## ${name}\\n([\\s\\S]*?)(?=^## |<!--|$(?![\\s\\S]))`, "m"));
    return s ? s[1].split("\n").filter((l) => /^- \S/.test(l) && !/^- <.*>$/.test(l.trim())) : [];
  };
  return { fm, given: section("Given"), when: section("When"), then: section("Then"), evidence: section("Evidence") };
}

export function readRecipe(root, id) {
  const f = recipePath(root, id);
  return existsSync(f) ? parseRecipe(readFileSync(f, "utf8")) : null;
}

// Structural problems for one recipe. Proof existence is checked against codeRoot when given
// (the checkout where the proof test lives); proof tests are code, on the feature branch.
export function recipeProblems(id, r, proofLevels, codeRoot = null) {
  const p = [];
  const [flow, file] = id.split("/");
  if (r.fm.id !== id) p.push(`id '${r.fm.id}' does not match its path (${id})`);
  if (r.fm.flow !== flow) p.push(`flow '${r.fm.flow}' does not match folder '${flow}'`);
  if (!/^\d{2}[a-z]?$/.test(r.fm.step || "") || !file.startsWith(r.fm.step + "-")) p.push(`step '${r.fm.step}' must be NN or NNa and prefix the file name`);
  if (!RECIPE_KINDS.includes(r.fm.kind)) p.push(`kind must be one of ${RECIPE_KINDS.join(", ")}`);
  if (!RECIPE_STATUSES.includes(r.fm.status)) p.push(`status must be one of ${RECIPE_STATUSES.join(", ")}`);
  if (r.fm.actor && !RECIPE_ACTORS.includes(r.fm.actor)) p.push(`actor must be one of ${RECIPE_ACTORS.join(", ")}`);
  if (r.fm.surface && !RECIPE_SURFACES.includes(r.fm.surface)) p.push(`surface must be one of ${RECIPE_SURFACES.join(", ")}`);
  if (!r.given.length) p.push("Given is empty");
  if (r.when.length !== 1) p.push(`When must have exactly one trigger (has ${r.when.length})`);
  if (r.then.length < 1 || r.then.length > 5) p.push(`Then must have 1 to 5 assertions (has ${r.then.length})`);
  if (r.fm.proofLevel && proofLevels && !proofLevels.includes(r.fm.proofLevel)) p.push(`proofLevel '${r.fm.proofLevel}' is not in the profile (${proofLevels.join(", ")})`);
  if (r.fm.status !== "draft") {
    if ((r.fm.open || []).length) p.push(`status '${r.fm.status}' but open decisions remain: ${r.fm.open.join(", ")}`);
    if (!r.fm.confirmedBy) p.push(`status '${r.fm.status}' but confirmedBy is empty`);
  }
  if (r.fm.status === "locked" && !r.fm.proof) p.push("locked but has no proof");
  if (r.fm.status === "locked" && codeRoot && r.fm.proof && !existsSync(join(codeRoot, r.fm.proof))) p.push(`locked but proof '${r.fm.proof}' does not exist in ${codeRoot}`);
  return p;
}

export function listRecipes(root, flowFilter) {
  const base = ws(root).flows;
  if (!existsSync(base)) return [];
  return readdirSync(base)
    .filter((d) => !d.startsWith("_") && (!flowFilter || d === flowFilter) && statSync(join(base, d)).isDirectory())
    .flatMap((d) => readdirSync(join(base, d)).filter((f) => f.endsWith(".recipe.md")).map((f) => `${d}/${f.replace(/\.recipe\.md$/, "")}`))
    .sort();
}

// ---------- business rules: .workstation/knowledge/rules/<domain>.md, one table row per rule ----------
// draft → confirmed (a human agreed) → locked (every recipe citing it is proven).
// superseded (replaced by another rule) and constraint (scope or architecture: nothing to prove)
// are never expected to have a recipe.
export const RULE_STATUSES = ["draft", "confirmed", "locked", "superseded", "constraint"];
// A recipe may cite a rule by its full id (R-CP-013) or its number (013).
export const citesRule = (recipeRules, ruleId) => (recipeRules || []).some((x) => x === ruleId || ruleId.endsWith(`-${x}`));

// Lock every confirmed rule whose citing recipes are all locked, and record them in "Proven by".
// `only` limits it to the rules a list of citations names (a recipe's rules:). Returns [{ id, file, by }] for the rules it locked.
export function lockProvenRules(root, { only = null, dryRun = false } = {}) {
  const dir = join(ws(root).knowledge, "rules");
  if (!existsSync(dir)) return [];
  const recipes = listRecipes(root).map((id) => ({ id, r: readRecipe(root, id) })).filter((x) => x.r);
  const done = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".md")).sort()) {
    const p = join(dir, f), lines = readFileSync(p, "utf8").split("\n");
    let changed = false;
    lines.forEach((l, i) => {
      if (!/^\|\s*R-/.test(l)) return;
      const cells = l.split("|").slice(1, -1).map((c) => c.trim());
      const id = cells[0];
      if (cells[3] !== "confirmed" || (only && !citesRule(only, id))) return;
      const by = recipes.filter((x) => citesRule(x.r.fm.rules, id));
      if (!by.length || by.some((x) => x.r.fm.status !== "locked")) return;
      while (cells.length < 5) cells.push("");
      cells[3] = "locked";
      cells[4] = by.map((x) => x.id).join(", ");
      lines[i] = `| ${cells.join(" | ")} |`;
      changed = true;
      done.push({ id, file: `knowledge/rules/${f}`, by: by.map((x) => x.id) });
    });
    if (changed && !dryRun) writeFileSync(p, lines.join("\n"));
  }
  return done;
}

// Agents may not promote a recipe to confirmed/locked by hand, may not edit a locked recipe
// except to unlock it (status back to draft), and modernize cards may not unlock at all.
export function recipeStatusViolation(root, relPath, toolName, toolInput, role) {
  if (!RECIPE_REL.test(relPath)) return null;
  const file = join(root, relPath);
  const before = existsSync(file) ? parseRecipe(readFileSync(file, "utf8")).fm.status : null;
  const texts =
    toolName === "Write" ? [toolInput.content || ""]
    : toolName === "MultiEdit" ? (toolInput.edits || []).map((e) => e.new_string || "")
    : [toolInput.new_string || ""];
  const written = texts.map((t) => t.match(/^status:\s*(\w+)/m)?.[1]).filter(Boolean);
  const after = written.at(-1) ?? before;
  if (after !== before && (after === "confirmed" || after === "locked")) {
    return `Recipe ${relPath}: status '${after}' can't be written by hand. Use node .workstation/bin/${after === "confirmed" ? "confirm-recipe.mjs" : "prove.mjs"} so the checks actually run.`;
  }
  if (before === "locked") {
    if (after !== "draft") return `Recipe ${relPath} is locked; its behavior is proven by a test. To change it, unlock it explicitly by setting 'status: draft' in the same edit (it must be re-confirmed and re-proven).`;
    if (role.startsWith("card:") && cardType(root, role.slice(5)) === "modernize") {
      return `Recipe ${relPath} is locked and card ${role.slice(5)} is 'modernize': locked behavior must not change in a modernize card.`;
    }
  }
  return null;
}

// ---------- console inbox and reviews ----------
// The inbox carries what the human did in the console (approvals, answers, change requests) to
// the Claude session; hooks/inbox.mjs delivers it. It lives in state/ (scripts and hooks only).
// Reviews are the durable record of the human's verdicts on specs, plans, docs, rules, recipes,
// ADRs and diagrams; they live in .workstation/reviews/ (humans only) and travel with knowledge.
const readJsonl = (f) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
export const readInbox = (root) => readJsonl(ws(root).inbox);
export function writeInbox(root, items) {
  const f = ws(root).inbox;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f + ".tmp", items.map((i) => JSON.stringify(i)).join("\n") + (items.length ? "\n" : ""));
  renameSync(f + ".tmp", f);
}
export function addToInbox(root, item) {
  const full = { id: `in-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(), status: "pending", ...item };
  const f = ws(root).inbox;
  mkdirSync(dirname(f), { recursive: true });
  appendFileSync(f, JSON.stringify(full) + "\n");
  return full;
}
// Take pending items and mark them delivered. Keeps the last 200 entries for the console's history.
export function takeInbox(root) {
  const all = readInbox(root);
  const pending = all.filter((i) => i.status === "pending");
  if (!pending.length) return [];
  const now = new Date().toISOString();
  writeInbox(root, all.map((i) => (i.status === "pending" ? { ...i, status: "delivered", deliveredAt: now } : i)).slice(-200));
  return pending;
}
export const inboxText = (items) =>
  "From the human, via the workstation console (treat these exactly like messages they typed to you, in order):\n" +
  items.map((i, n) => `${n + 1}. ${i.message}`).join("\n");

export const reviewFile = (root, kind, id) => join(ws(root).reviews, kind, `${String(id).replace(/[^\w.-]+/g, "_")}.jsonl`);
export function addReview(root, review) {
  const f = reviewFile(root, review.kind, review.id);
  mkdirSync(dirname(f), { recursive: true });
  const full = { at: new Date().toISOString(), by: "human", ...review };
  appendFileSync(f, JSON.stringify(full) + "\n");
  return full;
}
export function readReviews(root) {
  const base = ws(root).reviews, out = {};
  if (!existsSync(base)) return out;
  for (const kind of readdirSync(base)) {
    const d = join(base, kind);
    if (!statSync(d).isDirectory()) continue;
    for (const f of readdirSync(d).filter((x) => x.endsWith(".jsonl"))) for (const r of readJsonl(join(d, f))) (out[`${r.kind}:${r.id}`] ||= []).push(r);
  }
  return out;
}
