#!/usr/bin/env node
// Self-test for the boundary and loop guards. Runs against a temporary copy of
// the policy, so it never touches the real repo state.  node scripts/test-hooks.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repo = process.cwd();
const tmp = mkdtempSync(join(tmpdir(), "ws-test-"));
mkdirSync(join(tmp, ".workstation"), { recursive: true });
copyFileSync(join(repo, ".workstation", "policy.json"), join(tmp, ".workstation", "policy.json"));
mkdirSync(join(tmp, "profiles", "generic"), { recursive: true });
copyFileSync(join(repo, "profiles", "generic", "profile.json"), join(tmp, "profiles", "generic", "profile.json"));
writeFileSync(join(tmp, "workstation.config.json"), JSON.stringify({ profile: "generic", sensors: {} }));
mkdirSync(join(tmp, "cards", "CARD-1"), { recursive: true });
writeFileSync(join(tmp, "cards", "CARD-1", "claims.md"), "```claims\nsrc/features/cart/**\nflows/checkout/**\n```\n");
writeFileSync(join(tmp, "cards", "CARD-1", "spec.md"), "---\ntype: modernize\n---\n# CARD-1\n");
const recipe = (status) => `---\nid: x\nstatus: ${status}\n---\n# R\n## Then\n- shows total\n`;
mkdirSync(join(tmp, "flows", "checkout"), { recursive: true });
writeFileSync(join(tmp, "flows", "checkout", "01-open-cart.recipe.md"), recipe("draft"));
writeFileSync(join(tmp, "flows", "checkout", "02-pay.recipe.md"), recipe("locked"));
writeFileSync(join(tmp, "flows", "checkout", "FLOW.md"), "x");
mkdirSync(join(tmp, "cards", "CARD-5"), { recursive: true });
writeFileSync(join(tmp, "cards", "CARD-5", "claims.md"), "```claims\nsrc/**\n```\n");
writeFileSync(join(tmp, "cards", "CARD-5", "spec.md"), "---\ntype: maintain | modernize | new\n---\n");
mkdirSync(join(tmp, "knowledge", "decisions", "adr"), { recursive: true });
writeFileSync(join(tmp, "knowledge", "decisions", "adr", "ADR-001.md"), "x");
mkdirSync(join(tmp, "knowledge", "debt"), { recursive: true });
writeFileSync(join(tmp, "knowledge", "debt", "DEBT-001.md"), "x");

function run(hook, role, tool, input, session = "t") {
  if (role) writeFileSync(join(tmp, ".workstation", "role"), role);
  else rmSync(join(tmp, ".workstation", "role"), { force: true });
  const r = spawnSync("node", [join(repo, ".claude", "hooks", hook)], {
    input: JSON.stringify({ session_id: session, cwd: tmp, tool_name: tool, tool_input: input }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: tmp },
    encoding: "utf8",
  });
  return r.status;
}

