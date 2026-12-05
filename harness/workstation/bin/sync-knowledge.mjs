#!/usr/bin/env node
// Merge the knowledge of finished cards whose code has shipped. Safe for agents and humans:
// it only reads GitHub (gh pr list) or git, and merges a card's knowledge branch into stable
// only when that card's PR is merged (or its pushed branch is in the remote's default branch).
// A PR closed without merging is reported, never discarded for you.
// Runs by itself at session start (SessionStart hook) and before a new card starts.
//   node .workstation/bin/sync-knowledge.mjs          report every finished card's status
//   node .workstation/bin/sync-knowledge.mjs --quiet  print only what changed or needs you
import { rootOrExit, syncKnowledge } from "../hooks/lib.mjs";

const quiet = process.argv.includes("--quiet");
const { skipped, results } = syncKnowledge(rootOrExit());
if (skipped) {
  if (!quiet) console.log(`Knowledge sync skipped: ${skipped}.`);
  process.exit(0);
}
const shown = quiet ? results.filter((r) => r.merged || r.state === "closed" || (r.state === "merged" && !r.merged)) : results;
if (!shown.length && !quiet) console.log("Knowledge sync: no finished cards waiting.");
for (const r of shown) console.log(r.msg);
