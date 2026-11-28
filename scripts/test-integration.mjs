#!/usr/bin/env node
// Integration tests: install into a fake project, check-card ready/done, sensors.
//   node scripts/test-integration.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repo = process.cwd();
const proj = mkdtempSync(join(tmpdir(), "ws-proj-"));
let failed = 0;
const check = (desc, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${desc}${ok ? "" : "  " + detail}`);
};
const node = (args, cwd) => spawnSync("node", args, { cwd, encoding: "utf8" });

// A project that already has its own Claude settings and .gitignore.
mkdirSync(join(proj, ".claude"), { recursive: true });
writeFileSync(join(proj, ".claude", "settings.json"), JSON.stringify({ model: "sonnet", hooks: { PostToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "echo mine" }] }] } }));
writeFileSync(join(proj, ".gitignore"), "node_modules");

let r = node([join(repo, "scripts", "install.mjs"), proj], repo);
check("install succeeds and target self-test passes", r.status === 0, r.stdout + r.stderr);
const settings = JSON.parse(readFileSync(join(proj, ".claude", "settings.json"), "utf8"));
check("existing settings kept", settings.model === "sonnet" && settings.hooks.PostToolUse?.length === 1);
check("workstation hooks merged", settings.hooks.PreToolUse?.length === 3);
check(".gitignore extended, not replaced", /node_modules[\s\S]*\.workstation\/role/.test(readFileSync(join(proj, ".gitignore"), "utf8")));
check("index generated in project", existsSync(join(proj, "docs", "INDEX.md")));
check("installer itself not copied", !existsSync(join(proj, "scripts", "install.mjs")));

// Re-install is idempotent: no duplicate hooks.
node([join(repo, "scripts", "install.mjs"), proj], repo);
const again = JSON.parse(readFileSync(join(proj, ".claude", "settings.json"), "utf8"));
check("re-install does not duplicate hooks", again.hooks.PreToolUse.length === 3);

// A project's own policy is never overwritten, even with --upgrade.
const polPath = join(proj, ".workstation", "policy.json");
const pol = JSON.parse(readFileSync(polPath, "utf8"));
pol.loopGuard.sameCommandMax = 9;
writeFileSync(polPath, JSON.stringify(pol));
node([join(repo, "scripts", "install.mjs"), proj, "--upgrade"], repo);
check("--upgrade keeps project policy", JSON.parse(readFileSync(polPath, "utf8")).loopGuard.sameCommandMax === 9);

// check-card: a modernize card missing lock-behavior is not ready.
const card = join(proj, "cards", "CARD-1");
mkdirSync(card, { recursive: true });
writeFileSync(join(card, "spec.md"), "---\ntype: modernize\ndecisions: [DEC-001]\n---\n# CARD-1\n## Acceptance criteria\n- [ ] Cart total matches legacy for all fixtures\n");
writeFileSync(join(card, "plan.md"), "## Phases\n- understand: read cart\n- implement: rewrite\n- verify: run sensors\n");
writeFileSync(join(card, "claims.md"), "```claims\nsrc/cart/**\n```\n");
writeFileSync(join(card, "tasks.md"), "| # | Phase | Task | Done check | Status |\n|---|---|---|---|---|\n| 1 | implement | Rewrite total | npm test cart | todo |\n");
r = node(["scripts/check-card.mjs", "CARD-1"], proj);
check("modernize without lock-behavior is not ready", r.status === 1 && /requires phase 'lock-behavior'/.test(r.stdout), r.stdout);

writeFileSync(join(card, "plan.md"), "## Phases\n- understand: read cart\n- lock-behavior: characterization tests\n- implement: rewrite\n- verify: run sensors\n");
r = node(["scripts/check-card.mjs", "CARD-1"], proj);
check("complete modernize card is ready", r.status === 0, r.stdout);

mkdirSync(join(proj, "knowledge", "decisions", "open"), { recursive: true });
writeFileSync(join(proj, "knowledge", "decisions", "open", "DEC-001.md"), "# open");
r = node(["scripts/check-card.mjs", "CARD-1", "--done"], proj);
check("open decision and todo task block done", r.status === 1 && /DEC-001 is still open/.test(r.stdout) && /not done/.test(r.stdout), r.stdout);

rmSync(join(proj, "knowledge", "decisions", "open", "DEC-001.md"));
writeFileSync(join(card, "tasks.md"), "| # | Phase | Task | Done check | Status |\n|---|---|---|---|---|\n| 1 | implement | Rewrite total | npm test cart | done |\n");
r = node(["scripts/check-card.mjs", "CARD-1", "--done"], proj);
check("resolved card is done", r.status === 0, r.stdout);

writeFileSync(join(card, "plan.md"), "## Phases\n- understand: x\n- lock-behavior: x\n- deploy: x\n- implement: x\n- verify: x\n");
r = node(["scripts/check-card.mjs", "CARD-1"], proj);
check("phase not in profile is rejected", r.status === 1 && /'deploy' is not in profile/.test(r.stdout), r.stdout);

// Sensors: unconfigured are skipped, project overrides run, failures fail.
r = node(["scripts/run-sensors.mjs"], proj);
check("unconfigured sensors skip without failing", r.status === 0 && /SKIP  test/.test(r.stdout), r.stdout);
writeFileSync(join(proj, "workstation.config.json"), JSON.stringify({ profile: "generic", sensors: { test: "exit 0", lint: "exit 3" } }));
r = node(["scripts/run-sensors.mjs"], proj);
check("project sensor overrides run; a failing one fails", r.status === 1 && /PASS  test/.test(r.stdout) && /FAIL  lint/.test(r.stdout), r.stdout);
r = node(["scripts/run-sensors.mjs", "test"], proj);
check("sensor filter runs only the named sensor", r.status === 0 && !/lint/.test(r.stdout), r.stdout);

r = node([join(repo, "scripts", "install.mjs"), repo], repo);
check("installing into the workstation itself is refused", r.status === 1);

// Pipeline pieces are installed.
check("skill and subagents installed", ["work-card/SKILL.md"].every((f) => existsSync(join(proj, ".claude", "skills", f))) &&
  ["card-explorer.md", "card-builder.md", "card-reviewer.md"].every((f) => existsSync(join(proj, ".claude", "agents", f))));
check("bash guard registered", JSON.parse(readFileSync(join(proj, ".claude", "settings.json"), "utf8")).hooks.PreToolUse.some((e) => e.matcher === "Bash" && e.hooks.some((h) => h.command.includes("bash-guard"))));

// new-card scaffolds from the template and logs creation.
r = node(["scripts/new-card.mjs", "CARD-2", "--type", "maintain", "--title", "Wishlist"], proj);
const spec2 = existsSync(join(proj, "cards", "CARD-2", "spec.md")) ? readFileSync(join(proj, "cards", "CARD-2", "spec.md"), "utf8") : "";
check("new-card scaffolds with type and title", r.status === 0 && /type: maintain/.test(spec2) && /CARD-2: Wishlist/.test(spec2), r.stdout + r.stderr);
check("new-card logs creation", /"event":"created"/.test(readFileSync(join(proj, "cards", "CARD-2", "log.jsonl"), "utf8")));
check("new-card rejects unknown type", node(["scripts/new-card.mjs", "CARD-3", "--type", "epic"], proj).status === 1);
check("new-card refuses to overwrite", node(["scripts/new-card.mjs", "CARD-2", "--type", "new"], proj).status === 1);

// Intake checks the spec only.
r = node(["scripts/check-card.mjs", "CARD-2", "--intake"], proj);
check("intake fails on template criteria", r.status === 1 && /acceptance criteria/.test(r.stdout), r.stdout);
writeFileSync(join(proj, "cards", "CARD-2", "spec.md"), spec2.replace("- [ ] ...", "- [ ] User can save a product to a wishlist"));
r = node(["scripts/check-card.mjs", "CARD-2", "--intake"], proj);
check("intake passes with a clear spec, before any plan", r.status === 0, r.stdout);
r = node(["scripts/check-card.mjs", "CARD-2"], proj);
check("full ready check still requires plan, claims, tasks", r.status === 1, r.stdout);

// card-log + card-report produce pilot metrics.
check("card-log rejects unknown events", node(["scripts/card-log.mjs", "CARD-2", "party"], proj).status === 1);
for (const a of [["stage", "name=explore"], ["plan-approved"], ["human-intervention", "reason=claim"], ["review", "mustFix=2", "round=1"], ["review", "mustFix=0", "round=2"], ["debt-created"], ["done"]]) {
  node(["scripts/card-log.mjs", "CARD-2", ...a], proj);
}
r = node(["scripts/card-report.mjs", "--json"], proj);
const rep = JSON.parse(r.stdout).find((x) => x.id === "CARD-2");
check("report counts reviews, must-fix, interventions, debt", rep && rep.status === "done" && rep.reviewRounds === 2 && rep.mustFix === 2 && rep.firstReviewClean === false && rep.interventions === 1 && rep.debt === 1, r.stdout);
r = node(["scripts/card-report.mjs"], proj);
check("report renders a table", /\| CARD-2 \| maintain \| done/.test(r.stdout), r.stdout);

// ---------- UX recipes lifecycle ----------
check("recipe template installed", existsSync(join(proj, "flows", "_TEMPLATE", "recipe.md")));
const mkRecipe = (id, { status = "draft", when = ["- Click Add to wishlist"], then = ["- Heart icon turns filled", "- Counter shows 1"], evidence = ["- src/wishlist/Button.jsx:12"], open = "[]", proofLevel = "flow", proof = "null" } = {}) => {
  const [flow, file] = id.split("/");
  mkdirSync(join(proj, "flows", flow), { recursive: true });
  writeFileSync(join(proj, "flows", flow, `${file}.recipe.md`), [
    "---", `id: ${id}`, `flow: ${flow}`, `step: ${file.slice(0, 2)}`, "kind: happy", `status: ${status}`, "rules: []", "components: []",
    `proofLevel: ${proofLevel}`, `proof: ${proof}`, `open: ${open}`, "confirmedBy: null", "---", `# ${file}`, "", "## Given", "- Logged in, product page open", "",
    "## When", ...when, "", "## Then", ...then, "", "## Evidence", ...evidence, "",
  ].join("\n"));
};
mkRecipe("wishlist/01-add", { when: ["- Click Add", "- Click again"] });
r = node(["scripts/check-recipes.mjs"], proj);
check("check-recipes rejects two Whens", r.status === 1 && /exactly one user action/.test(r.stdout), r.stdout);
mkRecipe("wishlist/01-add", { then: [] });
check("check-recipes rejects zero Thens", /1 to 5 assertions/.test(node(["scripts/check-recipes.mjs"], proj).stdout));
mkRecipe("wishlist/01-add", { open: "[DEC-007]" });
r = node(["scripts/confirm-recipe.mjs", "wishlist/01-add", "--by", "recipe-reviewer"], proj);
check("confirm refuses a recipe with open decisions", r.status === 1 && /DEC-007/.test(r.stdout), r.stdout);
mkRecipe("wishlist/01-add", { evidence: [] });
r = node(["scripts/confirm-recipe.mjs", "wishlist/01-add", "--by", "recipe-reviewer"], proj);
check("confirm refuses a recipe without evidence", r.status === 1 && /Evidence is empty/.test(r.stdout), r.stdout);
mkRecipe("wishlist/01-add");
r = node(["scripts/confirm-recipe.mjs", "wishlist/01-add", "--by", "recipe-reviewer"], proj);
check("confirm promotes a valid draft", r.status === 0 && /status: confirmed/.test(readFileSync(join(proj, "flows", "wishlist", "01-add.recipe.md"), "utf8")), r.stdout + r.stderr);
check("confirm regenerates FLOW.md", /\| 01 \| \[01-add\]\(01-add.recipe.md\) \| happy \| confirmed/.test(readFileSync(join(proj, "flows", "wishlist", "FLOW.md"), "utf8")));

r = node(["scripts/prove.mjs", "wishlist/01-add"], proj);
check("prove refuses when the proof level has no command", r.status === 1 && /has no command/.test(r.stderr), r.stderr);
writeFileSync(join(proj, "workstation.config.json"), JSON.stringify({ profile: "generic", sensors: {}, proof: { flow: "node {file}" } }));
r = node(["scripts/prove.mjs", "wishlist/01-add"], proj);
check("prove refuses when the proof test doesn't exist", r.status === 1 && /does not exist/.test(r.stderr), r.stderr);

// Point the recipe at a proof test (an edit that doesn't touch status) and run it.
mkdirSync(join(proj, "e2e"), { recursive: true });
writeFileSync(join(proj, "e2e", "wishlist-01.mjs"), "process.exit(1)");
const rf = join(proj, "flows", "wishlist", "01-add.recipe.md");
writeFileSync(rf, readFileSync(rf, "utf8").replace("proof: null", "proof: e2e/wishlist-01.mjs"));
r = node(["scripts/prove.mjs", "wishlist/01-add", "--expect-fail"], proj);
check("test-first: failing proof is accepted with --expect-fail", r.status === 0 && /fails as expected/.test(r.stdout), r.stdout + r.stderr);
r = node(["scripts/prove.mjs", "wishlist/01-add"], proj);
check("failing proof does not lock", r.status === 1 && /status: confirmed/.test(readFileSync(rf, "utf8")), r.stderr);
writeFileSync(join(proj, "e2e", "wishlist-01.mjs"), "process.exit(0)");
r = node(["scripts/prove.mjs", "wishlist/01-add", "--expect-fail"], proj);
check("--expect-fail rejects a proof that already passes", r.status === 1, r.stdout + r.stderr);
r = node(["scripts/prove.mjs", "wishlist/01-add"], proj);
check("passing proof locks the recipe", r.status === 0 && /status: locked/.test(readFileSync(rf, "utf8")), r.stdout + r.stderr);
r = node(["scripts/check-recipes.mjs"], proj);
check("check-recipes passes and counts locked", r.status === 0 && /1 locked/.test(r.stdout), r.stdout);
check("gen-flows --check is clean after scripts", node(["scripts/gen-flows.mjs", "--check"], proj).status === 0);

// Cards with recipes and keeps (new submodule in a legacy app).
r = node(["scripts/new-card.mjs", "CARD-4", "--type", "new", "--title", "Loyalty submodule"], proj);
const c4 = join(proj, "cards", "CARD-4");
const spec4 = (recipes, keeps) => writeFileSync(join(c4, "spec.md"), `---\ntype: new\ndecisions: []\nrecipes: [${recipes}]\nkeeps: [${keeps}]\n---\n# CARD-4\n## Acceptance criteria\n- [ ] Points shown in header\n`);
spec4("", "");
r = node(["scripts/check-card.mjs", "CARD-4", "--intake"], proj);
check("new card without recipes fails intake", r.status === 1 && /needs at least one recipe/.test(r.stdout), r.stdout);
mkRecipe("loyalty/01-see-points", { evidence: ["- cards/CARD-4/spec.md"] });
mkRecipe("header/01-render", { evidence: ["- legacy/src/Header.jsx:40"] });
spec4("loyalty/01-see-points", "header/01-render, header/99-missing");
r = node(["scripts/check-card.mjs", "CARD-4", "--intake"], proj);
check("intake flags a keeps recipe that doesn't exist", r.status === 1 && /header\/99-missing does not exist/.test(r.stdout), r.stdout);
spec4("loyalty/01-see-points", "header/01-render");
check("intake passes with recipes and keeps", node(["scripts/check-card.mjs", "CARD-4", "--intake"], proj).status === 0);
writeFileSync(join(c4, "plan.md"), "## Phases\n- understand: x\n- spec: recipes\n- implement: x\n- verify: x\n");
writeFileSync(join(c4, "claims.md"), "```claims\nsrc/loyalty/**\nflows/loyalty/**\n```\n");
writeFileSync(join(c4, "tasks.md"), "| # | Phase | Task | Done check | Status |\n|---|---|---|---|---|\n| 1 | implement | Points badge | node scripts/prove.mjs loyalty/01-see-points | todo |\n");
r = node(["scripts/check-card.mjs", "CARD-4"], proj);
check("keeps require the lock-behavior phase", r.status === 1 && /requires phase 'lock-behavior'/.test(r.stdout), r.stdout);
check("keeps must be confirmed before planning on them", /keeps header\/01-render is still draft/.test(r.stdout), r.stdout);
r = node(["scripts/check-card.mjs", "CARD-4", "--done"], proj);
check("done requires every recipe and keeps locked", r.status === 1 && /loyalty\/01-see-points is 'draft', not locked/.test(r.stdout) && /header\/01-render is 'draft', not locked/.test(r.stdout), r.stdout);

rmSync(proj, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
