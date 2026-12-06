#!/usr/bin/env node
// End-to-end tests against a real project with the workstation installed.
//   node tests/test-workstation.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const WS = join(fileURLToPath(import.meta.url), "..", "..");
const tmp = mkdtempSync(join(tmpdir(), "ws-e2e-"));
const P = join(tmp, "project");
const OTHER = join(tmp, "other-repo");
let failed = 0;
const check = (desc, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${desc}${ok ? "" : "  " + String(detail).slice(0, 600)}`);
};
const sh = (cmd, a, cwd = P) => spawnSync(cmd, a, { cwd, encoding: "utf8" });
// The test's own commits get a throwaway identity, so they work on a machine with no git user
// (CI). The workstation's scripts are not given one: their own fallback stays under test.
const git = (a, cwd = P) => sh("git", a[0] === "commit" ? ["-c", "user.name=t", "-c", "user.email=t@t", ...a] : a, cwd);
const bin = (script, a = [], cwd = P) => sh("node", [join(P, ".workstation", "bin", `${script}.mjs`), ...a], cwd);
const hook = (name, tool, toolInput, cwd = P) =>
  spawnSync("node", [join(P, ".workstation", "hooks", name)], {
    input: JSON.stringify({ session_id: "t", cwd, tool_name: tool, tool_input: toolInput }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: P },
    encoding: "utf8",
  }).status;
const write = (path, content = "x") => hook("boundary-guard.mjs", "Write", { file_path: path, content });
const edit = (path, old_string, new_string) => hook("boundary-guard.mjs", "Edit", { file_path: path, old_string, new_string });
const bash = (command, cwd = P) => hook("bash-guard.mjs", "Bash", { command }, cwd);
const expect = (desc, want, got) => check(desc, got === want, `(expected ${want}, got ${got})`);
const W = (...p) => join(P, ".workstation", ...p);

// ---------- a project with history, and another repo ----------
for (const d of [P, OTHER]) {
  mkdirSync(d);
  git(["init", "-q", "-b", "main"], d);
  git(["config", "user.email", "t@t"], d);
  git(["config", "user.name", "t"], d);
}
mkdirSync(join(P, "src", "header"), { recursive: true });
mkdirSync(join(P, ".claude"));
writeFileSync(join(P, "src", "header", "Header.jsx"), "export const Header = () => null;\n");
writeFileSync(join(P, ".claude", "settings.json"), JSON.stringify({ model: "sonnet" }));
git(["add", "-A"]);
git(["commit", "-q", "-m", "init"]);
git(["tag", "v1.4.0"]);

// ---------- install ----------
let r = sh("node", [join(WS, "install.mjs"), P], WS);
check("install succeeds", r.status === 0, r.stdout + r.stderr);
check("nothing is visible to the project's git", git(["status", "--porcelain"]).stdout.trim() === "", git(["status", "--porcelain"]).stdout);
check("project's tracked .claude/settings.json untouched", JSON.parse(readFileSync(join(P, ".claude", "settings.json"), "utf8")).model === "sonnet" && !JSON.parse(readFileSync(join(P, ".claude", "settings.json"), "utf8")).hooks);
check("hooks are in settings.local.json", JSON.parse(readFileSync(join(P, ".claude", "settings.local.json"), "utf8")).hooks.PreToolUse.length === 3);
check("knowledge repo exists on main with a first commit", git(["symbolic-ref", "--short", "HEAD"], W()).stdout.trim() === "main" && git(["log", "--oneline"], W()).stdout.trim().length > 0);
check("harness copies are not knowledge", !git(["ls-files"], W()).stdout.includes("bin/") && git(["ls-files"], W()).stdout.includes("policy.json"));
writeFileSync(W("config.json"), JSON.stringify({ profile: "generic", sensors: { test: "exit 0" }, proof: { e2e: "node {file}" } }));
git(["commit", "-qam", "config"], W());
r = sh("node", [join(WS, "install.mjs"), P], WS);
check("re-install keeps the project's config", JSON.parse(readFileSync(W("config.json"), "utf8")).proof.e2e === "node {file}");
check("re-install doesn't duplicate hooks", JSON.parse(readFileSync(join(P, ".claude", "settings.local.json"), "utf8")).hooks.PreToolUse.length === 3);
check("re-install keeps the project invisible", git(["status", "--porcelain"]).stdout.trim() === "");

// ---------- before any card: main checkout is on main (protected) ----------
expect("code write on main is blocked", 2, write(join(P, "src", "header", "Header.jsx")));
expect("shell write on main is blocked", 2, bash("echo x > src/header/Header.jsx"));
expect("commit on main is blocked", 2, bash("git commit -m x"));
expect("reading is fine", 0, bash("git status && git log --oneline -3 && cat src/header/Header.jsx"));
expect("harness: hooks can't be edited", 2, write(W("hooks", "lib.mjs")));
expect("harness: policy can't be edited", 2, write(W("policy.json")));
expect("harness: local settings can't be edited", 2, write(join(P, ".claude", "settings.local.json")));
expect("harness: skills can't be edited", 2, write(join(P, ".claude", "skills", "work-card", "SKILL.md")));
expect("harness: project git internals", 2, write(join(P, ".git", "config")));
expect("harness: knowledge git internals", 2, write(W(".git", "config")));
expect("INDEX.md is generated", 2, write(W("INDEX.md")));
expect("session can open a decision", 0, write(W("knowledge", "decisions", "open", "DEC-001.md")));
expect("only doc-sync edits the brief", 2, write(W("knowledge", "brief.md")));
expect("a plain session can't write business rules", 2, write(W("knowledge", "rules", "billing.md")));
bin("set-role", ["rule-extractor"]);
expect("rule-extractor writes business rules", 0, write(W("knowledge", "rules", "billing.md")));
bin("set-role", ["session"]);
expect("another repository is off limits", 2, write(join(OTHER, "x.js")));
expect("the session can't create files in a card's folder", 2, write(W("cards", "CARD-1", "review-page.html")));
// Claude Code's memory for THIS project is the one place outside the project agents may write.
const HOME = join(tmp, "home");
const memHook = (path) => spawnSync("node", [join(P, ".workstation", "hooks", "boundary-guard.mjs")], {
  input: JSON.stringify({ session_id: "m", cwd: P, tool_name: "Write", tool_input: { file_path: path, content: "x" } }),
  env: { ...process.env, CLAUDE_PROJECT_DIR: P, HOME }, encoding: "utf8",
}).status;
const mineKey = P.replace(/[^a-zA-Z0-9]/g, "-");
expect("Claude may write its memory for this project", 0, memHook(join(HOME, ".claude", "projects", mineKey, "memory", "MEMORY.md")));
expect("but not another project's memory", 2, memHook(join(HOME, ".claude", "projects", "-somewhere-else", "memory", "MEMORY.md")));
expect("nor Claude's own settings", 2, memHook(join(HOME, ".claude", "settings.json")));
expect("nor other files in this project's Claude folder", 2, memHook(join(HOME, ".claude", "projects", mineKey, "session.jsonl")));
{
  const pad = (dir) => join(tmpdir(), "claude-1000", dir, "1c66f03b", "scratchpad", "plan", "page.html");
  expect("Claude's scratchpad for this project is writable", 0, memHook(pad(mineKey)));
  expect("but not another project's scratchpad", 2, memHook(pad("-somewhere-else")));
  expect("nor elsewhere in Claude's temp folder", 2, memHook(join(tmpdir(), "claude-1000", mineKey, "1c66f03b", "notes.txt")));
}
expect("scratch outside any repo is fine (shell)", 0, bash(`echo x > ${join(tmp, "scratch.txt")}`));

// ---------- starting a card on YOUR branch ----------
r = bin("start-card", ["--branch", "feature/loyalty", "--type", "new"]);
check("start-card requires the branch to exist (you create it)", r.status === 1 && /Create it yourself/.test(r.stderr), r.stderr);
r = bin("start-card", ["--branch", "main", "--type", "new"]);
check("start-card refuses a protected branch", r.status === 1, r.stderr);
git(["branch", "feature/loyalty", "v1.4.0"]);
r = bin("start-card", ["--branch", "feature/loyalty", "--type", "new", "--title", "Loyalty points"]);
const WT = join(P, ".worktrees", "feature-loyalty");
check("start-card picks up your branch in a worktree", r.status === 0 && existsSync(WT) && git(["symbolic-ref", "--short", "HEAD"], WT).stdout.trim() === "feature/loyalty", r.stdout + r.stderr);
check("card id assigned automatically", existsSync(W("cards", "CARD-1", "spec.md")));
check("card is bound to your branch", /^branch: feature\/loyalty$/m.test(readFileSync(W("cards", "CARD-1", "spec.md"), "utf8")));
check("knowledge repo is on the same-named branch", git(["symbolic-ref", "--short", "HEAD"], W()).stdout.trim() === "feature/loyalty");
check("role is the card", readFileSync(W("state", "role"), "utf8").trim() === "card:CARD-1");
check("project and worktree still clean", git(["status", "--porcelain"]).stdout.trim() === "" && git(["status", "--porcelain"], WT).stdout.trim() === "");
r = bin("start-card", ["--branch", "feature/loyalty", "--type", "new"]);
check("one active card at a time", r.status === 1 && /is active/.test(r.stderr), r.stderr);

// ---------- writing as the card ----------
expect("card edits its own folder", 0, write(W("cards", "CARD-1", "plan.md")));
expect("card can't edit another card", 2, write(W("cards", "CARD-2", "plan.md")));
expect("card log only via scripts", 2, write(W("cards", "CARD-1", "log.jsonl")));
expect("code in the main checkout (on main) is blocked", 2, write(join(P, "src", "header", "Header.jsx")));
expect("unclaimed code in its worktree is blocked", 2, write(join(WT, "src", "loyalty", "Points.jsx")));
writeFileSync(W("cards", "CARD-1", "claims.md"), "```claims\nsrc/loyalty/**\ne2e/loyalty/**\n```\n");
expect("claimed code in its worktree is allowed", 0, write(join(WT, "src", "loyalty", "Points.jsx")));
expect("claimed code via shell in its worktree is allowed", 0, bash(`echo x > ${join(WT, "src", "loyalty", "x.js")}`));
expect("relative shell write from the worktree is judged there", 0, bash("echo x > src/loyalty/y.js", WT));
expect("existing code outside claims stays untouched", 2, write(join(WT, "src", "header", "Header.jsx")));
expect("card creates an ADR", 0, write(W("knowledge", "decisions", "adr", "ADR-001.md")));
expect("card creates debt", 0, write(W("knowledge", "debt", "DEBT-001.md")));
expect("card records business rules", 0, write(W("knowledge", "rules", "billing.md")));
writeFileSync(W("knowledge", "debt", "DEBT-001.md"), "x");
expect("card updates existing debt on its own branch", 0, edit(W("knowledge", "debt", "DEBT-001.md"), "x", "y"));
expect("card commits code on its branch", 0, bash("git commit -m x", WT));
expect("card commits knowledge on its mirrored branch", 0, bash(`git -C ${W()} commit -m x`));
// Quoted text and heredoc bodies are never shell syntax.
expect("commit message with <noreply@...> is not a redirect", 0, bash('git commit -m "CARD-1: x" -m "Co-Authored-By: Claude <noreply@anthropic.com>"', WT));
expect("> inside quotes is not a redirect", 0, bash('echo "a > .workstation/policy.json"', WT));
expect("script names inside quotes aren't commands", 0, bash('git commit -m "ran set-role.mjs doc-sync and reset-guard.mjs"', WT));
expect("heredoc body is not parsed as commands", 0, bash(`cat > ${join(tmp, "notes.txt")} <<'EOF'\nline > .workstation/policy.json\nrm .workstation/policy.json\nEOF`, WT));
expect("a quoted redirect target is still checked", 2, bash('echo x > "src/header/Header.jsx"', WT));
expect("a heredoc into a protected file is still blocked", 2, bash(`cat > ${W("policy.json")} <<EOF\n{}\nEOF`, WT));
expect("card updates the brief on its own branch", 0, write(W("knowledge", "brief.md")));
expect("card updates architecture on its own branch", 0, write(W("knowledge", "architecture", "overview.md")));
expect("card can't push", 2, bash("git push origin feature/loyalty", WT));
expect("card can't open PRs", 2, bash("gh pr create --title x --body y"));
expect("gh reads are fine", 0, bash("gh pr list && gh api repos/o/r"));
expect("card can't switch roles", 2, bash("node .workstation/bin/set-role.mjs doc-sync"));
expect("card may return to session", 0, bash("node .workstation/bin/set-role.mjs session"));
bin("set-role", ["rule-extractor"]);
expect("any role may return to session", 0, bash("node .workstation/bin/set-role.mjs session"));
expect("but not take another role", 2, bash("node .workstation/bin/set-role.mjs doc-sync"));
bin("set-role", ["card", "CARD-1"]);
expect("agents can't reset the loop guard", 2, bash("node .workstation/bin/reset-guard.mjs"));
expect("agents can't merge knowledge", 2, bash("node .workstation/bin/merge-knowledge.mjs feature/loyalty"));
expect("no --no-verify", 2, bash("git commit --no-verify -m x", WT));
expect("no git config changes", 2, bash("git config core.hooksPath /dev/null"));
expect("no hooksPath override", 2, bash("git -c core.hooksPath=/dev/null commit -m x", WT));
expect("no git clean", 2, bash("git clean -fdx", WT));
expect("no remote changes", 2, bash("git remote add x https://e.com/x.git"));

// A card is bound to its branch: another work branch is not its own.
git(["branch", "feature/other", "v1.4.0"]);
git(["worktree", "add", "-q", join(P, ".worktrees", "feature-other"), "feature/other"]);
expect("card can't write in another feature's checkout", 2, write(join(P, ".worktrees", "feature-other", "src", "loyalty", "z.js")));
expect("card can't commit in another feature's checkout", 2, bash("git commit -m x", join(P, ".worktrees", "feature-other")));

// ---------- recipes ----------
const recipe = (id, { status = "draft", evidence = "- src/header/Header.jsx:1", proof = "null", open = "[]", when = ["- Click the points badge"], actor = "user", surface = "ui", then = "- Points total is shown" } = {}) => {
  const [flow, file] = id.split("/");
  mkdirSync(W("flows", flow), { recursive: true });
  writeFileSync(W("flows", flow, `${file}.recipe.md`), [
    "---", `id: ${id}`, `flow: ${flow}`, `step: ${file.slice(0, 2)}`, "kind: happy", `actor: ${actor}`, `surface: ${surface}`, `status: ${status}`, "rules: []", "components: []",
    "proofLevel: e2e", `proof: ${proof}`, `open: ${open}`, "confirmedBy: null", "---", `# ${file}`, "", "## Given", "- Logged in", "",
    "## When", ...when, "", "## Then", then, "", "## Evidence", evidence, "",
  ].join("\n"));
};
recipe("header/01-render");
expect("agent can't confirm a recipe by hand", 2, edit(W("flows", "header", "01-render.recipe.md"), "status: draft", "status: confirmed"));
expect("recipes can't be edited via shell", 2, bash(`sed -i 's/draft/locked/' ${W("flows", "header", "01-render.recipe.md")}`));
recipe("header/02-two", { when: ["- Click", "- Click again"] });
r = bin("check-recipes");
check("check-recipes rejects two Whens", r.status === 1 && /exactly one trigger/.test(r.stdout), r.stdout);
rmSync(W("flows", "header", "02-two.recipe.md"));
recipe("invoice-api/01-create", { actor: "client", surface: "api", when: ["- POST /invoices with a valid body"], then: "- Responds 201 with the invoice id", evidence: "- src/api/invoices.js:20" });
recipe("nightly-sync/01-run", { actor: "schedule", surface: "job", when: ["- The 02:00 sync job runs"], then: "- Changed records are exported to the warehouse", evidence: "- jobs/sync.js:5" });
r = bin("check-recipes");
check("API and job recipes are valid recipes", r.status === 0 && /3 recipes/.test(r.stdout), r.stdout);
recipe("nightly-sync/02-bad", { actor: "robot", surface: "fax" });
r = bin("check-recipes");
check("unknown actor and surface are rejected", r.status === 1 && /actor must be one of/.test(r.stdout) && /surface must be one of/.test(r.stdout), r.stdout);
rmSync(W("flows", "nightly-sync", "02-bad.recipe.md"));
r = bin("confirm-recipe", ["header/01-render", "--by", "recipe-reviewer"]);
check("confirm-recipe promotes a valid draft", r.status === 0 && /status: confirmed/.test(readFileSync(W("flows", "header", "01-render.recipe.md"), "utf8")), r.stdout + r.stderr);
check("FLOW.md generated", existsSync(W("flows", "header", "FLOW.md")));

// Proof tests are code: they live in the card's worktree.
const rf = W("flows", "header", "01-render.recipe.md");
writeFileSync(rf, readFileSync(rf, "utf8").replace("proof: null", "proof: e2e/loyalty/header-01.mjs"));
mkdirSync(join(WT, "e2e", "loyalty"), { recursive: true });
writeFileSync(join(WT, "e2e", "loyalty", "header-01.mjs"), "process.exit(1)");
bin("set-role", ["card", "CARD-1"]);
r = bin("prove", ["header/01-render", "--expect-fail"]);
check("prove runs in the card's worktree (test-first: fails)", r.status === 0 && /fails as expected/.test(r.stdout) && r.stdout.includes(WT), r.stdout + r.stderr);
writeFileSync(join(WT, "e2e", "loyalty", "header-01.mjs"), "process.exit(0)");
r = bin("prove", ["header/01-render"]);
check("passing proof locks the recipe", r.status === 0 && /status: locked/.test(readFileSync(rf, "utf8")), r.stdout + r.stderr);
expect("locked recipe can't be edited", 2, edit(rf, "- Points total is shown", "- Nothing"));
expect("explicit unlock (new card) is allowed", 0, edit(rf, "status: locked", "status: draft"));
check("check-recipes verifies the proof exists in the card checkout", bin("check-recipes").status === 0);

// Rules lock when they're confirmed and every recipe citing them is proven.
{
  const rules = W("knowledge", "rules", "loyalty.md"), inv = W("flows", "invoice-api", "01-create.recipe.md");
  const rfSrc = readFileSync(rf, "utf8"), invSrc = readFileSync(inv, "utf8");
  const row = (id, st) => `| ${id} | Rule ${id} | spec: CARD-1 | ${st} | — |`;
  writeFileSync(rules, ["# Business rules: loyalty", "", "| ID | Rule | Source | Status | Proven by |", "|---|---|---|---|---|",
    row("R-LOY-001", "confirmed"), row("R-LOY-002", "draft"), row("R-LOY-003", "confirmed"), row("R-LOY-004", "confirmed"), row("R-LOY-005", "confirmed"), row("R-LOY-006", "superseded"), ""].join("\n"));
  writeFileSync(rf, rfSrc.replace("rules: []", "rules: [R-LOY-001, R-LOY-002, R-LOY-003]"));
  writeFileSync(inv, invSrc.replace("rules: []", "rules: [R-LOY-003]"));
  const status = () => Object.fromEntries(readFileSync(rules, "utf8").split("\n").filter((l) => l.startsWith("| R-")).map((l) => l.split("|").map((c) => c.trim())).map((c) => [c[1], [c[4], c[5]]]));
  r = bin("lock-rules", ["--check"]);
  check("lock-rules --check lists confirmed rules whose recipes are all proven, and changes nothing", r.status === 0 && /R-LOY-001: can be locked/.test(r.stdout) && !/R-LOY-00[2-6]/.test(r.stdout) && status()["R-LOY-001"][0] === "confirmed", r.stdout);
  r = bin("lock-rules");
  const st = status();
  check("lock-rules locks them and records what proves them", st["R-LOY-001"].join(" ") === "locked header/01-render", JSON.stringify(st));
  check("a draft rule doesn't lock on a passing test; a rule with an unproven recipe or no recipe doesn't either", st["R-LOY-002"][0] === "draft" && st["R-LOY-003"][0] === "confirmed" && st["R-LOY-004"][0] === "confirmed" && st["R-LOY-006"][0] === "superseded", JSON.stringify(st));
  writeFileSync(rf, readFileSync(rf, "utf8").replace("rules: [R-LOY-001, R-LOY-002, R-LOY-003]", "rules: [R-LOY-001, 005]"));
  r = bin("prove", ["header/01-render"]);
  check("prove locks the confirmed rules the recipe cites (by full id or number)", r.status === 0 && /R-LOY-005: locked/.test(r.stdout) && status()["R-LOY-005"][0] === "locked" && status()["R-LOY-004"][0] === "confirmed", r.stdout + r.stderr);
  writeFileSync(rf, rfSrc); writeFileSync(inv, invSrc); rmSync(rules);
}

// ---------- card checks ----------
const spec = W("cards", "CARD-1", "spec.md");
writeFileSync(spec, readFileSync(spec, "utf8").replace("- [ ] ...", "- [ ] Points shown in the header").replace("recipes: []", "recipes: [loyalty/01-points]").replace("keeps: []", "keeps: [header/01-render]"));
r = bin("check-card", ["CARD-1", "--intake"]);
check("intake flags a missing recipe", r.status === 1 && /loyalty\/01-points does not exist/.test(r.stdout), r.stdout);
recipe("loyalty/01-points", { evidence: "- .workstation/cards/CARD-1/spec.md" });
check("intake passes with recipes and keeps", bin("check-card", ["CARD-1", "--intake"]).status === 0);
writeFileSync(W("cards", "CARD-1", "plan.md"), "## Phases\n- understand: x\n- spec: x\n- implement: x\n- verify: x\n");
writeFileSync(W("cards", "CARD-1", "tasks.md"), "| # | Phase | Task | Done check | Status |\n|---|---|---|---|---|\n| 1 | implement | Badge | node .workstation/bin/run-sensors.mjs | todo |\n");
r = bin("check-card", ["CARD-1"]);
check("keeps force lock-behavior", r.status === 1 && /requires phase 'lock-behavior'/.test(r.stdout), r.stdout);
r = bin("check-card", ["CARD-1", "--done"]);
check("done requires everything locked and tasks done", r.status === 1 && /not locked/.test(r.stdout) && /not done/.test(r.stdout), r.stdout);
r = bin("run-sensors");
check("sensors run in the card's worktree", r.status === 0 && r.stdout.includes(WT), r.stdout);
// Tools from the checkout's virtualenv resolve without editing config.json.
mkdirSync(join(WT, ".venv", "bin"), { recursive: true });
writeFileSync(join(WT, ".venv", "bin", "ws-fake-tool"), "#!/bin/sh\necho fake-tool-ran\n", { mode: 0o755 });
{
  const cfgPath = W("config.json"), before = readFileSync(cfgPath, "utf8");
  const c = JSON.parse(before); c.sensors = { test: "ws-fake-tool" }; writeFileSync(cfgPath, JSON.stringify(c));
  r = bin("run-sensors");
  check("sensors find tools in the checkout's .venv/bin", r.status === 0 && /fake-tool-ran/.test(r.stdout + r.stderr) && /tools from \.venv\/bin/.test(r.stdout), r.stdout + r.stderr);
  writeFileSync(cfgPath, before);
}
rmSync(join(WT, ".venv"), { recursive: true, force: true });

// ---------- metrics ----------
bin("card-log", ["CARD-1", "review", "mustFix=1", "round=1"]);
bin("card-log", ["CARD-1", "human-intervention", "reason=claim"]);
r = bin("card-report", ["--json"]);
const row = JSON.parse(r.stdout).find((x) => x.id === "CARD-1");
check("card report counts events", row && row.reviewRounds === 1 && row.mustFix === 1 && row.interventions === 1, r.stdout);

// ---------- console ----------
writeFileSync(W("knowledge", "decisions", "open", "DEC-002-delimiter.md"), "# DEC-002: CSV delimiter\n\n- **Status:** open\n\n## Question\nComma or </script><script>alert(1)</script>?\n\n## Options\n1. **A:** Comma (spreadsheet default)\n2. **B:** Semicolon\n");
r = bin("gen-console");
const con = existsSync(W("state", "console.html")) ? readFileSync(W("state", "console.html"), "utf8") : "";
const conData = (html) => { try { return JSON.parse(html.match(/<script type="application\/json" id="ws-data">([\s\S]*?)<\/script>/)[1]); } catch { return null; } };
const cd = conData(con) || {};
if (process.env.WS_CONSOLE_COPY) writeFileSync(process.env.WS_CONSOLE_COPY, con); // for eyeballing the UI
check("console is generated in state/ (never committed)", r.status === 0 && con.startsWith("<!DOCTYPE html>") && !git(["status", "--porcelain"], W()).stdout.includes("console.html"), r.stderr);
check("console is one offline file: its styles and script are inlined", !/<(script|link)[^>]+(src|href)=/.test(con) && /<style>[\s\S]+\.tabs/.test(con) && con.includes('"Rules & recipes"'));
check("console script parses", (() => { try { new vm.Script(con.match(/<script>([\s\S]*)<\/script>/)[1]); return true; } catch (e) { return false; } })());
check("console data shows the active card", cd.activeId === "CARD-1" && (cd.cards || []).some((c) => c.id === "CARD-1" && c.branch === "feature/loyalty"));
check("console asks for the open decision with an answer form", (cd.openDecs || []).some((d) => d.id === "DEC-002") && (cd.steps || []).some((s) => s.decision === "DEC-002"));
check("console offers the decision's options as choices", JSON.stringify((cd.openDecs || []).find((d) => d.id === "DEC-002")?.options) === JSON.stringify([{ key: "A", text: "Comma (spreadsheet default)" }, { key: "B", text: "Semicolon" }]));
check("console embeds its font so it looks the same offline on any machine", /@font-face\{font-family:"Inter"[^}]*base64/.test(con));
check("console lists recipes with status, actor and surface", (cd.recipes || []).some((x) => x.id === "invoice-api/01-create" && x.surface === "api" && x.actor === "client" && !!x.status) && (cd.recipes || []).some((x) => x.status === "locked"));
{ // the trace map: each recipe brings its steps, and its proof is looked for where the code lives
  const hd = (cd.recipes || []).find((x) => x.id === "header/01-render") || {}, inv = (cd.recipes || []).find((x) => x.id === "invoice-api/01-create") || {};
  check("console gives each recipe its Given/When/Then and finds its proof in the card's checkout", hd.proofFound === true && hd.given?.[0] === "Logged in" && hd.when?.[0] === "Click the points badge" && hd.then?.[0] === "Points total is shown" && inv.proofFound === false && inv.then?.[0] === "Responds 201 with the invoice id", JSON.stringify([hd, inv]));
  check("console has the trace map tab", con.includes('["trace", "Trace map"]') && con.includes("function viewTrace"));
}
check("console carries rules, metrics, settings and boundaries", Array.isArray(cd.rules) && (cd.metrics || []).some((m) => m.id === "CARD-1") && cd.settings && /Workstation index and write boundaries/.test(cd.settings.indexHtml));
check("console reports the installed workstation version", cd.version && typeof cd.version.commit === "string");
{ // an open tab reloads itself when an install changes the page's code
  const uiFile = W("bin", "console-ui.css"), before = readFileSync(uiFile, "utf8");
  writeFileSync(uiFile, before + "\n/* new install */\n");
  const after = JSON.parse(bin("gen-console", ["--json"]).stdout || "{}").uiHash;
  writeFileSync(uiFile, before);
  check("console data carries a hash of the page's code, which changes when the code does", /^[0-9a-f]{12}$/.test(cd.uiHash || "") && after && after !== cd.uiHash && JSON.parse(bin("gen-console", ["--json"]).stdout).uiHash === cd.uiHash, `${cd.uiHash} ${after}`);
}
check("console escapes content", !con.includes("<script>alert") && con.split("</script>").length === 3 && /alert\(1\)/.test(JSON.stringify(cd.openDecs)));

