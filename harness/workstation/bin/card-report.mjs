#!/usr/bin/env node
// Pilot metrics across all cards, from cards/<ID>/log.jsonl.
//   node .workstation/bin/card-report.mjs          table
//   node .workstation/bin/card-report.mjs --json   machine-readable
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { readFrontMatter } from "../hooks/lib.mjs";

const root = (await import("../hooks/lib.mjs")).rootOrExit();
const cardsDir = join(root, ".workstation", "cards");
const ids = existsSync(cardsDir) ? readdirSync(cardsDir).filter((d) => d !== "_TEMPLATE" && existsSync(join(cardsDir, d, "log.jsonl"))) : [];

const rows = ids.map((id) => {
  const ev = readFileSync(join(cardsDir, id, "log.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const count = (e) => ev.filter((x) => x.event === e).length;
  const reviews = ev.filter((x) => x.event === "review");
  const first = ev.find((x) => x.event === "stage" || x.event === "created");
  const done = ev.find((x) => x.event === "done");
  const hours = first && done ? Math.round(((new Date(done.at) - new Date(first.at)) / 36e5) * 10) / 10 : null;
  return {
    id,
    type: readFrontMatter(join(cardsDir, id, "spec.md"))?.type ?? "?",
    status: ((e) => (e && e.event !== "stage" ? e.event : "open"))([...ev].reverse().find((x) => ["stage", "done", "aborted"].includes(x.event))),
    hours,
    reviewRounds: reviews.length,
    firstReviewClean: reviews.length ? (reviews[0].mustFix ?? 0) === 0 : null,
    mustFix: reviews.reduce((s, r) => s + (r.mustFix ?? 0), 0),
    interventions: count("human-intervention"),
    loopTrips: count("loop-trip"),
    sensorFails: count("sensor-fail"),
    decisions: count("decision-opened"),
    debt: count("debt-created"),
  };
});

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(rows, null, 2));
  process.exit(0);
}
if (!rows.length) {
  console.log("No card logs yet.");
  process.exit(0);
}
const cols = ["id", "type", "status", "hours", "reviewRounds", "firstReviewClean", "mustFix", "interventions", "loopTrips", "sensorFails", "decisions", "debt"];
const cell = (v) => (v === null ? "-" : v === true ? "yes" : v === false ? "no" : String(v));
console.log("| " + cols.join(" | ") + " |\n|" + cols.map(() => "---").join("|") + "|");
for (const r of rows) console.log("| " + cols.map((c) => cell(r[c])).join(" | ") + " |");
const doneRows = rows.filter((r) => r.status === "done");
const clean = rows.filter((r) => r.firstReviewClean === true).length;
const reviewed = rows.filter((r) => r.firstReviewClean !== null).length;
console.log(`\n${doneRows.length}/${rows.length} done · first review clean ${clean}/${reviewed} · interventions ${rows.reduce((s, r) => s + r.interventions, 0)} · loop trips ${rows.reduce((s, r) => s + r.loopTrips, 0)}`);
