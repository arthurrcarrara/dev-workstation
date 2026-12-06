#!/usr/bin/env node
// Record a pipeline event for a card (feeds card-report.mjs and the console).
//   node .workstation/bin/card-log.mjs CARD-12 <event> [key=value ...]
// Events: stage, plan-approved, human-intervention, task-done, sensor-fail, review,
//         decision-opened, debt-created, done, aborted   (created and loop-trip are automatic)
//
// Knowledge is saved automatically (policy.json → knowledge):
//   autoCommit  after every stage, plan approval, done or abort, the card's knowledge is committed
//               on its own knowledge branch, so nothing sits unsaved
//   autoMerge   on done: "discover" merges discover cards into stable knowledge right away,
//               "always" merges every card, false leaves merging to the human
import { existsSync } from "node:fs";
import { join } from "node:path";
import { rootOrExit, ws, logCardEvent, loadPolicy, cardSpec, knowledgeSettings, commitKnowledge, mergeKnowledge, enterCardKnowledge } from "../hooks/lib.mjs";

const EVENTS = ["stage", "plan-approved", "human-intervention", "task-done", "sensor-fail", "review", "decision-opened", "debt-created", "done", "aborted"];
const SAVE_ON = ["stage", "plan-approved", "done", "aborted"];
const [id, event, ...kv] = process.argv.slice(2);
const root = rootOrExit();
if (!id || !EVENTS.includes(event)) {
  console.error(`Usage: card-log.mjs <CARD-ID> <${EVENTS.join("|")}> [key=value ...]`);
  process.exit(1);
}
{ // Log into the card's own knowledge branch, whatever left the repo elsewhere.
  const e = enterCardKnowledge(root, id);
  if (!e.ok) { console.error(e.msg); process.exit(1); }
  if (e.msg) console.log(e.msg + ".");
}
if (!existsSync(join(ws(root).cards, id))) {
  console.error(`Card ${id} does not exist.`);
  process.exit(1);
}
const detail = Object.fromEntries(kv.map((p) => {
  const [k, ...v] = p.split("=");
  const val = v.join("=");
  return [k, /^\d+$/.test(val) ? Number(val) : val];
}));
logCardEvent(root, `card:${id}`, event, detail);
console.log(`Logged ${event} for ${id}.`);

const k = knowledgeSettings(loadPolicy(root));
const spec = cardSpec(root, id) || {};
if (k.autoCommit && SAVE_ON.includes(event) && spec.branch) {
  const label = event === "stage" ? `stage ${detail.name ?? ""}`.trim() : event;
  console.log(commitKnowledge(root, spec.branch, `${id}: ${label}`));
}
const mergeIt = k.autoMerge === "always" || (k.autoMerge === "discover" && spec.type === "discover");
if (event === "done" && mergeIt && spec.branch) {
  if (!k.autoCommit) console.log(commitKnowledge(root, spec.branch, `${id}: done`));
  console.log(mergeKnowledge(root, spec.branch).msg);
}
