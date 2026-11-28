#!/usr/bin/env node
// PreToolUse hook for Bash | Write | Edit | MultiEdit | NotebookEdit.
// Circuit breaker for real loops, not for steady work. It trips when the session:
//   - runs the same command again and again with no file changed in between (stuck retrying)
//   - makes the exact same edit again (it didn't stick, or the agent forgot it already did it)
//   - undoes and redoes the same change (oscillating between two versions)
//   - edits one code file an unusually large number of times (thrashing), or
//   - exceeds the session's total tool-call budget.
// Incremental edits to workstation documents (cards, recipes, knowledge) are never counted as
// thrashing: recording ten answers into spec.md one by one is normal work.
// State: .workstation/state/loop-<session>.json. Reset (human): node .workstation/bin/reset-guard.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, isAbsolute, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { readStdin, projectRoot, loadPolicy, deny, currentRole, logCardEvent, ws, globToRegex } from "./lib.mjs";

export const LOOP_DEFAULTS = {
  sameCommandMax: 5, // same command, no file changed in between
  sameEditMax: 2, // identical edit to the same file
  revertMax: 2, // undo/redo cycles on the same change
  fileEditBudget: 40, // edits to one file outside the exempt paths
  toolCallsMax: 400,
  budgetExempt: [".workstation/cards/**", ".workstation/flows/**", ".workstation/knowledge/**"],
};

const input = readStdin();
const root = projectRoot(input);
if (!existsSync(ws(root).policy)) process.exit(0);
const policy = loadPolicy(root);
if (!policy.loopGuard) process.exit(0);
// Older policies used a raw per-file count (sameFileEditMax); it is superseded by fileEditBudget.
const { sameFileEditMax, ...own } = policy.loopGuard;
const cfg = { ...LOOP_DEFAULTS, ...own };

mkdirSync(ws(root).state, { recursive: true });
const file = join(ws(root).state, `loop-${(input.session_id || "default").replace(/[^\w-]/g, "_")}.json`);
const state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
state.calls = (state.calls || 0) + 1;
state.sinceEdit ??= {}; // command -> runs since the last file change
state.edits ??= {}; // file -> count
state.sigs ??= {}; // file|edit-signature -> count
state.history ??= {}; // file -> recent content hashes (Write)
state.reverts ??= {}; // file -> count

const h = (s) => createHash("sha1").update(s ?? "").digest("hex").slice(0, 12);
let breach = null;

if (input.tool_name === "Bash") {
  const cmd = (input.tool_input?.command || "").trim().replace(/\s+/g, " ");
  state.sinceEdit[cmd] = (state.sinceEdit[cmd] || 0) + 1;
  if (state.sinceEdit[cmd] > cfg.sameCommandMax) breach = `ran \`${cmd.slice(0, 80)}\` ${state.sinceEdit[cmd]} times without changing any file in between`;
} else {
  const p = input.tool_input?.file_path || input.tool_input?.notebook_path;
  if (p) {
    state.sinceEdit = {}; // a file changed: re-running commands is legitimate again
    const ti = input.tool_input || {};
    const pairs =
      input.tool_name === "Write" ? null
      : input.tool_name === "MultiEdit" ? (ti.edits || []).map((e) => [e.old_string, e.new_string])
      : [[ti.old_string ?? "", ti.new_string ?? ti.new_source ?? ""]];

    if (pairs) {
      for (const [o, n] of pairs) {
        const sig = `${p}|${h(o)}>${h(n)}`;
        state.sigs[sig] = (state.sigs[sig] || 0) + 1;
        if (state.sigs[sig] > cfg.sameEditMax) breach = `made the same edit to ${p} ${state.sigs[sig]} times`;
        if (state.sigs[`${p}|${h(n)}>${h(o)}`]) {
          state.reverts[p] = (state.reverts[p] || 0) + 1;
          if (state.reverts[p] > cfg.revertMax) breach = `undid and redid the same change in ${p} ${state.reverts[p]} times`;
        }
      }
    } else {
      const c = h(ti.content);
      const hist = (state.history[p] ??= []);
      if (hist.at(-1) === c) {
        const sig = `${p}|write>${c}`;
        state.sigs[sig] = (state.sigs[sig] || 0) + 1;
        if (state.sigs[sig] > cfg.sameEditMax) breach = `wrote identical content to ${p} ${state.sigs[sig] + 1} times`;
      } else if (hist.slice(0, -1).includes(c)) {
        state.reverts[p] = (state.reverts[p] || 0) + 1;
        if (state.reverts[p] > cfg.revertMax) breach = `went back to an earlier version of ${p} ${state.reverts[p]} times`;
      }
      hist.push(c);
      if (hist.length > 20) hist.shift();
    }

    const abs = isAbsolute(p) ? p : join(input.cwd || root, p);
    const rel = relative(root, abs).split(sep).join("/");
    const exempt = cfg.budgetExempt.some((g) => globToRegex(g).test(rel));
    if (!exempt) {
      state.edits[p] = (state.edits[p] || 0) + 1;
      if (!breach && state.edits[p] > cfg.fileEditBudget) breach = `edited ${p} ${state.edits[p]} times in one session`;
    }
  }
}
if (!breach && state.calls > cfg.toolCallsMax) breach = `used ${state.calls} tool calls this session`;

writeFileSync(file, JSON.stringify(state));
if (breach) {
  logCardEvent(root, currentRole(root), "loop-trip", { detail: breach });
  deny(`${cfg.message} (You ${breach}.)`);
}
process.exit(0);