{ // the console's own diagram drawer, as the page runs it
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(join(WS, "harness", "workstation", "bin", "console-diagrams.js"), "utf8"), sandbox);
  const draw = (src) => { try { return sandbox.window.WSDiagram.render(src); } catch (e) { return "ERROR " + e.message; } };
  const semi = draw("flowchart TD\n  A[check key set; detect conflicts] --> B[match; count orphans]");
  check("diagram labels may contain ; (it only separates statements outside labels)", semi.startsWith("<svg") && semi.includes("conflicts") && semi.includes("orphans"), semi.slice(0, 200));
  check("diagram labels may contain &, and A --> B & C still fans out", draw("flowchart LR\n  A[x & y] --> B & C").includes("x &amp; y"));
  check("; still separates statements on one line", draw("flowchart LR\n  A-->B; B-->C").startsWith("<svg"));
}

// ---------- interactive console: serve.mjs, the inbox hook and their guards ----------
{
  const { spawn } = await import("node:child_process");
  const port = 47000 + Math.floor(Math.random() * 900);
  const srv = spawn("node", [W("bin", "serve.mjs"), "--port", String(port)], { cwd: P, env: { ...process.env, WS_PORT: "" } });
  let printed = "";
  const link = await new Promise((ok) => { srv.stdout.on("data", (b) => { printed += b; const m = printed.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[\w-]+/); if (m) ok(m[0]); }); setTimeout(() => ok(null), 8000); });
  check("serve.mjs prints a 127.0.0.1 link with a secret", !!link, printed);
  const base = link ? link.split("/?")[0] : `http://127.0.0.1:${port}`;
  const req = (path, opts = {}) => fetch(base + path, { redirect: "manual", ...opts }).catch((e) => ({ status: 0, text: async () => String(e), json: async () => ({}), headers: new Headers() }));
  check("the console refuses visitors without the secret", (await req("/")).status === 403);
  check("a wrong secret is refused", (await req("/?t=nope")).status === 403);
  const login = await req(link.slice(base.length));
  const cookieHdr = (login.headers.get("set-cookie") || "").split(";")[0];
  check("the right link sets a strict, http-only cookie", login.status === 303 && /HttpOnly/.test(login.headers.get("set-cookie") || "") && /SameSite=Strict/.test(login.headers.get("set-cookie") || ""));
  const page = await req("/", { headers: { cookie: cookieHdr } });
  const pageHtml = await page.text(); if (process.env.WS_DUMP) writeFileSync(process.env.WS_DUMP, pageHtml);
  check("the live console is served with live mode on", page.status === 200 && conData(pageHtml)?.serve === true, page.status + " " + pageHtml.slice(0, 300));
  const post = (body, headers = {}) => req("/api/action", { method: "POST", headers: { cookie: cookieHdr, "Content-Type": "application/json", "X-Workstation": "1", ...headers }, body: JSON.stringify(body) });
  check("actions need the console's own header", (await post({ type: "message", text: "hi" }, { "X-Workstation": "" })).status === 403);
  check("actions from another origin are refused", (await post({ type: "message", text: "hi" }, { Origin: "http://evil.example" })).status === 403);
  const rebind = await new Promise((ok) => { const r2 = (require_ => null); import("node:http").then(({ request }) => { const q = request({ host: "127.0.0.1", port: Number(base.split(":").pop()), path: "/data", headers: { Host: "evil.example", cookie: cookieHdr } }, (res) => ok(res.statusCode)); q.on("error", () => ok(0)); q.end(); }); });
  check("a foreign Host header is refused (DNS rebinding)", rebind === 421);
  check("unknown actions are refused", (await post({ type: "push" })).status === 400);
  let res = await post({ type: "review", kind: "spec", id: "CARD-1", verdict: "approve", label: "the spec for CARD-1" });
  check("approving a spec in the console records a review", res.status === 200 && existsSync(W("reviews", "spec", "CARD-1.jsonl")) && /"verdict":"approve"/.test(readFileSync(W("reviews", "spec", "CARD-1.jsonl"), "utf8")));
  res = await post({ type: "review", kind: "diagram", id: "#docs/brief#diagram-1", verdict: "changes", note: "Show the retry path", label: "diagram 1 in Brief" });
  check("requesting changes on a diagram records it", res.status === 200 && existsSync(W("reviews", "diagram")));
  check("changes need a note", (await post({ type: "review", kind: "spec", id: "CARD-1", verdict: "changes" })).status === 400);
  res = await post({ type: "answer-decision", id: "DEC-002", answer: "A, because spreadsheets" });
  check("answering a decision queues it for the session", res.status === 200);
  check("answering a decision that isn't open is refused", (await post({ type: "answer-decision", id: "DEC-999", answer: "x" })).status === 400);
  const data = await (await req("/data", { headers: { cookie: cookieHdr } })).json();
  check("the console data shows reviews and the waiting inbox", data.reviews?.["spec:CARD-1"]?.length === 1 && data.inbox.filter((i) => i.status === "pending").length === 3);
  const inbox = (event) => spawnSync("node", [W("hooks", "inbox.mjs")], { input: JSON.stringify({ hook_event_name: event, session_id: "t", cwd: P }), env: { ...process.env, CLAUDE_PROJECT_DIR: P }, encoding: "utf8" });
  let h = inbox("Stop");
  let hj = {}; try { hj = JSON.parse(h.stdout); } catch {}
  check("when Claude stops, the inbox hook hands it the console's messages", hj.decision === "block" && /I approved the spec for CARD-1/.test(hj.reason) && /Decision DEC-002: A, because spreadsheets/.test(hj.reason) && /Please change diagram 1 in Brief: Show the retry path/.test(hj.reason), h.stdout + h.stderr);
  h = inbox("Stop");
  check("delivered messages aren't delivered twice (no stop loop)", h.status === 0 && h.stdout === "");
  await post({ type: "message", text: "Use the existing logger" });
  h = inbox("UserPromptSubmit");
  check("with your next message, pending items are added to its context", /Use the existing logger/.test(JSON.parse(h.stdout || "{}").hookSpecificOutput?.additionalContext || ""), h.stdout);
  check("subagents don't take the human's messages", (await post({ type: "message", text: "later" })).status === 200 && inbox("SubagentStop").stdout === "" && JSON.parse(readFileSync(W("state", "inbox.jsonl"), "utf8").trim().split("\n").pop()).status === "pending");
  const pendingId = JSON.parse(readFileSync(W("state", "inbox.jsonl"), "utf8").trim().split("\n").pop()).id;
  check("a waiting message can be withdrawn", (await post({ type: "cancel-inbox", id: pendingId })).status === 200 && !readFileSync(W("state", "inbox.jsonl"), "utf8").includes(pendingId));
  res = await post({ type: "approve-plan", card: "CARD-1" });
  check("approving the plan logs plan-approved for the card", res.status === 200 && /plan-approved/.test(readFileSync(W("cards", "CARD-1", "log.jsonl"), "utf8")));
  { // approving a draft rule whose recipes are proven confirms and locks it; a constraint keeps its status
    const rules = W("knowledge", "rules", "loyalty.md"), rfSrc = readFileSync(rf, "utf8");
    writeFileSync(rules, ["| ID | Rule | Source | Status | Proven by |", "|---|---|---|---|---|", "| R-LOY-007 | Points show | spec: CARD-1 | draft | — |", "| R-LOY-008 | No new service | spec: CARD-1 | constraint | — |", ""].join("\n"));
    writeFileSync(rf, rfSrc.replace(/^rules: .*$/m, "rules: [R-LOY-007]"));
    res = await post({ type: "review", kind: "rule", id: "R-LOY-007", verdict: "approve", label: "rule R-LOY-007" });
    const j = await res.json();
    await post({ type: "review", kind: "rule", id: "R-LOY-008", verdict: "approve", label: "rule R-LOY-008" });
    const txt = readFileSync(rules, "utf8");
    check("approving a proven draft rule in the console confirms and locks it", res.status === 200 && /\| R-LOY-007 \| Points show \| spec: CARD-1 \| locked \| header\/01-render \|/.test(txt) && /locked/.test(j.note), txt + JSON.stringify(j));
    check("approving a constraint rule records it but keeps its status", /\| R-LOY-008 .*\| constraint \|/.test(txt), txt);
    writeFileSync(rf, rfSrc); rmSync(rules);
  }
  srv.kill();
  check("the installer adds the inbox hook for Stop and UserPromptSubmit", (() => { const hk = JSON.parse(readFileSync(join(P, ".claude", "settings.local.json"), "utf8")).hooks; return /inbox\.mjs/.test(JSON.stringify(hk.Stop)) && /inbox\.mjs/.test(JSON.stringify(hk.UserPromptSubmit)); })());
  expect("agents can't start the console server", 2, bash("node .workstation/bin/serve.mjs --port 5000"));
  expect("agents can't call the console API", 2, bash(`curl -X POST http://127.0.0.1:${port}/api/action -d '{}'`));
  expect("agents can't forge reviews", 2, bash(`node -e "import('./.workstation/hooks/lib.mjs').then(m => m.addReview(process.cwd(), {kind:'spec', id:'CARD-1', verdict:'approve'}))"`));
  expect("agents can't write the inbox", 2, bash("echo '{}' >> .workstation/state/inbox.jsonl"));
  expect("agents can't write review files", 2, write(W("reviews", "spec", "CARD-9.jsonl")));
}
rmSync(W("knowledge", "decisions", "open", "DEC-002-delimiter.md"));
expect("agents can't hand-edit the console", 2, write(W("state", "console.html")));
check("/console skill is installed", existsSync(join(P, ".claude", "skills", "console", "SKILL.md")));

