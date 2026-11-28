#!/usr/bin/env node
// PreToolUse hook for Write | Edit | MultiEdit | NotebookEdit.
// Blocks any write that .workstation/policy.json does not allow for the active role.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  readStdin, projectDir, loadPolicy, currentRole, toRelative,
  matchRule, roleAllowed, readClaims, globToRegex, deny, loadProject, cardType,
} from "./lib.mjs";

const input = readStdin();
const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
if (!target) process.exit(0);

const root = projectDir(input);
const policy = loadPolicy(root);
const role = currentRole(root);
const rel = toRelative(root, target);

if (rel.startsWith("..")) deny(`Boundary: ${target} is outside the project. Writes stay inside the repo.`);

const hit = matchRule(policy, rel);
if (!hit) process.exit(0);
const { rule, id } = hit;

const isEdit = input.tool_name !== "Write" || existsSync(join(root, rel));
const action = isEdit ? "edit" : "create";
const allowed = rule[action] || [];

if (!roleAllowed(allowed, role, id)) {
  const who = allowed.length ? allowed.map((a) => (id ? a.replace("{id}", id) : a)).join(", ") : "nobody (humans/scripts only)";
  const hint =
    rule.kind === "sync-only" || (rule.kind === "append-only" && isEdit)
      ? ` Propose the change in cards/<ID>/doc-changes.md instead; doc-sync applies it.`
      : rule.kind === "append-only"
      ? ` Create a new file instead of editing an existing one.`
      : "";
  deny(`Boundary: role '${role}' may not ${action} ${rel} [${rule.kind}: ${rule.description}] Allowed: ${who}.${hint}`);
}

// Card agents may only touch code they claimed during planning.
if (rule.claimsRequired && role.startsWith("card:")) {
  const card = role.slice(5);
  const types = Object.keys(loadProject(root).profile.cardTypes);
  const type = cardType(root, card);
  if (!types.includes(type)) {
    deny(`Boundary: card ${card} has no valid type. Set 'type: ${types.join(" | ")}' in cards/${card}/spec.md front matter before writing code.`);
  }
  const claims = readClaims(root, card);
  if (claims === null) deny(`Boundary: card ${card} has no cards/${card}/claims.md. Declare the files you will touch before writing code.`);
  if (!claims.some((g) => globToRegex(g).test(rel))) {
    deny(`Boundary: ${rel} is not in cards/${card}/claims.md. Add it to the claims (and re-check overlap with other cards) or leave it alone.`);
  }
}

process.exit(0);
