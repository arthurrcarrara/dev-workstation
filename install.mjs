#!/usr/bin/env node
// Install (or upgrade) the workstation into a project, locally only.
//   node install.mjs <project-dir> [--profile generic] [--reset-policy]
//   --reset-policy replaces the project's policy.json with the current default (backup kept).
//
// Everything lands inside the project but is never committed to it:
//   .workstation/   harness copy + workstation data, as its own local git repo (knowledge)
//   .claude/        settings.local.json (hooks), skills, agents
//   .worktrees/     card worktrees
// All of it is listed in the project's .git/info/exclude (local, not shared). Nothing is
// written to ~/.claude, so other projects and sessions are unaffected.
// Re-running upgrades the harness (bin, hooks, profiles, templates, skills, agents) and never
// touches the project's policy, config or knowledge.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, copyFileSync, appendFileSync, rmSync } from "node:fs";
import { join, resolve, dirname, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const src = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const target = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--profile");
const profile = args.includes("--profile") ? args[args.indexOf("--profile") + 1] : "generic";
const resetPolicy = args.includes("--reset-policy");
const fail = (m) => {
  console.error(m);
  process.exit(1);
};
if (!target) fail("Usage: node install.mjs <project-dir> [--profile <name>]");
const dst = resolve(target);
if (!existsSync(dst)) fail(`${dst} does not exist.`);
if (dst === src || dst.startsWith(src + sep)) fail("That's the workstation repo itself. Point it at a project.");
if (!existsSync(join(src, "harness", "workstation", "profiles", profile, "profile.json"))) fail(`Profile '${profile}' not found.`);

const git = (dir, ...a) => spawnSync("git", ["-C", dir, ...a], { encoding: "utf8" });
const walk = (base, dir = "") =>
  readdirSync(join(base, dir)).flatMap((n) => {
    const rel = join(dir, n);
    return statSync(join(base, rel)).isDirectory() ? walk(base, rel) : [rel];
  });
const report = { harness: 0, seeded: [] };
const copyTree = (from, to) => {
  for (const f of walk(from)) {
    mkdirSync(dirname(join(to, f)), { recursive: true });
    copyFileSync(join(from, f), join(to, f));
    report.harness++;
  }
};

// 1. Harness copy (always refreshed).
const H = join(src, "harness");
const W = join(dst, ".workstation");
// Harness-owned folders are mirrored: files the harness no longer ships are removed (e.g. an old
// template), so an upgrade never leaves stale pieces behind. Your own profiles and skills are kept.
const mirror = (from, to) => {
  copyTree(from, to);
  const want = new Set(walk(from));
  if (existsSync(to)) for (const f of walk(to)) if (!want.has(f) && f !== "VERSION.json") { rmSync(join(to, f)); report.removed++; }
};
report.removed = 0;
for (const d of ["bin", "hooks", "templates"]) mirror(join(H, "workstation", d), join(W, d));
for (const p of readdirSync(join(H, "workstation", "profiles"))) mirror(join(H, "workstation", "profiles", p), join(W, "profiles", p));
const installedClaude = [];
for (const d of ["skills", "agents"]) {
  for (const n of readdirSync(join(H, "claude", d))) installedClaude.push(`.claude/${d}/${n}`);
  for (const n of readdirSync(join(H, "claude", d))) {
    const from = join(H, "claude", d, n);
    if (statSync(from).isDirectory()) mirror(from, join(dst, ".claude", d, n));
    else { mkdirSync(join(dst, ".claude", d), { recursive: true }); copyFileSync(from, join(dst, ".claude", d, n)); report.harness++; }
  }
}
// Which workstation version is installed (shown in the console's Settings tab).
{
  const out = (...a) => (git(src, ...a).stdout || "").trim();
  const version = { ref: out("rev-parse", "--abbrev-ref", "HEAD") || "unknown", commit: out("rev-parse", "--short", "HEAD") || "", dirty: !!out("status", "--porcelain"), installedAt: new Date().toISOString() };
  writeFileSync(join(W, "bin", "VERSION.json"), JSON.stringify(version, null, 2) + "\n");
}

// 2. Seeds and data folders (only if missing: the project's own policy, config and knowledge stay).
const seed = (from, to) => {
  if (existsSync(to)) return;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  report.seeded.push(relative(dst, to));
};
if (resetPolicy && existsSync(join(W, "policy.json"))) {
  copyFileSync(join(W, "policy.json"), join(W, "policy.json.bak"));
  copyFileSync(join(H, "workstation", "seed", "policy.json"), join(W, "policy.json"));
  report.seeded.push(".workstation/policy.json (reset; previous saved as policy.json.bak)");
}
seed(join(H, "workstation", "seed", "policy.json"), join(W, "policy.json"));
seed(join(H, "workstation", "seed", "gitignore"), join(W, ".gitignore"));
{ // Older installs: add any ignore lines the harness has since gained (e.g. policy.json.bak).
  const have = readFileSync(join(W, ".gitignore"), "utf8");
  const missing = readFileSync(join(H, "workstation", "seed", "gitignore"), "utf8").split("\n").filter((l) => l.trim() && !l.startsWith("#") && !have.split("\n").includes(l));
  if (missing.length) writeFileSync(join(W, ".gitignore"), have.replace(/\n?$/, "\n") + missing.join("\n") + "\n");
}
if (!existsSync(join(W, "config.json"))) {
  const cfg = JSON.parse(readFileSync(join(H, "workstation", "seed", "config.json"), "utf8"));
  cfg.profile = profile;
  writeFileSync(join(W, "config.json"), JSON.stringify(cfg, null, 2) + "\n");
  report.seeded.push(".workstation/config.json");
}
for (const d of ["cards", "flows", "knowledge/rules", "knowledge/decisions/open", "knowledge/decisions/adr", "knowledge/debt", "knowledge/architecture", "knowledge/generated", "state"]) {
  mkdirSync(join(W, d), { recursive: true });
  if (d !== "state" && !readdirSync(join(W, d)).length) writeFileSync(join(W, d, ".gitkeep"), "");
}
if (!existsSync(join(W, "knowledge", "brief.md"))) {
  writeFileSync(join(W, "knowledge", "brief.md"), "# Project brief\n\nWhat Claude reads first about this project: purpose, main flows, stack, conventions, where things live.\nKept short. A card updates it on its own knowledge branch.\n");
}

// 3. Hooks in .claude/settings.local.json (merged, never replacing the project's settings).
const ours = JSON.parse(readFileSync(join(H, "claude", "settings.hooks.json"), "utf8"));
const setPath = join(dst, ".claude", "settings.local.json");
const theirs = existsSync(setPath) ? JSON.parse(readFileSync(setPath, "utf8")) : {};
theirs.hooks ??= {};
let merged = 0;
for (const [event, entries] of Object.entries(ours.hooks)) {
  theirs.hooks[event] ??= [];
  for (const entry of entries) {
    const cmds = entry.hooks.map((h) => h.command);
    if (!theirs.hooks[event].some((e) => e.hooks?.some((h) => cmds.includes(h.command)))) {
      theirs.hooks[event].push(entry);
      merged++;
    }
  }
}
writeFileSync(setPath, JSON.stringify(theirs, null, 2) + "\n");

// 4. Keep it all out of the project's git (local exclude, shared by all its worktrees).
const isRepo = git(dst, "rev-parse", "--git-common-dir").status === 0;
let excluded = 0;
if (isRepo) {
  const common = resolve(dst, git(dst, "rev-parse", "--git-common-dir").stdout.trim());
  const exPath = join(common, "info", "exclude");
  mkdirSync(dirname(exPath), { recursive: true });
  const ex = existsSync(exPath) ? readFileSync(exPath, "utf8") : "";
  const want = ["/.workstation/", "/.worktrees/", "/.claude/settings.local.json", ...installedClaude.map((p) => "/" + p)];
  const missing = want.filter((l) => !ex.split("\n").includes(l));
  if (missing.length) appendFileSync(exPath, (ex && !ex.endsWith("\n") ? "\n" : "") + "# dev-workstation (local only)\n" + missing.join("\n") + "\n");
  excluded = missing.length;
}

// 5. Knowledge repo: .workstation/ is its own local git repo; main = stable knowledge.
let knowledge = "existing";
if (!existsSync(join(W, ".git"))) {
  git(W, "init", "-q", "-b", "main");
  knowledge = "created";
}
spawnSync("node", [join(W, "bin", "gen-index.mjs")], { cwd: dst });
const ident = git(W, "config", "user.email").status === 0 ? [] : ["-c", "user.name=workstation", "-c", "user.email=workstation@localhost"];
if (knowledge === "created") {
  git(W, "add", "-A");
  git(W, ...ident, "commit", "-q", "-m", "Workstation installed");
} else {
  // An upgrade commits only what the installer itself wrote, so the knowledge repo stays clean and
  // start-card.mjs can run. Anything else uncommitted (yours, or a card's) is left as it is.
  const mine = ["policy.json", ".gitignore", "config.json", "INDEX.md", "knowledge/brief.md", ...report.seeded.filter((p) => p.startsWith(".workstation/")).map((p) => p.slice(13).split(" ")[0])]
    .filter((p, i, a) => a.indexOf(p) === i && existsSync(join(W, p)));
  for (const d of ["cards", "flows", "knowledge/rules", "knowledge/decisions/open", "knowledge/decisions/adr", "knowledge/debt", "knowledge/architecture", "knowledge/generated"]) if (existsSync(join(W, d, ".gitkeep"))) mine.push(`${d}/.gitkeep`);
  git(W, "add", "--", ...mine);
  if (git(W, "diff", "--cached", "--quiet", "--", ...mine).status === 1) {
    git(W, ...ident, "commit", "-q", "-m", "Workstation upgraded", "--", ...mine);
    knowledge = "existing; the installer's changes are committed";
  }
}

// 6. Policy older than the harness? Tell the human which settings are new (never edited for them).
const seedPolicy = JSON.parse(readFileSync(join(H, "workstation", "seed", "policy.json"), "utf8"));
const projPolicy = JSON.parse(readFileSync(join(W, "policy.json"), "utf8"));
const own = projPolicy.loopGuard || {};
// toolCallsMax is still read as toolCallsSinceProgressMax, so it isn't a missing setting.
const newKeys = Object.keys(seedPolicy.loopGuard).filter((k) => !k.startsWith("$") && !(k in own) && !(k === "toolCallsSinceProgressMax" && "toolCallsMax" in own));
const rulesDiffer = JSON.stringify(seedPolicy.rules) !== JSON.stringify(projPolicy.rules);
if (!projPolicy.knowledge) newKeys.push("knowledge (autoCommit, autoMerge)");
if (!projPolicy.outside) newKeys.push("outside (claudeMemory, allow)");
const policyNote = rulesDiffer || newKeys.length
  ? `\n  NOTE: your .workstation/policy.json differs from this harness's default${newKeys.length ? ` (new loopGuard settings use defaults: ${newKeys.join(", ")})` : ""}${rulesDiffer ? " and its rules are older or customized" : ""}.\n        To adopt the default, re-run with --reset-policy (your current one is kept as policy.json.bak).`
  : "";

// 7. Is it invisible to the project?
const leak = isRepo ? git(dst, "status", "--porcelain", "--", ".workstation", ".claude", ".worktrees").stdout.trim() : "";

console.log(`Workstation installed into ${dst} (profile: ${profile})
  harness files: ${report.harness} refreshed${report.removed ? `, ${report.removed} stale removed` : ""}
  seeded: ${report.seeded.length ? report.seeded.join(", ") : "nothing (kept the project's own policy, config and knowledge)"}
  hooks: ${merged} merged into .claude/settings.local.json
  knowledge repo: ${knowledge} at .workstation/ (branch main = stable knowledge)
  ${policyNote ? policyNote.trim() + "\n  " : ""}${isRepo ? `project git: ${excluded} paths added to .git/info/exclude; ${leak ? "WARNING, visible to git:\n" + leak : "nothing visible to git"}` : "project is not a git repo: no exclude written"}
Next:
  1. Set sensor and proof commands in .workstation/config.json
  2. Start Claude Code in ${dst}
  3. Create your feature branch, then: /work-card new "<what you're building>"
  Live console (in your own terminal): node .workstation/bin/serve.mjs --open`);
