#!/usr/bin/env node
// Set the active role the hooks enforce (one active card per project).
//   node .workstation/bin/set-role.mjs card CARD-12
//   node .workstation/bin/set-role.mjs rule-extractor | recipe-extractor | doc-sync
//   node .workstation/bin/set-role.mjs session        (clears the role)
import { writeFileSync, rmSync, mkdirSync } from "node:fs";
import { rootOrExit, ws, enterCardKnowledge } from "../hooks/lib.mjs";

const [kind, id] = process.argv.slice(2);
const VALID = ["card", "rule-extractor", "recipe-extractor", "doc-sync", "session"];
if (!VALID.includes(kind) || (kind === "card" && !/^[\w-]+$/.test(id || ""))) {
  console.error(`Usage: set-role.mjs <${VALID.join("|")}> [CARD-ID]`);
  process.exit(1);
}
const root = rootOrExit();
const w = ws(root);
if (kind === "card") {
  const e = enterCardKnowledge(root, id);
  if (!e.ok) { console.error(e.msg); process.exit(1); }
  if (e.msg) console.log(e.msg + ".");
}
mkdirSync(w.state, { recursive: true });
if (kind === "session") {
  rmSync(w.role, { force: true });
  console.log("Role cleared (session).");
} else {
  const role = kind === "card" ? `card:${id}` : kind;
  writeFileSync(w.role, role + "\n");
  console.log(`Role set: ${role}`);
}