// ---------- closing: knowledge merges after the code (human) ----------
git(["add", "-A"], W());
git(["commit", "-qm", "card knowledge"], W());
bin("set-role", ["session"]);
r = bin("merge-knowledge", ["feature/loyalty"]);
check("merge-knowledge brings the card's knowledge into stable main", r.status === 0 && git(["symbolic-ref", "--short", "HEAD"], W()).stdout.trim() === "main" && existsSync(W("cards", "CARD-1", "spec.md")), r.stdout + r.stderr);

// ---------- discover cards write no code ----------
git(["branch", "feature/discover-header", "v1.4.0"]);
r = bin("start-card", ["--branch", "feature/discover-header", "--type", "discover", "--title", "Map the header"]);
check("discover card starts", r.status === 0, r.stderr);
writeFileSync(W("cards", "CARD-2", "claims.md"), "```claims\nsrc/**\n```\n");
expect("discover card can't write code even if claimed", 2, write(join(P, ".worktrees", "feature-discover-header", "src", "header", "Header.jsx")));
expect("discover card writes its knowledge", 0, write(W("cards", "CARD-2", "plan.md")));

// Knowledge saves itself: stages commit it; a discover card merges into stable when done.
r = bin("card-log", ["CARD-2", "stage", "name=explore"]);
check("a stage commits the card's knowledge", /knowledge committed on feature\/discover-header/.test(r.stdout) && git(["status", "--porcelain"], W()).stdout.trim() === "" && /CARD-2: stage explore/.test(git(["log", "-1", "--format=%s"], W()).stdout), r.stdout);
check("start-card committed the card scaffold", git(["log", "--format=%s", "main..feature/discover-header"], W()).stdout.includes("CARD-2: created"));
writeFileSync(W("knowledge", "rules", "sync.md"), "# rules\n");
r = bin("card-log", ["CARD-2", "done"]);
check("a done discover card merges into stable automatically", /merged into stable/.test(r.stdout) && git(["symbolic-ref", "--short", "HEAD"], W()).stdout.trim() === "main" && existsSync(W("knowledge", "rules", "sync.md")), r.stdout + r.stderr);
bin("set-role", ["session"]);
bin("gen-console");
check("console has nothing left to do for a merged discover card", !/CARD-2 \(discover\) is done/.test(JSON.stringify(conData(readFileSync(W("state", "console.html"), "utf8")).steps)));

