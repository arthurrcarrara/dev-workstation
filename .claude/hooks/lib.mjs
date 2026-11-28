// Shared helpers for workstation hooks. Node built-ins only, no dependencies.
import { readFileSync, existsSync } from "node:fs";
import { join, relative, isAbsolute, sep } from "node:path";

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

export function deny(reason) {
  // Exit code 2 blocks the tool call; stderr is shown to Claude.
  process.stderr.write(reason + "\n");
  process.exit(2);
}
