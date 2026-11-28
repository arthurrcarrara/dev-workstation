#!/usr/bin/env node
// Generate docs/INDEX.md from .workstation/policy.json, so the human-readable
// index can never drift from the enforced policy.
//   node scripts/gen-index.mjs           write docs/INDEX.md
//   node scripts/gen-index.mjs --check   exit 1 if docs/INDEX.md is stale (for CI)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const policy = JSON.parse(readFileSync(join(root, ".workstation", "policy.json"), "utf8"));
const fmt = (a) => (a && a.length ? a.map((r) => `\`${r}\``).join(", ") : "—");
const lg = policy.loopGuard;

const out = [
  "# Docs index and write boundaries",
  "",
  "> GENERATED from `.workstation/policy.json` by `node scripts/gen-index.mjs`. Do not edit by hand.",
  "> The boundary hook (`.claude/hooks/boundary-guard.mjs`) enforces exactly this table. First matching row wins.",
  "",
  "| Path | Kind | Create | Edit | Purpose |",
  "|---|---|---|---|---|",
  ...policy.rules.map(
    (r) =>
      `| \`${r.path}\` | ${r.kind}${r.claimsRequired ? " (claims)" : ""} | ${fmt(r.create)} | ${fmt(r.edit)} | ${r.description} |`
  ),
  "",
  "## Roles",
  "",
  "- `session`: default when no role is set (interactive work with a human).",
  "- `card:<ID>`: an agent working one card. Code writes limited to `cards/<ID>/claims.md`.",
  "- `legacy-inspector`: extracts business rules from the legacy app.",
  "- `recipe-extractor`: drafts UX recipes for a flow (human-set, like the other non-card roles).",
  "- `doc-sync`: applies proposed shared-doc changes, one card at a time.",
  "",
  "Set with `node scripts/set-role.mjs <role> [ID]`.",
  "",
  ...(policy.git?.enabled
    ? [
        "## Git scope",
        "",
        `- Protected (agents never write, commit, merge into or push): ${policy.git.protectedBranches.map((b) => "`" + b + "`").join(", ")}`,
        `- Work branches (agents may write): ${policy.git.workBranches.map((b) => "`" + b + "`").join(", ")}`,
        `- A card writes, commits and pushes only on \`${policy.git.cardBranch}\`, in its worktree \`${policy.git.worktreeDir}\` (\`node scripts/start-card.mjs\`).`,
        "- Any other branch, or a detached HEAD, is read-only for agents. Force pushes, --no-verify, git config changes and history rewrites are human-only.",
        policy.git.allowPush
          ? "- Agents may push work branches (never protected ones, never force)."
          : "- Agents work and commit locally only. Pushing, remote changes and GitHub writes are the human's.",
        "",
      ]
    : []),
  "## Loop guard",
  "",
  `Blocks after the same command runs ${lg.sameCommandMax} times, the same file is edited ${lg.sameFileEditMax} times, or ${lg.toolCallsMax} tool calls in one session. Reset with \`node scripts/reset-guard.mjs\`.`,
  "",
].join("\n");

const target = join(root, "docs", "INDEX.md");
if (process.argv.includes("--check")) {
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (current !== out) {
    console.error("docs/INDEX.md is stale. Run: node scripts/gen-index.mjs");
    process.exit(1);
  }
  console.log("docs/INDEX.md is up to date.");
} else {
  mkdirSync(join(root, "docs"), { recursive: true });
  writeFileSync(target, out);
  console.log("Wrote docs/INDEX.md");
}