// With autoMerge off, the console asks you to merge.
git(["branch", "feature/discover-2", "v1.4.0"]);
{ const pol = JSON.parse(readFileSync(W("policy.json"), "utf8")); pol.knowledge = { autoCommit: true, autoMerge: false }; writeFileSync(W("policy.json"), JSON.stringify(pol)); git(["commit", "-qam", "policy"], W()); }
r = bin("start-card", ["--branch", "feature/discover-2", "--type", "discover", "--title", "More"]);
writeFileSync(W("knowledge", "rules", "more.md"), "# more\n");
r = bin("card-log", ["CARD-3", "done"]);
check("autoMerge off: done commits but doesn't merge", /knowledge committed/.test(r.stdout) && !/merged into stable/.test(r.stdout) && git(["symbolic-ref", "--short", "HEAD"], W()).stdout.trim() === "feature/discover-2", r.stdout);
bin("set-role", ["session"]);
bin("gen-console");
check("console tells you to merge a finished discover card's knowledge", /CARD-3 \(discover\) is done: merge its knowledge/.test(JSON.stringify(conData(readFileSync(W("state", "console.html"), "utf8")).steps)));
check("merge-knowledge still works by hand", bin("merge-knowledge", ["feature/discover-2"]).status === 0 && existsSync(W("knowledge", "rules", "more.md")));
check("installer flags an older or customized policy", (() => { const pol = JSON.parse(readFileSync(W("policy.json"), "utf8")); pol.rules[0].description = "custom"; writeFileSync(W("policy.json"), JSON.stringify(pol)); const o = sh("node", [join(WS, "install.mjs"), P], WS).stdout; return /--reset-policy/.test(o); })());
r = sh("node", [join(WS, "install.mjs"), P, "--reset-policy"], WS);
check("policy.json.bak is never committed", !git(["ls-files"], W()).stdout.includes("policy.json.bak") && git(["status", "--porcelain"], W()).stdout.indexOf("policy.json.bak") === -1);
bin("set-role", ["session"]);
expect("outside a card, agents may commit on the knowledge repo's main", 0, bash("git -C .workstation commit -m upgrade"));
expect("but not merge a card's knowledge into it", 2, bash("git -C .workstation merge feature/loyalty"));
expect("nor reset it", 2, bash("git -C .workstation reset --hard HEAD~1"));
expect("the project's own main is still protected", 2, bash("git commit -m x"));
writeFileSync(W("templates", "card", "doc-changes.md"), "old");
mkdirSync(W("profiles", "mine"), { recursive: true }); writeFileSync(W("profiles", "mine", "profile.json"), "{}");
{ const o = sh("node", [join(WS, "install.mjs"), P], WS); check("an upgrade removes templates the harness no longer ships, and keeps your own profiles", !existsSync(W("templates", "card", "doc-changes.md")) && existsSync(W("profiles", "mine", "profile.json")) && existsSync(W("bin", "VERSION.json")) && /stale removed/.test(o.stdout), o.stdout + o.stderr); }
check("an upgrade commits what the installer wrote, so start-card isn't blocked", git(["status", "--porcelain", "--", "policy.json", "INDEX.md"], W()).stdout.trim() === "", git(["status", "--porcelain"], W()).stdout);
check("--reset-policy adopts the default and keeps a backup", r.status === 0 && existsSync(W("policy.json.bak")) && JSON.parse(readFileSync(W("policy.json"), "utf8")).rules[0].description !== "custom", r.stdout + r.stderr);