const B = "boundary-guard.mjs";
const f = (p) => ({ file_path: join(tmp, p) });
const cases = [
  // [description, expected exit, hook, role, tool, input]
  ["session writes app code", 0, B, null, "Write", f("src/app.tsx")],
  ["session cannot edit CLAUDE.md", 2, B, null, "Edit", f("CLAUDE.md")],
  ["doc-sync can edit CLAUDE.md", 0, B, "doc-sync", "Edit", f("CLAUDE.md")],
  ["nobody hand-edits INDEX.md", 2, B, "doc-sync", "Edit", f("docs/INDEX.md")],
  ["agent cannot edit its own hooks", 2, B, null, "Edit", f(".claude/hooks/boundary-guard.mjs")],
  ["agent cannot edit hook settings", 2, B, "doc-sync", "Edit", f(".claude/settings.json")],
  ["agent cannot change policy", 2, B, null, "Edit", f(".workstation/policy.json")],
  ["generated is read-only", 2, B, null, "Write", f("knowledge/generated/graph.json")],
  ["templates are human-only", 2, B, null, "Edit", f("knowledge/debt/_TEMPLATE.md")],
  ["card creates a new ADR", 0, B, "card:CARD-1", "Write", f("knowledge/decisions/adr/ADR-002.md")],
  ["card cannot edit an existing ADR", 2, B, "card:CARD-1", "Edit", f("knowledge/decisions/adr/ADR-001.md")],
  ["Write over an existing ADR counts as edit", 2, B, "doc-sync", "Write", f("knowledge/decisions/adr/ADR-001.md")],
  ["card creates debt", 0, B, "card:CARD-1", "Write", f("knowledge/debt/DEBT-002.md")],
  ["card cannot edit debt", 2, B, "card:CARD-1", "Edit", f("knowledge/debt/DEBT-001.md")],
  ["doc-sync updates debt status", 0, B, "doc-sync", "Edit", f("knowledge/debt/DEBT-001.md")],
  ["anyone opens a decision", 0, B, "card:CARD-1", "Write", f("knowledge/decisions/open/DEC-003.md")],
  ["only legacy-inspector writes legacy rules", 2, B, "card:CARD-1", "Write", f("knowledge/legacy/orders.md")],
  ["legacy-inspector writes legacy rules", 0, B, "legacy-inspector", "Write", f("knowledge/legacy/orders.md")],
  ["card edits its own folder", 0, B, "card:CARD-1", "Edit", f("cards/CARD-1/tasks.md")],
  ["card cannot edit another card", 2, B, "card:CARD-1", "Edit", f("cards/CARD-2/tasks.md")],
  ["session creates a new card", 0, B, null, "Write", f("cards/CARD-9/spec.md")],
  ["card writes claimed code", 0, B, "card:CARD-1", "Write", f("src/features/cart/Cart.tsx")],
  ["card cannot write unclaimed code", 2, B, "card:CARD-1", "Write", f("src/features/checkout/Pay.tsx")],
  ["card without claims file is blocked", 2, B, "card:CARD-7", "Write", f("src/x.ts")],
  ["writes outside the repo are blocked", 2, B, null, "Write", { file_path: "/etc/passwd" }],
  ["card with unset type cannot write code", 2, B, "card:CARD-5", "Write", f("src/x.ts")],
  ["agent cannot edit profiles", 2, B, null, "Edit", f("profiles/generic/profile.json")],
  ["agent cannot edit project config", 2, B, null, "Edit", f("workstation.config.json")],
  ["agent cannot edit CI workflows", 2, B, null, "Edit", f(".github/workflows/ci.yml")],
  ["recipe: session drafts a new recipe", 0, B, null, "Write", { ...f("flows/checkout/03-done.recipe.md"), content: recipe("draft") }],
  ["recipe: cannot write a new recipe as confirmed", 2, B, null, "Write", { ...f("flows/checkout/04-x.recipe.md"), content: recipe("confirmed") }],
  ["recipe: cannot promote draft to locked by hand", 2, B, null, "Edit", { ...f("flows/checkout/01-open-cart.recipe.md"), old_string: "status: draft", new_string: "status: locked" }],
  ["recipe: cannot edit a locked recipe's Thens", 2, B, null, "Edit", { ...f("flows/checkout/02-pay.recipe.md"), old_string: "- shows total", new_string: "- shows nothing" }],
  ["recipe: explicit unlock to draft is allowed", 0, B, null, "Edit", { ...f("flows/checkout/02-pay.recipe.md"), old_string: "status: locked", new_string: "status: draft" }],
  ["recipe: modernize card cannot unlock", 2, B, "card:CARD-1", "Edit", { ...f("flows/checkout/02-pay.recipe.md"), old_string: "status: locked", new_string: "status: draft" }],
  ["recipe: card edits a draft recipe it claimed", 0, B, "card:CARD-1", "Edit", { ...f("flows/checkout/01-open-cart.recipe.md"), old_string: "- shows total", new_string: "- shows cart total" }],
  ["recipe: recipe-extractor drafts recipes", 0, B, "recipe-extractor", "Write", { ...f("flows/search/01-type.recipe.md"), content: recipe("draft") }],
  ["recipe: FLOW.md is generated, not edited", 2, B, null, "Edit", f("flows/checkout/FLOW.md")],
  ["recipe: template is human-only", 2, B, null, "Edit", f("flows/_TEMPLATE/recipe.md")],
];

