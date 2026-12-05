#!/usr/bin/env node
// Record a pipeline event for a card (feeds card-report.mjs).
//   node .workstation/bin/card-log.mjs CARD-12 <event> [key=value ...]
// Events: stage, plan-approved, human-intervention, task-done, sensor-fail, review,
//         decision-opened, debt-created, done, aborted   (created and loop-trip are automatic)
import { existsSync } from "node:fs";
import { join } from "node:path";
import { rootOrExit, ws, logCardEvent } from "../hooks/lib.mjs";

const EVENTS = ["stage", "plan-approved", "human-intervention", "task-done", "sensor-fail", "review", "decision-opened", "debt-created", "done", "aborted"];
const [id, event, ...kv] = process.argv.slice(2);
const root = rootOrExit();
if (!id || !EVENTS.includes(event)) {
  console.error(`Usage: card-log.mjs <CARD-ID> <${EVENTS.join("|")}> [key=value ...]`);
  process.exit(1);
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