// ---------- loop guard: real loops trip it, steady work doesn't ----------
const loop = (session, tool, toolInput) =>
  spawnSync("node", [W("hooks", "loop-guard.mjs")], { input: JSON.stringify({ session_id: session, cwd: P, tool_name: tool, tool_input: toolInput }), env: { ...process.env, CLAUDE_PROJECT_DIR: P } }).status;
const specPath = W("cards", "CARD-1", "spec.md");
let codes = Array.from({ length: 12 }, (_, i) => loop("answers", "Edit", { file_path: specPath, old_string: `Q${i}: ?`, new_string: `Q${i}: answer ${i}` }));
check("recording 12 answers into spec.md one by one is not a loop", codes.every((c) => c === 0), codes.join(","));
codes = Array.from({ length: 50 }, (_, i) => loop("doc", "Edit", { file_path: W("knowledge", "rules", "billing.md"), old_string: `r${i}`, new_string: `R${i}` }));
check("50 distinct edits to a knowledge document are not a loop", codes.every((c) => c === 0));
codes = Array.from({ length: 3 }, () => loop("same", "Edit", { file_path: join(WT, "src", "a.js"), old_string: "a", new_string: "b" }));
check("the same edit made 3 times trips the guard", codes[0] === 0 && codes[1] === 0 && codes[2] === 2, codes.join(","));
codes = [["a", "b"], ["b", "a"], ["a", "b"], ["b", "a"]].map(([o, n]) => loop("flip", "Edit", { file_path: join(WT, "src", "a.js"), old_string: o, new_string: n }));
check("undoing and redoing the same change trips the guard", codes.slice(0, 3).every((c) => c === 0) && codes[3] === 2, codes.join(","));
codes = ["v1", "v2", "v1", "v2", "v1"].map((c) => loop("rewrite", "Write", { file_path: join(WT, "src", "b.js"), content: c }));
check("flipping a file between two versions trips the guard", codes.slice(0, 3).every((c) => c === 0) && codes.includes(2), codes.join(","));
codes = Array.from({ length: 6 }, () => loop("stuck", "Bash", { command: "npm test" }));
check("the same command 6 times with no change in between trips the guard", codes.slice(0, 5).every((c) => c === 0) && codes[5] === 2, codes.join(","));
codes = Array.from({ length: 10 }, (_, i) => [loop("tdd", "Edit", { file_path: join(WT, "src", "c.js"), old_string: `x${i}`, new_string: `y${i}` }), loop("tdd", "Bash", { command: "npm test" })]).flat();
check("running tests after every change is not a loop", codes.every((c) => c === 0), codes.join(","));
codes = Array.from({ length: 41 }, (_, i) => loop("thrash", "Edit", { file_path: join(WT, "src", "d.js"), old_string: `p${i}`, new_string: `q${i}` }));
check("more than 40 edits to one code file trips the guard", codes.slice(0, 40).every((c) => c === 0) && codes[40] === 2, codes.at(-1));

