#!/usr/bin/env node
// PreToolUse hook for Bash | Write | Edit | MultiEdit | NotebookEdit.
// Circuit breaker for real loops, not for steady work. It trips when the session:
//   - runs the same command again and again with no file changed in between (stuck retrying)
//   - makes the exact same edit again (it didn't stick, or the agent forgot it already did it)
//   - undoes and redoes the same change (oscillating between two versions)
//   - edits one code file an unusually large number of times (thrashing), or
//   - makes too many tool calls without progress.
// Progress = a commit on any local branch, in the project (worktrees included) or the knowledge
// repo. Every counter resets on progress, so a long card that keeps committing never trips it.
// Once tripped it stays tripped until progress or a human reset, but the DEC its message asks for
// (escapePaths) is always writable. Blocked and escaped calls are never counted.
// Incremental edits to workstation documents (cards, recipes, knowledge) are never counted as
// thrashing: recording ten answers into spec.md one by one is normal work.
// State: .workstation/state/loop-<session>.json. Reset (human): node .workstation/bin/reset-guard.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, isAbsolute, relative, sep } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readStdin, projectRoot, loadPolicy, deny, currentRole, logCardEvent, ws, globToRegex } from "./lib.mjs";

export const LOOP_DEFAULTS = {
  sameCommandMax: 5, // same command, no file changed in between
  sameEditMax: 2, // identical edit to the same file
  revertMax: 2, // undo/redo cycles on the same change
  fileEditBudget: 40, // edits to one file outside the exempt paths
  toolCallsSinceProgressMax: 400, // tool calls since the last commit (older policies: toolCallsMax)
  budgetExempt: [".workstation/cards/**", ".workstation/flows/**", ".workstation/knowledge/**"],
  escapePaths: [".workstation/knowledge/decisions/open/DEC-*.md"], // always allowed, never counted
  budgetMessage: "Loop guard: many tool calls without a commit. Stop. Write where you are and what is left to .workstation/knowledge/decisions/open/DEC-<next>.md, then ask the human how to proceed.",
};

const input = readStdin();
const root = projectRoot(input);
if (!existsSync(ws(root).policy)) process.exit(0);
const policy = loadPolicy(root);
if (!policy.loopGuard) process.exit(0);
// Older policies used a raw per-file count (sameFileEditMax); it is superseded by fileEditBudget.
// toolCallsMax was a per-session budget; it is read as the budget since the last commit.
const { sameFileEditMax, toolCallsMax, ...own } = policy.loopGuard;
const cfg = { ...LOOP_DEFAULTS, ...own };
cfg.toolCallsSinceProgressMax = own.toolCallsSinceProgressMax ?? toolCallsMax ?? LOOP_DEFAULTS.toolCallsSinceProgressMax;

const p = input.tool_name === "Bash" ? null : input.tool_input?.file_path || input.tool_input?.notebook_path;
const rel = p ? relative(root, isAbsolute(p) ? p : join(input.cwd || root, p)).split(sep).join("/") : null;

// Escape hatch: what the trip message asks for stays possible, and is never counted.
if (rel && cfg.escapePaths.some((g) => globToRegex(g).test(rel))) process.exit(0);

mkdirSync(ws(root).state, { recursive: true });
const file = join(ws(root).state, `loop-${(input.session_id || "default").replace(/[^\w-]/g, "_")}.json`);
let state = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};

// Progress: every local branch tip, in the project and the knowledge repo.
const tips = (d) => spawnSync("git", ["-C", d, "for-each-ref", "--format=%(objectname)", "refs/heads"], { encoding: "utf8", timeout: 2000 }).stdout || "";
const mark = createHash("sha1").update(tips(root) + "|" + tips(ws(root).dir)).digest("hex").slice(0, 12);
if (state.progress !== undefined && state.progress !== mark) state = {}; // a commit since the last call: count again
state.progress = mark;

// Tripped: stay blocked until progress or a human reset. Not counted, not logged again.
if (state.tripped) deny(state.tripped);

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
        if (state.sigs[sig] > cfg.sameEditMax) breach = `made the same edit to ${rel} ${state.sigs[sig]} times`;
        if (state.sigs[`${p}|${h(n)}>${h(o)}`]) {
          state.reverts[p] = (state.reverts[p] || 0) + 1;
          if (state.reverts[p] > cfg.revertMax) breach = `undid and redid the same change in ${rel} ${state.reverts[p]} times`;
        }
      }
    } else {
      const c = h(ti.content);
      const hist = (state.history[p] ??= []);
      if (hist.at(-1) === c) {
        const sig = `${p}|write>${c}`;
        state.sigs[sig] = (state.sigs[sig] || 0) + 1;
        if (state.sigs[sig] > cfg.sameEditMax) breach = `wrote identical content to ${rel} ${state.sigs[sig] + 1} times`;
      } else if (hist.slice(0, -1).includes(c)) {
        state.reverts[p] = (state.reverts[p] || 0) + 1;
        if (state.reverts[p] > cfg.revertMax) breach = `went back to an earlier version of ${rel} ${state.reverts[p]} times`;
      }
      hist.push(c);
      if (hist.length > 20) hist.shift();
    }

    const exempt = cfg.budgetExempt.some((g) => globToRegex(g).test(rel));
    if (!exempt) {
      state.edits[p] = (state.edits[p] || 0) + 1;
      if (!breach && state.edits[p] > cfg.fileEditBudget) breach = `edited ${rel} ${state.edits[p]} times without a commit`;
    }
  }
}
let budget = false;
if (!breach && state.calls > cfg.toolCallsSinceProgressMax) {
  breach = `used ${state.calls} tool calls since the last commit`;
  budget = true;
}

if (breach) state.tripped = `${budget ? cfg.budgetMessage : cfg.message} (You ${breach}.)`;
writeFileSync(file, JSON.stringify(state));
if (breach) {
  logCardEvent(root, currentRole(root), "loop-trip", { detail: breach });
  deny(state.tripped);
}
process.exit(0);