let failed = 0;
for (const [desc, want, hook, role, tool, input] of cases) {
  const got = run(hook, role, tool, input);
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${desc}${ok ? "" : ` (expected ${want}, got ${got})`}`);
}

// Bash guard: shell writes follow the same policy; role and guard controls are protected.
const S = "bash-guard.mjs";
const sh = (command) => ({ command });
const bashCases = [
  ["shell: redirect into CLAUDE.md blocked", 2, null, "echo x > CLAUDE.md"],
  ["shell: append to existing ADR blocked", 2, "card:CARD-1", "echo x >> knowledge/decisions/adr/ADR-001.md"],
  ["shell: new ADR via redirect allowed", 0, "card:CARD-1", "echo x > knowledge/decisions/adr/ADR-009.md"],
  ["shell: tee into generated index blocked", 2, null, "cat a | tee docs/INDEX.md"],
  ["shell: card cannot rm debt", 2, "card:CARD-1", "rm -f knowledge/debt/DEBT-001.md"],
  ["shell: mv into unclaimed path blocked", 2, "card:CARD-1", "mv src/features/cart/a.ts src/features/checkout/a.ts"],
  ["shell: cp into claimed path allowed", 0, "card:CARD-1", "cp src/a.ts src/features/cart/a.ts"],
  ["shell: sed -i on hooks blocked", 2, null, "sed -i 's/a/b/' .claude/hooks/lib.mjs"],
  ["shell: card log cannot be touched directly", 2, "card:CARD-1", "touch cards/CARD-1/log.jsonl"],
  ["shell: normal commands pass", 0, null, "npm test 2>&1 | tail -5"],
  ["shell: /tmp and /dev/null are not policed", 0, null, "echo hi > /tmp/out.txt && ls > /dev/null"],
  ["shell: fd redirects are not files", 0, null, "ls >&2"],
  ["role: session may enter a card", 0, null, "node scripts/set-role.mjs card CARD-1"],
  ["role: agent cannot become doc-sync", 2, null, "node scripts/set-role.mjs doc-sync"],
  ["role: agent cannot become legacy-inspector", 2, "card:CARD-1", "node scripts/set-role.mjs legacy-inspector"],
  ["role: card may return to session", 0, "card:CARD-1", "node scripts/set-role.mjs session"],
  ["role: card cannot jump to another card", 2, "card:CARD-1", "node scripts/set-role.mjs card CARD-2"],
  ["guard: agent cannot reset the loop guard", 2, null, "node scripts/reset-guard.mjs"],
  ["role: agent cannot become recipe-extractor", 2, null, "node scripts/set-role.mjs recipe-extractor"],
  ["shell: recipes can't be edited via shell", 2, null, "sed -i 's/draft/locked/' flows/checkout/01-open-cart.recipe.md"],
  ["shell: recipe scripts are allowed", 0, null, "node scripts/confirm-recipe.mjs checkout/01-open-cart --by recipe-reviewer"],
];
for (const [desc, want, role, command] of bashCases) {
  const got = run(S, role, "Bash", sh(command));
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${desc}${ok ? "" : ` (expected ${want}, got ${got})`}`);
}

// Loop guard: 6th identical command is blocked (sameCommandMax = 5 in the default policy).
const L = "loop-guard.mjs";
const codes = Array.from({ length: 6 }, () => run(L, null, "Bash", { command: "npm test" }, "loop"));
const loopOk = codes.slice(0, 5).every((c) => c === 0) && codes[5] === 2;
if (!loopOk) failed++;
console.log(`${loopOk ? "PASS" : "FAIL"}  loop guard blocks the 6th identical command (${codes.join(",")})`);
const fresh = run(L, null, "Bash", { command: "npm test" }, "other-session");
if (fresh !== 0) failed++;
console.log(`${fresh === 0 ? "PASS" : "FAIL"}  loop guard counters are per session`);

rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
