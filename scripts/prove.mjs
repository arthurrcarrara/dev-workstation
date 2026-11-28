#!/usr/bin/env node
// Run a confirmed recipe's proof test; lock the recipe only if it passes.
//   node scripts/prove.mjs checkout/03a-card-declined
//   node scripts/prove.mjs checkout/03a-card-declined --expect-fail   (test-first: must fail now)
// The proof command comes from the profile's `proof` levels (project overrides in
// workstation.config.json under "proof"). This is the only way a recipe becomes locked.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { readRecipe, recipePath, loadProject } from "../.claude/hooks/lib.mjs";

const [id, flag] = process.argv.slice(2);
const root = process.cwd();
if (!id) {
  console.error("Usage: prove.mjs <flow>/<NN-slug> [--expect-fail]");
  process.exit(1);
}
const r = readRecipe(root, id);
if (!r) {
  console.error(`No recipe ${id}`);
  process.exit(1);
}
if (!["confirmed", "locked"].includes(r.fm.status)) {
  console.error(`${id} is '${r.fm.status}'. Only confirmed recipes can be proven (node scripts/confirm-recipe.mjs).`);
  process.exit(1);
}
const { profile, cfg } = loadProject(root);
const levels = { ...(profile.proof || {}), ...(cfg.proof || {}) };
const level = r.fm.proofLevel;
const cmdTpl = level ? levels[level] : null;
if (!level || !cmdTpl) {
  console.error(`${id}: proofLevel '${level}' has no command. Set proofLevel in the recipe and the command in workstation.config.json "proof".`);
  process.exit(1);
}
if (!r.fm.proof || !existsSync(join(root, r.fm.proof))) {
  console.error(`${id}: proof test '${r.fm.proof}' does not exist. Write it first.`);
  process.exit(1);
}
const cmd = cmdTpl.replaceAll("{file}", r.fm.proof);
console.log(`$ ${cmd}`);
const run = spawnSync(cmd, { shell: true, cwd: root, stdio: "inherit" });
const passed = run.status === 0;

if (flag === "--expect-fail") {
  if (passed) {
    console.error(`${id}: the proof passed, but it was expected to fail before implementation. The test may not be testing the new behavior.`);
    process.exit(1);
  }
  console.log(`${id}: fails as expected (test-first). Implement, then run without --expect-fail.`);
  process.exit(0);
}
if (!passed) {
  console.error(`${id}: proof failed. Not locked.`);
  process.exit(1);
}
if (r.fm.status !== "locked") {
  const file = recipePath(root, id);
  writeFileSync(file, readFileSync(file, "utf8").replace(/^status:.*$/m, "status: locked"));
  spawnSync("node", ["scripts/gen-flows.mjs"], { cwd: root });
}
console.log(`${id}: proven and locked.`);
