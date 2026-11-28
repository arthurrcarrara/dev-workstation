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
r = node(["scripts/new-card.mjs", "CARD-2", "--type", "new", "--title", "Wishlist"], proj);
const spec2 = existsSync(join(proj, "cards", "CARD-2", "spec.md")) ? readFileSync(join(proj, "cards", "CARD-2", "spec.md"), "utf8") : "";
check("new-card scaffolds with type and title", r.status === 0 && /type: new/.test(spec2) && /CARD-2: Wishlist/.test(spec2), r.stdout + r.stderr);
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
check("report renders a table", /\| CARD-2 \| new \| done/.test(r.stdout), r.stdout);

rmSync(proj, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