// The budget counts tool calls since the last commit, not per session.
{
  const pol = readFileSync(W("policy.json"), "utf8");
  const withGuard = (lg) => { const j = JSON.parse(pol); const { toolCallsMax, toolCallsSinceProgressMax, ...rest } = j.loopGuard; j.loopGuard = { ...rest, ...lg }; writeFileSync(W("policy.json"), JSON.stringify(j)); };
  const run = (session, tool, toolInput) => spawnSync("node", [W("hooks", "loop-guard.mjs")], { input: JSON.stringify({ session_id: session, cwd: P, tool_name: tool, tool_input: toolInput }), env: { ...process.env, CLAUDE_PROJECT_DIR: P } });
  const calls = (session) => JSON.parse(readFileSync(W("state", `loop-${session}.json`), "utf8")).calls;
  withGuard({ toolCallsSinceProgressMax: 5 });
  const r = Array.from({ length: 6 }, (_, i) => run("budget", "Bash", { command: `echo ${i}` }));
  check("tool calls without a commit trip the budget", r.slice(0, 5).every((x) => x.status === 0) && r[5].status === 2 && /without a commit/.test(r[5].stderr), r.map((x) => x.status).join(",") + " " + r[5].stderr);
  const dec = run("budget", "Write", { file_path: W("knowledge", "decisions", "open", "DEC-010.md"), content: "# stuck" }).status;
  const rest = [run("budget", "Bash", { command: "ls" }), run("budget", "Edit", { file_path: join(WT, "src", "e.js"), old_string: "a", new_string: "b" })].map((x) => x.status);
  check("a tripped guard still allows the DEC write and blocks the rest", dec === 0 && rest.every((c) => c === 2), `${dec} ${rest}`);
  check("blocked and escaped calls aren't counted", calls("budget") === 6, calls("budget"));
  git(["branch", "progress-mark"]);
  const after = Array.from({ length: 5 }, (_, i) => run("budget", "Bash", { command: `echo again ${i}` }).status);
  check("a commit on any local branch resets the counters", after.every((c) => c === 0), after.join(","));
  git(["branch", "-D", "progress-mark"]);
  withGuard({ toolCallsMax: 3 });
  const old = Array.from({ length: 4 }, (_, i) => run("old-key", "Bash", { command: `echo ${i}` }).status);
  check("an older policy's toolCallsMax is still the budget", old.join(",") === "0,0,0,2", old.join(","));
  writeFileSync(W("policy.json"), pol);
  rmSync(W("knowledge", "decisions", "open", "DEC-010.md"), { force: true });
}

