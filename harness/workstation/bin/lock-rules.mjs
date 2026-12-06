#!/usr/bin/env node
// Lock every confirmed rule whose citing recipes are all proven (locked), and fill in "Proven by".
// prove.mjs does this for the rules a recipe cites each time it locks one; run this to catch up
// rules proven before that existed, or after confirming rules by hand.
//   node .workstation/bin/lock-rules.mjs            lock them
//   node .workstation/bin/lock-rules.mjs --check    only list them
import { rootOrExit, lockProvenRules } from "../hooks/lib.mjs";

const check = process.argv.includes("--check");
const done = lockProvenRules(rootOrExit(), { dryRun: check });
for (const x of done) console.log(`${x.id}: ${check ? "can be locked" : "locked"} (proven by ${x.by.join(", ")}) · ${x.file}`);
console.log(done.length ? `${done.length} rule${done.length === 1 ? "" : "s"} ${check ? "can be locked" : "locked"}.` : "No confirmed rule is waiting to be locked.");
