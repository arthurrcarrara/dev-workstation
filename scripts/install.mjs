#!/usr/bin/env node
// Integrate the workstation into any project.
//   node scripts/install.mjs <project-dir> [--profile generic] [--upgrade]
//
// Harness files (hooks, scripts, bundled profiles, WORKSTATION.md) are copied; with
// --upgrade they replace older copies. Seed files (policy, templates) are copied only
// if missing, so a project's own policy is never overwritten. Existing
// .claude/settings.json is merged, not replaced. Run from the workstation repo root.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, copyFileSync, appendFileSync } from "node:fs";
import { join, resolve, dirname, relative } from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--profile");
const profile = args.includes("--profile") ? args[args.indexOf("--profile") + 1] : "generic";
const upgrade = args.includes("--upgrade");
const src = process.cwd();

if (!target) {
  console.error("Usage: install.mjs <project-dir> [--profile <name>] [--upgrade]");
  process.exit(1);
}
const dst = resolve(target);
if (dst === resolve(src)) {
  console.error("Target is the workstation itself. Point it at a project directory.");
  process.exit(1);
}
if (!existsSync(dst)) {
  console.error(`Target ${dst} does not exist.`);
  process.exit(1);
}
if (!existsSync(join(src, "profiles", profile, "profile.json"))) {
  console.error(`Profile '${profile}' not found in profiles/.`);
  process.exit(1);
}

const walk = (dir) =>
  readdirSync(join(src, dir)).flatMap((n) => {
    const rel = join(dir, n);
    return statSync(join(src, rel)).isDirectory() ? walk(rel) : [rel];
  });

const HARNESS = [...walk(".claude/hooks"), ...walk(".claude/skills"), ...walk(".claude/agents"), ...walk("scripts").filter((f) => !f.endsWith("install.mjs")), ...walk("profiles"), "WORKSTATION.md"];
const SEED = [
  ".workstation/policy.json",
  ...walk("cards/_TEMPLATE"),
  ...walk("knowledge").filter((f) => /_TEMPLATE|\.gitkeep$/.test(f)),
  ...walk("flows/_TEMPLATE"),
];

const report = { added: [], upgraded: [], kept: [] };
function copy(rel, overwrite) {
  const to = join(dst, rel);
  const exists = existsSync(to);
  if (exists && !overwrite) return report.kept.push(rel);
  if (exists && readFileSync(to).equals(readFileSync(join(src, rel)))) return report.kept.push(rel);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(src, rel), to);
  (exists ? report.upgraded : report.added).push(rel);
}
HARNESS.forEach((f) => copy(f, upgrade));
SEED.forEach((f) => copy(f, false));

// workstation.config.json: create, or keep the project's own.
const cfgPath = join(dst, "workstation.config.json");
if (!existsSync(cfgPath)) {
  writeFileSync(cfgPath, JSON.stringify({ profile, sensors: {}, proof: {} }, null, 2) + "\n");
  report.added.push("workstation.config.json");
} else report.kept.push("workstation.config.json");

// .claude/settings.json: merge our hook entries, keep everything else.
const ours = JSON.parse(readFileSync(join(src, ".claude", "settings.json"), "utf8"));
const setPath = join(dst, ".claude", "settings.json");
const theirs = existsSync(setPath) ? JSON.parse(readFileSync(setPath, "utf8")) : {};
theirs.hooks ??= {};
let merged = 0;
for (const [event, entries] of Object.entries(ours.hooks)) {
  theirs.hooks[event] ??= [];
  for (const entry of entries) {
    const cmds = entry.hooks.map((h) => h.command);
    const present = theirs.hooks[event].some((e) => e.hooks?.some((h) => cmds.includes(h.command)));
    if (!present) {
      theirs.hooks[event].push(entry);
      merged++;
    }
  }
}
mkdirSync(dirname(setPath), { recursive: true });
writeFileSync(setPath, JSON.stringify(theirs, null, 2) + "\n");

// .gitignore: add runtime state lines if missing.
const giPath = join(dst, ".gitignore");
const gi = existsSync(giPath) ? readFileSync(giPath, "utf8") : "";
const need = [".workstation/role", ".workstation/state/"].filter((l) => !gi.split("\n").includes(l));
if (need.length) appendFileSync(giPath, (gi && !gi.endsWith("\n") ? "\n" : "") + need.join("\n") + "\n");

// Generate the index inside the project and self-test the harness there.
const gen = spawnSync("node", ["scripts/gen-index.mjs"], { cwd: dst, encoding: "utf8" });
const test = spawnSync("node", ["scripts/test-hooks.mjs"], { cwd: dst, encoding: "utf8" });

console.log(`Workstation installed into ${dst} (profile: ${profile})`);
console.log(`  added ${report.added.length}, upgraded ${report.upgraded.length}, kept ${report.kept.length} existing`);
console.log(`  settings.json: ${merged} hook entr${merged === 1 ? "y" : "ies"} merged`);
console.log(`  index: ${gen.status === 0 ? "generated" : "FAILED " + gen.stderr}`);
console.log(`  self-test: ${test.status === 0 ? "all passed" : "FAILED\n" + test.stdout}`);
if (report.kept.length && !upgrade) console.log(`  (existing harness files kept; re-run with --upgrade to update them)`);
console.log(`Next: set sensor commands in workstation.config.json, then: node scripts/run-sensors.mjs`);
process.exit(test.status === 0 ? 0 : 1);