// A decision file named with a slug still blocks done while open.
const spec1 = readFileSync(specPath, "utf8");
writeFileSync(specPath, spec1.replace(/^decisions: .*$/m, "decisions: [DEC-009]"));
writeFileSync(W("knowledge", "decisions", "open", "DEC-009-loop-guard-edits.md"), "# open");
check("open DEC-009-<slug>.md blocks done", /DEC-009 is still open/.test(bin("check-card", ["CARD-1", "--done"]).stdout));
writeFileSync(specPath, spec1);

// ---------- knowledge merges by itself once the code ships ----------
{
  const fakebin = join(tmp, "fakebin");
  const ghState = join(tmp, "gh.json");
  mkdirSync(fakebin);
  writeFileSync(join(fakebin, "gh"), `#!/bin/sh\n[ -f "${ghState}" ] || exit 1\ncat "${ghState}"\n`, { mode: 0o755 });
  process.env.PATH = `${fakebin}:${process.env.PATH}`;
  const setGh = (states) => (states ? writeFileSync(ghState, JSON.stringify(states.map((state) => ({ state })))) : rmSync(ghState, { force: true }));
  rmSync(W("knowledge", "decisions", "open", "DEC-009-loop-guard-edits.md"), { force: true });
  git(["add", "-A"], W());
  git(["commit", "-qm", "earlier tests"], W());
  const onMain = () => git(["symbolic-ref", "--short", "HEAD"], W()).stdout.trim() === "main";
  const finishCard = (branch) => {
    git(["branch", branch, "v1.4.0"]);
    const s = bin("start-card", ["--branch", branch, "--type", "maintain", "--title", branch]);
    const id = (s.stdout.match(/Card (\S+) started/) || [])[1];
    const wt = join(P, ".worktrees", branch.replaceAll("/", "-"));
    writeFileSync(join(wt, "fix.txt"), branch);
    git(["add", "-A"], wt);
    git(["commit", "-qm", "fix"], wt);
    writeFileSync(W("knowledge", "rules", `${id}.md`), `# ${id}\n`);
    bin("card-log", [id, "done"]);
    bin("set-role", ["session"]);
    return { id, s };
  };
  expect("agents may run sync-knowledge (it only merges shipped code)", 0, bash("node .workstation/bin/sync-knowledge.mjs"));
  check("the installer adds the SessionStart hook", /session-start\.mjs/.test(JSON.stringify(JSON.parse(readFileSync(join(P, ".claude", "settings.local.json"), "utf8")).hooks.SessionStart)));

  const a = finishCard("feature/ship-a");
  check("a done maintain card waits for its code (not merged on done)", a.id && git(["branch", "--show-current"], W()).stdout.trim() === "feature/ship-a" && !git(["ls-tree", "-r", "--name-only", "main"], W()).stdout.includes(`rules/${a.id}.md`), a.s.stdout + a.s.stderr);
  r = bin("sync-knowledge");
  check("no PR yet: knowledge waits", /waiting for feature\/ship-a/.test(r.stdout) && git(["rev-list", "--count", "main..feature/ship-a"], W()).stdout.trim() !== "0", r.stdout + r.stderr);
  setGh(["OPEN"]);
  check("PR open: knowledge waits", /PR open/.test(bin("sync-knowledge").stdout));
  setGh(["CLOSED"]);
  r = bin("sync-knowledge");
  check("PR closed without merging: reported, never discarded for you", /closed without merging/.test(r.stdout) && git(["rev-parse", "--verify", "--quiet", "refs/heads/feature/ship-a"], W()).status === 0, r.stdout);
  bin("gen-console");
  check("console says the knowledge merges by itself", /merges into stable by itself once the PR is merged/.test(JSON.stringify(conData(readFileSync(W("state", "console.html"), "utf8")).steps)));
  setGh(["CLOSED", "MERGED"]);
  const ss = spawnSync("node", [W("hooks", "session-start.mjs")], { input: JSON.stringify({ hook_event_name: "SessionStart", cwd: P }), env: { ...process.env, CLAUDE_PROJECT_DIR: P }, encoding: "utf8" });
  check("PR merged: the session-start hook merges the knowledge and tells the session", ss.status === 0 && /merged into stable/.test(JSON.parse(ss.stdout || "{}").hookSpecificOutput?.additionalContext || "") && onMain() && existsSync(W("knowledge", "rules", `${a.id}.md`)), ss.stdout + ss.stderr);
  check("nothing left to sync after that", !/ship-a/.test(bin("sync-knowledge").stdout));

  // No gh: git decides, from a pushed branch contained in the remote's default branch.
  setGh(null);
  const origin = join(tmp, "origin.git");
  git(["init", "-q", "--bare", "-b", "main", origin], tmp);
  git(["remote", "add", "origin", origin]);
  git(["push", "-q", "origin", "main"]);
  git(["remote", "set-head", "origin", "main"]);
  const b = finishCard("feature/ship-b");
  check("not pushed and no gh: knowledge waits", /not pushed, or gh unavailable/.test(bin("sync-knowledge").stdout));
  git(["push", "-q", "origin", "feature/ship-b"]);
  check("pushed but not merged: knowledge waits", /waiting for feature\/ship-b/.test(bin("sync-knowledge").stdout));
  git(["push", "-q", "origin", "feature/ship-b:main"]);
  git(["fetch", "-q", "origin"]);
  git(["branch", "feature/next", "v1.4.0"]);
  r = bin("start-card", ["--branch", "feature/next", "--type", "maintain", "--title", "next"]);
  check("starting the next card first brings in what shipped, so it starts from current stable", r.status === 0 && /merged into stable/.test(r.stdout) && existsSync(W("knowledge", "rules", `${b.id}.md`)) && git(["branch", "--show-current"], W()).stdout.trim() === "feature/next", r.stdout + r.stderr);
  check("sync is skipped while a card is active", /a card is active/.test(bin("sync-knowledge").stdout));
  bin("card-log", [(r.stdout.match(/Card (\S+) started/) || [])[1], "aborted", "reason=test"]);
  bin("set-role", ["session"]);
}

