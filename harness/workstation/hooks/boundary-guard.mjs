#!/usr/bin/env node
// PreToolUse hook for Write | Edit | MultiEdit | NotebookEdit.
// Blocks writes the policy doesn't allow: wrong role, unclaimed code, protected recipe status,
// a checkout that isn't on the card's branch, or anything outside the project.
import { existsSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { readStdin, projectRoot, judgeWrite, recipeStatusViolation, deny } from "./lib.mjs";

const input = readStdin();
const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
if (!target) process.exit(0);

const root = projectRoot(input);
if (!existsSync(join(root, ".workstation", "policy.json"))) process.exit(0); // workstation not installed here
const abs = isAbsolute(target) ? target : join(input.cwd || root, target);

const { reason } = judgeWrite(
  root,
  abs,
  () => input.tool_name !== "Write" || existsSync(abs),
  (t, role) => (t.zone === "data" ? recipeStatusViolation(root, t.rel, input.tool_name, input.tool_input || {}, role) : null)
);
if (reason) deny(reason);
process.exit(0);
