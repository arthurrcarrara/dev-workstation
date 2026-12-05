#!/usr/bin/env node
// Validate UX recipes: structure, lifecycle, proofs.
//   node .workstation/bin/check-recipes.mjs [flow] [--card CARD-12 | --in <dir>]
// Proof tests are code: with --card/--in (or an active card), locked recipes' proofs are
// checked to exist in that checkout. Exit 1 if any recipe has problems.
import { rootOrExit, listRecipes, readRecipe, recipeProblems, loadProject, currentRole, cardBranch, checkoutOf } from "../hooks/lib.mjs";

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const root = rootOrExit();
const role = currentRole(root);
const card = opt("--card") || (role.startsWith("card:") ? role.slice(5) : null);
const codeRoot = opt("--in") || (card && checkoutOf(root, cardBranch(root, card))) || null;
const flow = args.find((a) => !a.startsWith("--") && a !== opt("--card") && a !== opt("--in"));
const levels = Object.keys(loadProject(root).proof);

const ids = listRecipes(root, flow);
let bad = 0;
const counts = { draft: 0, confirmed: 0, locked: 0 };
for (const id of ids) {
  const r = readRecipe(root, id);
  if (counts[r.fm.status] !== undefined) counts[r.fm.status]++;
  const problems = recipeProblems(id, r, levels, codeRoot);
  if (problems.length) {
    bad++;
    console.log(`FAIL  ${id}\n` + problems.map((p) => `        - ${p}`).join("\n"));
  }
}
console.log(`${ids.length} recipes: ${counts.draft} draft, ${counts.confirmed} confirmed, ${counts.locked} locked${bad ? `, ${bad} with problems` : ""}`);
process.exit(bad ? 1 : 0);