// ---------- a paused card keeps its knowledge branch while another card ships ----------
{
  const ghState = join(tmp, "gh.json");
  const kOn = () => git(["symbolic-ref", "--short", "HEAD"], W()).stdout.trim();
  const start = (branch) => {
    git(["branch", branch, "v1.4.0"]);
    const r = bin("start-card", ["--branch", branch, "--type", "maintain", "--title", branch]);
    if (r.status !== 0) console.log("start-card failed:", r.stdout, r.stderr);
    return (r.stdout.match(/Card (\S+) started/) || [])[1];
  };
  const x = start("feature/pause-x");
  bin("card-log", [x, "stage", "name=build"]);
  bin("set-role", ["session"]); // X paused
  const y = start("feature/ship-y");
  writeFileSync(W("knowledge", "rules", `${y}.md`), `# ${y}\n`);
  bin("card-log", [y, "done"]);
  bin("set-role", ["session"]);
  git(["switch", "-q", "feature/pause-x"], W()); // the human went back to X's work
  writeFileSync(ghState, JSON.stringify([{ state: "MERGED" }]));
  const ss = spawnSync("node", [W("hooks", "session-start.mjs")], { input: JSON.stringify({ hook_event_name: "SessionStart", cwd: P }), env: { ...process.env, CLAUDE_PROJECT_DIR: P }, encoding: "utf8" });
  rmSync(ghState, { force: true });
  check("syncing a shipped card leaves the knowledge repo on the paused card's branch, not main", ss.status === 0 && kOn() === "feature/pause-x" && git(["ls-tree", "-r", "--name-only", "main"], W()).stdout.includes(`rules/${y}.md`), kOn() + ss.stdout);
  git(["switch", "-q", "main"], W()); // whatever left it on main
  r = bin("card-log", [x, "stage", "name=build"]);
  check("a card's log never lands on another branch: card-log moves to the card's branch first", r.status === 0 && kOn() === "feature/pause-x" && git(["status", "--porcelain"], W()).stdout.trim() === "" && (git(["show", `feature/pause-x:cards/${x}/log.jsonl`], W()).stdout.match(/"stage"/g) || []).length >= 2, r.stdout + r.stderr);
  git(["switch", "-q", "main"], W());
  r = bin("set-role", ["card", x]);
  check("resuming a card puts the knowledge repo on its branch and brings stable knowledge in", r.status === 0 && kOn() === "feature/pause-x" && existsSync(W("knowledge", "rules", `${y}.md`)), r.stdout + r.stderr);
  expect("agents may run the doctor", 0, bash("node .workstation/bin/doctor.mjs --check"));
  check("doctor: all good", /Knowledge repo OK/.test(bin("doctor").stdout));
  bin("set-role", ["session"]);
  git(["switch", "-q", "main"], W());
  writeFileSync(W("INDEX.md"), readFileSync(W("INDEX.md"), "utf8") + "\n<!-- regenerated -->\n");
  r = bin("doctor");
  check("doctor commits workstation files left uncommitted", /Committed workstation files/.test(r.stdout) && git(["status", "--porcelain"], W()).stdout.trim() === "", r.stdout + r.stderr);
  bin("card-log", [x, "aborted", "reason=test"]);
  bin("set-role", ["session"]);
}

// ---------- board: every card on every knowledge branch ----------
{
  const board = () => JSON.parse(bin("gen-console", ["--json"]).stdout || "{}");
  const spec = (id, branch) => `---\ntype: new\nbranch: ${branch}\nrecipes: []\nkeeps: []\ndecisions: []\n---\n# ${id}: ${id} title\n`;
  const at = (min) => new Date(Date.UTC(2026, 0, 5, 10, min)).toISOString();
  const logOf = (events) => events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  // A card that exists only on another knowledge branch, committed there through a temporary worktree.
  const kwt = join(tmp, "knowledge-elsewhere");
  git(["worktree", "add", "-q", "-b", "feature/elsewhere", kwt, git(["branch", "--show-current"], W()).stdout.trim()], W());
  mkdirSync(join(kwt, "cards", "CARD-90"), { recursive: true });
  writeFileSync(join(kwt, "cards", "CARD-90", "spec.md"), spec("CARD-90", "feature/elsewhere"));
  writeFileSync(join(kwt, "cards", "CARD-90", "log.jsonl"), logOf([
    { at: at(0), event: "stage", name: "build" },
    { at: at(1), event: "loop-trip", detail: "used 401 tool calls" }, { at: at(2), event: "loop-trip", detail: "used 402 tool calls" }, { at: at(3), event: "loop-trip", detail: "used 403 tool calls" },
    { at: at(40), event: "loop-trip", detail: "edited x.py 41 times" },
    { at: at(50), event: "review", mustFix: 2, round: 1 },
  ]));
  git(["add", "-A"], kwt);
  git(["commit", "-q", "-m", "CARD-90 elsewhere"], kwt);
  git(["worktree", "remove", "--force", kwt], W());
  let d = board();
  const c90 = (d.cards || []).find((c) => c.id === "CARD-90");
  check("the board reads a card that lives only on another knowledge branch, without checking it out", !!c90 && c90.source.ref === "feature/elsewhere" && c90.source.label === "its knowledge branch" && git(["branch", "--show-current"], W()).stdout.trim() !== "feature/elsewhere", JSON.stringify(c90 && c90.source));
  check("loop trips minutes apart are one stop; a later trip is another", JSON.stringify((c90 || {}).loopStops?.map((s) => s.calls)) === "[3,1]", JSON.stringify(c90 && c90.loopStops));
  check("tiles carry review rounds and must-fix", c90 && c90.reviewRounds === 1 && c90.mustFix === 2 && c90.firstReviewClean === false);
  check("the board lists every knowledge branch", (d.knowledgeBranches || []).includes("feature/elsewhere") && (d.knowledgeBranches || []).includes("main"));

  // An aborted card that was picked up again is not aborted.
  mkdirSync(W("cards", "CARD-91"), { recursive: true });
  writeFileSync(W("cards", "CARD-91", "spec.md"), spec("CARD-91", "feature/resumed"));
  writeFileSync(W("cards", "CARD-91", "log.jsonl"), logOf([{ at: at(0), event: "stage", name: "intake" }, { at: at(5), event: "aborted", reason: "later" }, { at: at(60), event: "stage", name: "plan" }]));
  // A decision whose own status says it's closed, still filed under open/.
  writeFileSync(W("knowledge", "decisions", "open", "DEC-077-settled.md"), "# DEC-077: Settled already\n\n- **Status:** closed (2026-01-05: option 1)\n\n## Question\nWhich one?\n");
  d = board();
  check("an aborted card that was picked up again shows its current stage", (d.cards || []).find((c) => c.id === "CARD-91")?.status === "plan");
  check("card-report agrees it is open again", (JSON.parse(bin("card-report", ["--json"]).stdout || "[]").find((m) => m.id === "CARD-91") || {}).status === "open");
  check("a closed decision left in open/ is housekeeping, not something waiting on you", (d.housekeeping || []).some((h) => h.id === "DEC-077") && !(d.steps || []).some((s) => s.decision === "DEC-077"), JSON.stringify(d.housekeeping));
  rmSync(W("cards", "CARD-91"), { recursive: true, force: true });
  rmSync(W("knowledge", "decisions", "open", "DEC-077-settled.md"));
}

check("project still has nothing visible to git", git(["status", "--porcelain"]).stdout.trim() === "", git(["status", "--porcelain"]).stdout);
const _m = spawnSync("node", [W("hooks", "boundary-guard.mjs")], { input: JSON.stringify({ session_id: "x", cwd: P, tool_name: "Edit", tool_input: { file_path: W("knowledge", "brief.md"), old_string: "a", new_string: "b" } }), env: { ...process.env, CLAUDE_PROJECT_DIR: P }, encoding: "utf8" });
check("a session editing shared knowledge is told to do it in a card, not to ask for a role", _m.status === 2 && /ride on a card/.test(_m.stderr + _m.stdout), _m.stderr + _m.stdout);
if (process.env.WS_KEEP) console.log("kept " + P); else rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
