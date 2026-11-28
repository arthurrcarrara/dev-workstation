#!/usr/bin/env node
// PreToolUse hook for Write | Edit | MultiEdit | NotebookEdit.
// Blocks any write that .workstation/policy.json does not allow for the active role.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readStdin, projectDir, loadPolicy, currentRole, toRelative, checkWrite, recipeStatusViolation, deny } from "./lib.mjs";

const input = readStdin();
const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
if (!target) process.exit(0);

const root = projectDir(input);
const rel = toRelative(root, target);
const isEdit = input.tool_name !== "Write" || existsSync(join(root, rel));
const role = currentRole(root);
const reason = checkWrite(root, loadPolicy(root), role, rel, isEdit) || recipeStatusViolation(root, rel, input.tool_name, input.tool_input || {}, role);
if (reason) deny(reason);
process.exit(0);
