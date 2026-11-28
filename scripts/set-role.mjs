#!/usr/bin/env node
// Set the active role the boundary hook enforces.
//   node scripts/set-role.mjs card CARD-123
//   node scripts/set-role.mjs legacy-inspector
//   node scripts/set-role.mjs recipe-extractor
//   node scripts/set-role.mjs doc-sync
//   node scripts/set-role.mjs session        (clears the role)
import { writeFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const [kind, id] = process.argv.slice(2);
const VALID = ["card", "legacy-inspector", "recipe-extractor", "doc-sync", "session"];
if (!VALID.includes(kind) || (kind === "card" && !/^[\w-]+$/.test(id || ""))) {
  console.error(`Usage: set-role.mjs <${VALID.join("|")}> [CARD-ID]`);
  process.exit(1);
}
const dir = join(process.cwd(), ".workstation");
mkdirSync(dir, { recursive: true });
const file = join(dir, "role");
if (kind === "session") {
  rmSync(file, { force: true });
  console.log("Role cleared (session).");
} else {
  const role = kind === "card" ? `card:${id}` : kind;
  writeFileSync(file, role + "\n");
  console.log(`Role set: ${role}`);
}
