#!/usr/bin/env node
// Definition of ready / done for a card, checked against the project's profile.
//   node .workstation/bin/check-card.mjs CARD-123 --intake spec only (before planning)
//   node .workstation/bin/check-card.mjs CARD-123          ready check (before code)
//   node .workstation/bin/check-card.mjs CARD-123 --done   done check (before closing)
// Exit 0 = passes, 1 = problems listed.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadProject, readFrontMatter, readClaims, readRecipe } from "../hooks/lib.mjs";

const [id, flag] = process.argv.slice(2);
if (!id) {
  console.error("Usage: check-card.mjs <CARD-ID> [--done]");
  process.exit(1);
}
const root = (await import("../hooks/lib.mjs")).rootOrExit();
const dir = join(root, ".workstation", "cards", id);
const { profile } = loadProject(root);
const problems = [];
const read = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8") : null);

// spec.md: type + acceptance criteria
const fm = readFrontMatter(join(dir, "spec.md"));
const spec = read("spec.md");
const types = Object.keys(profile.cardTypes);
if (!spec) problems.push("spec.md is missing");
else {
  if (!types.includes(fm.type)) problems.push(`spec.md: type must be one of ${types.join(", ")} (got '${fm.type ?? ""}')`);
  const criteria = (spec.match(/^- \[[ x]\] (.+)$/gm) || []).filter((l) => !/\.\.\.\s*$/.test(l));
  if (!criteria.length) problems.push("spec.md: no acceptance criteria (need at least one '- [ ] ...' line with real content)");
  if (!fm.branch || fm.branch.startsWith("<")) problems.push("spec.md: no branch. Start cards with start-card.mjs --branch <your-feature-branch>");
}

// Recipes: what the card delivers (recipes) and what it must not break (keeps).
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const recipes = asList(fm?.recipes);
const keeps = asList(fm?.keeps);
const status = (rid) => readRecipe(root, rid)?.fm.status;
for (const rid of [...recipes, ...keeps]) if (!status(rid)) problems.push(`recipe ${rid} does not exist (flows/${rid}.recipe.md)`);
if (fm?.type === "new" && !recipes.length) problems.push("spec.md: a 'new' card needs at least one recipe in 'recipes:' (they are its spec)");

const intake = flag === "--intake";

// plan.md: phases exist in the profile, required phases for the type are present
const plan = intake ? "" : read("plan.md");
const known = new Set(profile.phases.map((p) => p.id));
if (intake) {
  // Intake checks the spec only; plan, tasks and claims come later.
} else if (!plan) problems.push("plan.md is missing");
else {
  const listed = [...plan.matchAll(/^- ([\w-]+):/gm)].map((m) => m[1]);
  for (const p of listed) if (!known.has(p)) problems.push(`plan.md: phase '${p}' is not in profile '${profile.name}'`);
  const required = [...(profile.cardTypes[fm?.type]?.requiredPhases || [])];
  if (keeps.length && !required.includes("lock-behavior")) required.push("lock-behavior");
  for (const rid of keeps) {
    if (status(rid) === "draft") problems.push(`keeps ${rid} is still draft: confirm it before planning on it (node .workstation/bin/confirm-recipe.mjs)`);
  }
  for (const p of required) if (!listed.includes(p)) problems.push(`plan.md: type '${fm.type}' requires phase '${p}'`);
}

// claims.md: at least one glob
const claims = intake ? [] : readClaims(root, id);
if (intake || fm?.type === "discover") {
  // skipped at intake; discover cards write no code
} else if (claims === null) problems.push("claims.md is missing");
else if (!claims.length || claims.every((g) => g.includes("<"))) problems.push("claims.md: declare at least one real path glob");

// tasks.md: every task names a done check
const tasks = intake ? "| 0 | - | - | - | - |" : read("tasks.md");
const rows = tasks
  ? tasks.split("\n").filter((l) => /^\|\s*\d+\s*\|/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()))
  : [];
if (!tasks) problems.push("tasks.md is missing");
else if (!rows.length) problems.push("tasks.md: no tasks");
else rows.forEach((r) => { if (!r[2] || !r[3]) problems.push(`tasks.md: task ${r[0]} needs a task and a done check`); });

if (flag === "--done") {
  rows.forEach((r) => { if (r[4] !== "done") problems.push(`tasks.md: task ${r[0]} is '${r[4] || "?"}', not done`); });
  for (const rid of [...recipes, ...keeps]) {
    if (status(rid) && status(rid) !== "locked") problems.push(`recipe ${rid} is '${status(rid)}', not locked (node .workstation/bin/prove.mjs ${rid})`);
  }
  for (const dec of fm?.decisions || []) {
    const openDir = join(root, ".workstation", "knowledge", "decisions", "open");
    const stillOpen = existsSync(openDir) && readdirSync(openDir).some((f) => f === `${dec}.md` || f.startsWith(`${dec}-`));
    if (stillOpen) problems.push(`decision ${dec} is still open`);
  }
}

const label = flag === "--done" ? "done" : intake ? "ready to plan" : "ready";
if (problems.length) {
  console.log(`${id} is NOT ${label}:\n` + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}
console.log(`${id} is ${label} (${fm.type}, profile ${profile.name}).`);
