#!/usr/bin/env node
// PreToolUse hook for Bash. Applies the same write policy as boundary-guard to shell
// commands, and guards the role and loop-guard controls.
//
// Best effort: it catches redirects (> >> &>), tee, mv, cp, ln, rm, rmdir, touch,
// truncate, unlink and sed -i. It cannot see writes made from inside a program
// (node -e, python, a build tool); the pre-commit check is the backstop for those.
import { existsSync } from "node:fs";
import { join, isAbsolute, relative, resolve, sep } from "node:path";
import { readStdin, projectDir, loadPolicy, currentRole, checkWrite, deny } from "./lib.mjs";

const input = readStdin();
const command = input.tool_input?.command || "";
if (!command.trim()) process.exit(0);

const root = projectDir(input);
const role = currentRole(root);

// 1. Role and guard controls.
// Agents may enter a card from 'session' and leave a card back to 'session'. Everything
// else (doc-sync, legacy-inspector, switching cards, resetting the loop guard) is human-only.
for (const m of command.matchAll(/set-role\.mjs\s+([\w:-]+)(?:\s+([\w-]+))?/g)) {
  const [, kind, id] = m;
  const entering = kind === "card" && role === "session";
  const leaving = kind === "session" && role.startsWith("card:");
  if (!entering && !leaving) {
    deny(`Role guard: an agent cannot switch from '${role}' to '${kind}${id ? " " + id : ""}'. Agents may only enter a card from 'session' or return to 'session'. Ask the human to run: node scripts/set-role.mjs ${kind}${id ? " " + id : ""}`);
  }
}
if (/reset-guard\.mjs/.test(command)) {
  deny("Loop guard: only a human may reset the loop guard, after looking at why it tripped.");
}

// 2. Shell writes.
const tokenize = (s) => (s.match(/"[^"]*"|'[^']*'|[^\s]+/g) || []).map((t) => t.replace(/^(["'])(.*)\1$/, "$2"));
const targets = []; // [path, isDelete]

for (const m of command.matchAll(/(?:^|[^<>&\d-])(?:\d?>>?|&>>?)\s*([^\s;&|<>]+)/g)) {
  if (!m[1].startsWith("&")) targets.push([m[1], false]);
}

for (const segment of command.split(/&&|\|\||;|\||\n/)) {
  let t = tokenize(segment.replace(/(?:\d?>>?|&>>?)\s*[^\s;&|<>]+/g, " ").trim());
  while (t.length && (/^\w+=/.test(t[0]) || t[0] === "sudo" || t[0] === "command")) t.shift();
  if (!t.length) continue;
  const cmd = t[0].split("/").pop();
  const args = t.slice(1).filter((a) => !a.startsWith("-"));
  switch (cmd) {
    case "tee":
      args.forEach((a) => targets.push([a, false]));
      break;
    case "mv":
      if (args.length >= 2) {
        args.slice(0, -1).forEach((a) => targets.push([a, true]));
        targets.push([args.at(-1), false]);
      }
      break;
    case "cp":
    case "ln":
      if (args.length >= 2) targets.push([args.at(-1), false]);
      break;
    case "rm":
    case "rmdir":
    case "unlink":
      args.forEach((a) => targets.push([a, true]));
      break;
    case "touch":
    case "truncate":
      args.forEach((a) => targets.push([a, false]));
      break;
    case "sed":
      if (t.some((a) => /^-i/.test(a) || a === "--in-place")) {
        const hasE = t.includes("-e");
        (hasE ? args : args.slice(1)).forEach((a) => targets.push([a, false]));
      }
      break;
  }
}

const policy = loadPolicy(root);
for (const [raw, isDelete] of targets) {
  if (raw.includes("$") || raw === "/dev/null" || raw.startsWith("/dev/")) continue;
  const abs = isAbsolute(raw) ? raw : resolve(root, raw);
  const rel = relative(root, abs).split(sep).join("/");
  if (rel.startsWith("..")) continue; // outside the project (e.g. /tmp): not ours to police
  if (/^flows\/[^_][^/]*\/[^/]+\.recipe\.md$/.test(rel)) {
    deny(`Recipes are changed with the Edit/Write tools (so status rules apply) or the recipe scripts, not the shell. (via shell: ${raw})`);
  }
  const isEdit = isDelete || existsSync(join(root, rel));
  const reason = checkWrite(root, policy, role, rel, isEdit);
  if (reason) deny(`${reason} (via shell: ${raw})`);
}
process.exit(0);
