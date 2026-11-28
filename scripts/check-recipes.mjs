#!/usr/bin/env node
// Validate UX recipes: structure, lifecycle and proofs.
//   node scripts/check-recipes.mjs            all flows
//   node scripts/check-recipes.mjs checkout   one flow
// Exit 1 if any recipe has problems.
import { listRecipes, readRecipe, recipeProblems, loadProject } from "../.claude/hooks/lib.mjs";

const root = process.cwd();
const levels = Object.keys(loadProject(root).profile.proof || {}).filter((k) => !k.startsWith("$"));
const ids = listRecipes(root, process.argv[2]);
let bad = 0;
const counts = { draft: 0, confirmed: 0, locked: 0 };

for (const id of ids) {
  const r = readRecipe(root, id);
  const problems = recipeProblems(root, id, r, levels);
  if (counts[r.fm.status] !== undefined) counts[r.fm.status]++;
  if (problems.length) {
    bad++;
    console.log(`FAIL  ${id}\n` + problems.map((p) => `        - ${p}`).join("\n"));
  }
}
console.log(`${ids.length} recipes: ${counts.draft} draft, ${counts.confirmed} confirmed, ${counts.locked} locked${bad ? `, ${bad} with problems` : ""}`);
process.exit(bad ? 1 : 0);
