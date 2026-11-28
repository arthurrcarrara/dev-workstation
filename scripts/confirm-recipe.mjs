#!/usr/bin/env node
// Promote a recipe from draft to confirmed, after checking it.
//   node scripts/confirm-recipe.mjs checkout/03a-card-declined --by recipe-reviewer
// Requires: valid structure, no open decisions, and Evidence (file:line) present.
import { readFileSync, writeFileSync } from "node:fs";
import { readRecipe, recipePath, recipeProblems, loadProject } from "../.claude/hooks/lib.mjs";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const id = args[0];
const by = args.includes("--by") ? args[args.indexOf("--by") + 1] : null;
const root = process.cwd();
if (!id || !by) {
  console.error("Usage: confirm-recipe.mjs <flow>/<NN-slug> --by <who>");
  process.exit(1);
}
const r = readRecipe(root, id);
if (!r) {
  console.error(`No recipe ${id} (expected flows/${id}.recipe.md)`);
  process.exit(1);
}
if (r.fm.status !== "draft") {
  console.error(`${id} is '${r.fm.status}', not draft.`);
  process.exit(1);
}
const levels = Object.keys(loadProject(root).profile.proof || {}).filter((k) => !k.startsWith("$"));
const problems = recipeProblems(root, id, r, levels);
if ((r.fm.open || []).length) problems.push(`open decisions: ${r.fm.open.join(", ")}`);
if (!r.evidence.length) problems.push("Evidence is empty: point to where this behavior lives (file:line), or for a new behavior, to the spec/card that defines it");
if (problems.length) {
  console.log(`${id} can't be confirmed:\n` + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}
const file = recipePath(root, id);
const text = readFileSync(file, "utf8")
  .replace(/^status:.*$/m, "status: confirmed")
  .replace(/^confirmedBy:.*$/m, `confirmedBy: ${by}`);
writeFileSync(file, text);
spawnSync("node", ["scripts/gen-flows.mjs"], { cwd: root });
console.log(`${id} confirmed by ${by}.`);
