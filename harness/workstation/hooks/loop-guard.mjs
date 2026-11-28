#!/usr/bin/env node
// PreToolUse hook for Bash | Write | Edit | MultiEdit | NotebookEdit.
// Circuit breaker: blocks a tool call when the session repeats the same command, thrashes
// on the same file, or exceeds a total tool-call budget.
// State: .workstation/state/loop-<session>.json. Reset (human): node .workstation/bin/reset-guard.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { readStdin, projectRoot, loadPolicy, deny, currentRole, logCardEvent, ws } from "./lib.mjs";

const input = readStdin();
const root = projectRoot(input);
if (!existsSync(ws(root).policy)) process.exit(0);
const cfg = loadPolicy(root).loopGuard;
if (!cfg) process.exit(0);

mkdirSync(ws(root).state, { recursive: true });
const file = join(ws(root).state, `loop-${(input.session_id || "default").replace(/[^\w-]/g, "_")}.json`);
const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { calls: 0, commands: {}, edits: {} };

state.calls += 1;
let breach = null;
if (input.tool_name === "Bash") {
  const cmd = (input.tool_input?.command || "").trim().replace(/\s+/g, " ");
  state.commands[cmd] = (state.commands[cmd] || 0) + 1;
  if (state.commands[cmd] > cfg.sameCommandMax) breach = `ran \`${cmd.slice(0, 80)}\` ${state.commands[cmd]} times`;
} else {
  const p = input.tool_input?.file_path || input.tool_input?.notebook_path;
  if (p) {
    state.edits[p] = (state.edits[p] || 0) + 1;
    if (state.edits[p] > cfg.sameFileEditMax) breach = `edited ${p} ${state.edits[p]} times`;
  }
}
if (!breach && state.calls > cfg.toolCallsMax) breach = `used ${state.calls} tool calls this session`;

writeFileSync(file, JSON.stringify(state, null, 2));
if (breach) {
  logCardEvent(root, currentRole(root), "loop-trip", { detail: breach });
  deny(`${cfg.message} (You ${breach}.)`);
}
process.exit(0);
