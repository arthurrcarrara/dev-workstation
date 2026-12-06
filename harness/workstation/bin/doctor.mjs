#!/usr/bin/env node
// Check and repair the knowledge repo (.workstation/) so cards never stall on its git state.
// Safe for agents and humans: it only makes fixes that can't lose or misplace knowledge.
//   node .workstation/bin/doctor.mjs            check and fix
//   node .workstation/bin/doctor.mjs --check    only report
// Fixes:
//   - harness files the installer changed (policy.json, INDEX.md, .gitignore, config.json) are committed
//   - a card's files left uncommitted on another branch are carried to that card's branch
//   - with a card active, the repo is put on its branch and stable knowledge is brought in
// Anything else uncommitted is reported, never discarded.
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { rootOrExit, ws, git, currentRole, enterCardKnowledge, cardKnowledgeBranch } from "../hooks/lib.mjs";

const root = rootOrExit();
const d = ws(root).dir;
const fix = !process.argv.includes("--check");
const kg = (...a) => spawnSync("git", ["-C", d, ...(git(d, "config", "user.email") ? [] : ["-c", "user.name=workstation", "-c", "user.email=workstation@localhost"]), ...a], { encoding: "utf8" });
const said = [];
const say = (m) => { said.push(m); console.log(m); };

const on = () => git(d, "symbolic-ref", "--quiet", "--short", "HEAD") || "(detached)";
const dirty = () => (spawnSync("git", ["-C", d, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8" }).stdout || "").split("\n").filter(Boolean).map((l) => l.slice(3));

if (git(d, "rev-parse", "-q", "--verify", "MERGE_HEAD")) {
  if (fix) { kg("merge", "--abort"); say("Aborted an unfinished merge in the knowledge repo."); }
  else say("An unfinished merge is in progress in the knowledge repo.");
}

// 1. Harness files: commit wherever the repo is.
const HARNESS = ["policy.json", "INDEX.md", ".gitignore", "config.json"];
const harness = dirty().filter((f) => HARNESS.includes(f));
if (harness.length) {
  if (fix) { kg("add", "--", ...harness); kg("commit", "-q", "-m", "Workstation files", "--", ...harness); say(`Committed workstation files on ${on()}: ${harness.join(", ")}`); }
  else say(`Uncommitted workstation files on ${on()}: ${harness.join(", ")}`);
}

// 2. A card's files sitting on the wrong branch: carry them to that card's branch.
const byCard = {};
for (const f of dirty()) { const m = f.match(/^cards\/([^/]+)\//); if (m) (byCard[m[1]] ||= []).push(f); }
for (const [id, files] of Object.entries(byCard)) {
  const b = cardKnowledgeBranch(root, id);
  if (!b || b === on()) continue;
  if (!fix) { say(`${id}'s files are uncommitted on '${on()}' instead of '${b}': ${files.join(", ")}`); continue; }
  const from = on();
  // Event logs are append-only: carry just the new lines, appended to the branch's own log.
  const logs = files.filter((f) => f.endsWith(".jsonl") && git(d, "ls-files", "--error-unmatch", f) !== null);
  const added = {};
  for (const f of logs) {
    added[f] = (git(d, "diff", "--no-color", "-U0", "--", f) || "").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1));
    kg("restore", "--", f);
  }
  const rest = files.filter((f) => !logs.includes(f));
  if (rest.length) {
    const st = kg("stash", "push", "-q", "--include-untracked", "-m", `doctor: ${id}`, "--", ...rest);
    if (st.status !== 0) { say(`Couldn't move ${id}'s files: ${st.stderr.trim()}`); continue; }
  }
  const sw = kg("switch", "-q", b);
  if (sw.status !== 0) { // put everything back where it was
    for (const [f, lines] of Object.entries(added)) if (lines.length) appendFileSync(join(d, f), lines.join("\n") + "\n");
    if (rest.length) kg("stash", "pop", "-q");
    say(`Couldn't switch to '${b}' to move ${id}'s changes (${sw.stderr.trim()}); left them on '${from}'.`);
    continue;
  }
  for (const [f, lines] of Object.entries(added)) if (lines.length) appendFileSync(join(d, f), lines.join("\n") + "\n");
  if (rest.length && kg("stash", "pop", "-q").status !== 0) { say(`Moved ${id}'s files toward '${b}' but some conflict there; they're kept in git stash. Ask the human.`); continue; }
  kg("add", "--", ...files);
  kg("commit", "-q", "-m", `${id}: files moved from ${from}`, "--", ...files);
  say(`Moved ${id}'s uncommitted changes from '${from}' to its branch '${b}' and committed them.`);
}

// 3. Active card: be on its branch, with stable knowledge in.
const role = currentRole(root);
if (role.startsWith("card:")) {
  const id = role.slice(5);
  const b = cardKnowledgeBranch(root, id);
  if (b && (on() !== b || Number(git(d, "rev-list", "--count", `${b}..main`) || 0) > 0)) {
    if (fix) { const e = enterCardKnowledge(root, id); say(e.ok ? `${id}: ${e.msg}.` : e.msg); }
    else say(`${id} is active: the knowledge repo should be on '${b}' (now '${on()}') with stable knowledge merged in.`);
  }
}

const left = dirty();
if (left.length) say(`Still uncommitted on '${on()}' (left for you or the card that owns them): ${left.join(", ")}`);
if (!said.length) console.log(`Knowledge repo OK: on '${on()}', nothing uncommitted.`);
