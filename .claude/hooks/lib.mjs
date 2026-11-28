// Shared helpers for workstation hooks. Node built-ins only, no dependencies.
import { readFileSync, existsSync, appendFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, isAbsolute, sep, dirname } from "node:path";
import { spawnSync } from "node:child_process";

export function readStdin() {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

export function projectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
}

export function loadPolicy(root) {
  return JSON.parse(readFileSync(join(root, ".workstation", "policy.json"), "utf8"));
}

// Active role, set by `node scripts/set-role.mjs <role>`. No file = "session".
export function currentRole(root) {
  const f = join(root, ".workstation", "role");
  if (!existsSync(f)) return "session";
  return readFileSync(f, "utf8").trim() || "session";
}

export function toRelative(root, p) {
  const abs = isAbsolute(p) ? p : join(root, p);
  return relative(root, abs).split(sep).join("/");
}

// Glob -> RegExp. Supports **, *, ? and {id} (captures one path segment).
export function globToRegex(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (glob.startsWith("{id}", i)) {
      re += "(?<id>[^/]+)";
      i += 3;
    } else if (c === "*" && glob[i + 1] === "*") {
      // "**/" matches zero or more directories; trailing "**" matches anything.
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

// Does `role` satisfy any entry in `allowed`? Supports "*", "card:*", "card:{id}".
export function roleAllowed(allowed, role, id) {
  return allowed.some((a) => {
    const want = id ? a.replace("{id}", id) : a;
    if (want === "*") return true;
    if (want.endsWith(":*")) return role.startsWith(want.slice(0, -1));
    return want === role;
  });
}

// Claims: globs inside the ```claims fenced block of cards/<ID>/claims.md
export function readClaims(root, cardId) {
  const f = join(root, "cards", cardId, "claims.md");
  if (!existsSync(f)) return null;
  const block = readFileSync(f, "utf8").match(/```claims\n([\s\S]*?)```/);
  if (!block) return [];
  return block[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

// Project config + profile. Project sensor overrides win over profile sensors.
export function loadProject(root) {
  const cfgFile = join(root, "workstation.config.json");
  const cfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, "utf8")) : { profile: "generic", sensors: {} };
  const profFile = join(root, "profiles", cfg.profile, "profile.json");
  if (!existsSync(profFile)) throw new Error(`Profile '${cfg.profile}' not found at profiles/${cfg.profile}/profile.json`);
  const profile = JSON.parse(readFileSync(profFile, "utf8"));
  return { cfg, profile, sensors: { ...profile.sensors, ...(cfg.sensors || {}) } };
}

// Minimal front matter reader for cards/<ID>/spec.md (key: value, key: [a, b]).
export function readFrontMatter(file) {
  if (!existsSync(file)) return null;
  const m = readFileSync(file, "utf8").match(/^---\n([\s\S]*?)\n---/);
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

export function cardType(root, cardId) {
  return readFrontMatter(join(root, "cards", cardId, "spec.md"))?.type;
}

// The single write decision used by every guard. Returns a denial reason, or null if allowed.
export function checkWrite(root, policy, role, relPath, isEdit) {
  if (relPath.startsWith("..") || isAbsolute(relPath)) return `Boundary: ${relPath} is outside the project. Writes stay inside the repo.`;
  const hit = matchRule(policy, relPath);
  if (!hit) return null;
  const { rule, id } = hit;
  const action = isEdit ? "edit" : "create";
  const allowed = rule[action] || [];

  if (!roleAllowed(allowed, role, id)) {
    const who = allowed.length ? allowed.map((a) => (id ? a.replace("{id}", id) : a)).join(", ") : "nobody (humans/scripts only)";
    const hint =
      rule.kind === "sync-only" || (rule.kind === "append-only" && isEdit)
        ? " Propose the change in cards/<ID>/doc-changes.md instead; doc-sync applies it."
        : rule.kind === "append-only"
        ? " Create a new file instead of editing an existing one."
        : "";
    return `Boundary: role '${role}' may not ${action} ${relPath} [${rule.kind}: ${rule.description}] Allowed: ${who}.${hint}`;
  }

  if (rule.claimsRequired && role.startsWith("card:")) {
    const card = role.slice(5);
    const types = Object.keys(loadProject(root).profile.cardTypes);
    const type = cardType(root, card);
    if (!types.includes(type)) {
      return `Boundary: card ${card} has no valid type. Set 'type: ${types.join(" | ")}' in cards/${card}/spec.md front matter before writing code.`;
    }
    const claims = readClaims(root, card);
    if (claims === null) return `Boundary: card ${card} has no cards/${card}/claims.md. Declare the files you will touch before writing code.`;
    if (!claims.some((g) => globToRegex(g).test(relPath))) {
      return `Boundary: ${relPath} is not in cards/${card}/claims.md. Add it to the claims (and re-check overlap with other cards) or leave it alone.`;
    }
  }
  return null;
}

// Append an event to the active card's log (cards/<ID>/log.jsonl). Never throws.
export function logCardEvent(root, role, event, detail = {}) {
  try {
    if (!role.startsWith("card:")) return;
    const dir = join(root, "cards", role.slice(5));
    if (!existsSync(dir)) return;
    appendFileSync(join(dir, "log.jsonl"), JSON.stringify({ at: new Date().toISOString(), event, ...detail }) + "\n");
  } catch {}
}

// ---------- Git scope ----------
function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

// Worktree root, current branch (null = detached HEAD) and the repository's common git dir
// for the nearest existing directory of `path`. null if not inside a git repository.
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

// Is writing allowed on this worktree's branch for this role? Returns a reason or null.
export function checkGit(policy, ctx, role) {
  const g = policy.git;
  if (!g?.enabled || !ctx) return null;
  const how = `Create a work branch (git switch -c feature/<name>) or a card worktree (node scripts/start-card.mjs <CARD-ID> --type <type>).`;
  if (!ctx.branch) return `Git scope: ${ctx.top} is on a detached HEAD. Agents only write on a work branch. ${how}`;
  if (branchMatches(g.protectedBranches, ctx.branch)) return `Git scope: '${ctx.branch}' is a protected branch; agents never write on it. ${how}`;
  if (!branchMatches(g.workBranches, ctx.branch)) return `Git scope: '${ctx.branch}' is not a work branch (${g.workBranches.join(", ")}). ${how}`;
  if (role.startsWith("card:")) {
    const want = g.cardBranch.replace("{id}", role.slice(5));
    if (ctx.branch !== want) return `Git scope: card ${role.slice(5)} works only on branch '${want}', but this worktree is on '${ctx.branch}'.`;
  }
  return null;
}

// Resolve a write target to the worktree it belongs to. Writes into another worktree of the
// same repository are judged against that worktree (its policy, role and branch). Writes into
// a different repository, or outside any repository, are outside the project.
export function resolveTarget(sessionRoot, absPath) {
  const sessionCtx = gitContext(sessionRoot);
  const ctx = gitContext(absPath);
  let root = sessionRoot;
  if (ctx && sessionCtx) {
    if (ctx.common !== sessionCtx.common) return { error: `Boundary: ${absPath} belongs to another repository. Writes stay inside this project and its worktrees.` };
    root = ctx.top;
  }
  const rel = relative(root, absPath).split(sep).join("/");
  if (rel.startsWith("..") || isAbsolute(rel)) return { error: `Boundary: ${absPath} is outside the project. Writes stay inside the repo and its worktrees.` };
  const policy = existsSync(join(root, ".workstation", "policy.json")) ? loadPolicy(root) : loadPolicy(sessionRoot);
  return { root, rel, ctx: ctx && sessionCtx ? ctx : null, policy, role: currentRole(root) };
}

// ---------- UX recipes ----------
export const RECIPE_KINDS = ["happy", "edge", "error", "empty", "loading", "permission"];
export const RECIPE_STATUSES = ["draft", "confirmed", "locked"];

export function recipePath(root, id) {
  return join(root, "flows", `${id}.recipe.md`);
}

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

// Structural problems for one recipe (independent of status).
export function recipeProblems(root, id, r, proofLevels) {
  const p = [];
  const [flow, file] = id.split("/");
  if (r.fm.id !== id) p.push(`id '${r.fm.id}' does not match its path (${id})`);
  if (r.fm.flow !== flow) p.push(`flow '${r.fm.flow}' does not match folder '${flow}'`);
  if (!/^\d{2}[a-z]?$/.test(r.fm.step || "") || !file.startsWith(r.fm.step + "-")) p.push(`step '${r.fm.step}' must be NN or NNa and prefix the file name`);
  if (!RECIPE_KINDS.includes(r.fm.kind)) p.push(`kind must be one of ${RECIPE_KINDS.join(", ")}`);
  if (!RECIPE_STATUSES.includes(r.fm.status)) p.push(`status must be one of ${RECIPE_STATUSES.join(", ")}`);
  if (!r.given.length) p.push("Given is empty");
  if (r.when.length !== 1) p.push(`When must have exactly one user action (has ${r.when.length})`);
  if (r.then.length < 1 || r.then.length > 5) p.push(`Then must have 1 to 5 assertions (has ${r.then.length})`);
  if (r.fm.proofLevel && proofLevels && !proofLevels.includes(r.fm.proofLevel)) p.push(`proofLevel '${r.fm.proofLevel}' is not in the profile (${proofLevels.join(", ")})`);
  if (r.fm.status !== "draft") {
    if ((r.fm.open || []).length) p.push(`status '${r.fm.status}' but open decisions remain: ${r.fm.open.join(", ")}`);
    if (!r.fm.confirmedBy) p.push(`status '${r.fm.status}' but confirmedBy is empty`);
  }
  if (r.fm.status === "locked" && (!r.fm.proof || !existsSync(join(root, r.fm.proof)))) p.push(`locked but proof file '${r.fm.proof}' does not exist`);
  return p;
}

export function listRecipes(root, flowFilter) {
  const base = join(root, "flows");
  if (!existsSync(base)) return [];
  return readdirSync(base)
    .filter((d) => !d.startsWith("_") && (!flowFilter || d === flowFilter) && statSync(join(base, d)).isDirectory())
    .flatMap((d) => readdirSync(join(base, d)).filter((f) => f.endsWith(".recipe.md")).map((f) => `${d}/${f.replace(/\.recipe\.md$/, "")}`))
    .sort();
}

// Agents may not promote a recipe to confirmed/locked by hand, and may not edit a
// locked recipe except to unlock it (status back to draft). Modernize cards may not
// unlock at all: their contract is that locked behavior does not change.
export function recipeStatusViolation(root, relPath, toolName, toolInput, role) {
  if (!/^flows\/[^_][^/]*\/[^/]+\.recipe\.md$/.test(relPath)) return null;
  const file = join(root, relPath);
  const before = existsSync(file) ? parseRecipe(readFileSync(file, "utf8")).fm.status : null;
  const texts =
    toolName === "Write" ? [toolInput.content || ""]
    : toolName === "MultiEdit" ? (toolInput.edits || []).map((e) => e.new_string || "")
    : [toolInput.new_string || ""];
  const written = texts.map((t) => t.match(/^status:\s*(\w+)/m)?.[1]).filter(Boolean);
  const after = written.at(-1) ?? before;

  if (after !== before && (after === "confirmed" || after === "locked")) {
    return `Recipe ${relPath}: status '${after}' can't be written by hand. Use node scripts/${after === "confirmed" ? "confirm-recipe.mjs" : "prove.mjs"} so the checks actually run.`;
  }
  if (before === "locked") {
    if (after !== "draft") return `Recipe ${relPath} is locked. Its behavior is proven by a test. To change it, unlock it explicitly by setting 'status: draft' in the same edit (it must be re-confirmed and re-proven).`;
    if (role.startsWith("card:") && cardType(root, role.slice(5)) === "modernize") {
      return `Recipe ${relPath} is locked and card ${role.slice(5)} is 'modernize': locked behavior must not change in a modernize card. If the behavior really must change, that's a separate card.`;
    }
  }
  return null;
}

export function deny(reason) {
  // Exit code 2 blocks the tool call; stderr is shown to Claude.
  process.stderr.write(reason + "\n");
  process.exit(2);
}
