#!/usr/bin/env node
// PreToolUse hook for Write | Edit | MultiEdit | NotebookEdit.
// Blocks any write that the policy does not allow: wrong role, unclaimed path, protected
// recipe status, or a branch agents may not write on. Worktree-aware: a write into a card
// worktree is judged by that worktree's role and branch.
import { existsSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { readStdin, projectDir, resolveTarget, checkWrite, checkGit, recipeStatusViolation, deny } from "./lib.mjs";

const input = readStdin();
const target = input.tool_input?.file_path || input.tool_input?.notebook_path;
if (!target) process.exit(0);

const sessionRoot = projectDir(input);
const abs = isAbsolute(target) ? target : join(sessionRoot, target);
const t = resolveTarget(sessionRoot, abs);
if (t.error) deny(t.error);

const isEdit = input.tool_name !== "Write" || existsSync(join(t.root, t.rel));
const reason =
  checkWrite(t.root, t.policy, t.role, t.rel, isEdit) ||
  recipeStatusViolation(t.root, t.rel, input.tool_name, input.tool_input || {}, t.role) ||
  checkGit(t.policy, t.ctx, t.role);
if (reason) deny(reason);
process.exit(0);
