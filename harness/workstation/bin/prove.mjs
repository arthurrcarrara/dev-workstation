#!/usr/bin/env node
// Run a confirmed recipe's proof test where the code is; lock the recipe only if it passes.
//   node .workstation/bin/prove.mjs checkout/03a-card-declined [--expect-fail] [--card CARD-12 | --in <dir>]
// The proof test is code: it lives in the project, on the feature branch. It runs in the
// checkout of the active card's branch (or --card / --in). This is the only way to lock a recipe.
// Locking a recipe also locks the confirmed rules it cites, once every recipe citing them is locked.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { rootOrExit, readRecipe, recipePath, loadProject, currentRole, cardBranch, checkoutOf, ws, toolEnv, lockProvenRules } from "../hooks/lib.mjs";

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const id = args.find((a) => !a.startsWith("--") && a !== opt("--card") && a !== opt("--in"));
const expectFail = args.includes("--expect-fail");
const root = rootOrExit();
const fail = (m) => {
  console.error(m);
  process.exit(1);
};
if (!id) fail("Usage: prove.mjs <flow>/<NN-slug> [--expect-fail] [--card CARD-ID | --in <dir>]");
const r = readRecipe(root, id);
if (!r) fail(`No recipe ${id}`);
if (!["confirmed", "locked"].includes(r.fm.status)) fail(`${id} is '${r.fm.status}'. Only confirmed recipes can be proven (node .workstation/bin/confirm-recipe.mjs).`);

const role = currentRole(root);
const card = opt("--card") || (role.startsWith("card:") ? role.slice(5) : null);
const codeRoot = opt("--in") || (card && checkoutOf(root, cardBranch(root, card))) || root;
const { proof } = loadProject(root);
const level = r.fm.proofLevel;
if (!level || !proof[level]) fail(`${id}: proofLevel '${level}' has no command. Set proofLevel in the recipe and the command in .workstation/config.json → "proof".`);
if (!r.fm.proof || !existsSync(join(codeRoot, r.fm.proof))) fail(`${id}: proof test '${r.fm.proof}' doesn't exist in ${codeRoot}. Write it first.`);

const cmd = proof[level].replaceAll("{file}", r.fm.proof);
console.log(`$ ${cmd}   (in ${codeRoot})`);
const passed = spawnSync(cmd, { shell: true, cwd: codeRoot, stdio: "inherit", env: toolEnv(root, codeRoot).env }).status === 0;

if (expectFail) {
  if (passed) fail(`${id}: the proof passed, but it was expected to fail before implementation. The test may not be testing the new behavior.`);
  console.log(`${id}: fails as expected (test-first). Implement, then run without --expect-fail.`);
  process.exit(0);
}
if (!passed) fail(`${id}: proof failed. Not locked.`);
if (r.fm.status !== "locked") {
  const file = recipePath(root, id);
  writeFileSync(file, readFileSync(file, "utf8").replace(/^status:.*$/m, "status: locked"));
  spawnSync("node", [join(ws(root).dir, "bin", "gen-flows.mjs")], { cwd: root });
}
console.log(`${id}: proven and locked.`);
for (const x of lockProvenRules(root, { only: r.fm.rules || [] })) console.log(`${x.id}: locked (proven by ${x.by.join(", ")}).`);
