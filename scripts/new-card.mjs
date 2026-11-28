#!/usr/bin/env node
// Scaffold a card from cards/_TEMPLATE.
//   node scripts/new-card.mjs CARD-12 --type modernize --title "Cart total rewrite"
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadProject, logCardEvent, loadPolicy, gitContext, checkGit } from "../.claude/hooks/lib.mjs";

const args = process.argv.slice(2);
const id = args[0];
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const type = opt("--type");
const title = opt("--title") || "<title>";
const root = process.cwd();
const types = Object.keys(loadProject(root).profile.cardTypes);

if (!/^[\w-]+$/.test(id || "") || id === "_TEMPLATE") {
  console.error(`Usage: new-card.mjs <CARD-ID> --type <${types.join("|")}> [--title "..."]`);
  process.exit(1);
}
if (type && !types.includes(type)) {
  console.error(`Unknown type '${type}'. Profile types: ${types.join(", ")}`);
  process.exit(1);
}
const gitReason = checkGit(loadPolicy(root), gitContext(root), "session");
if (gitReason) {
  console.error(`${gitReason}\nCards start on their own branch: node scripts/start-card.mjs ${id} --type <type>`);
  process.exit(1);
}
const dir = join(root, "cards", id);
if (existsSync(dir)) {
  console.error(`cards/${id} already exists.`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const tpl = join(root, "cards", "_TEMPLATE");
for (const f of readdirSync(tpl)) {
  let text = readFileSync(join(tpl, f), "utf8").replaceAll("CARD-000", id);
  if (f === "spec.md") {
    text = text.replace(/^type: .*$/m, `type: ${type || types.join(" | ")}`).replace("<title>", title);
  }
  writeFileSync(join(dir, f), text);
}
logCardEvent(root, `card:${id}`, "created", { type: type || null });
console.log(`Created cards/${id}/ (${type || "type not set"}). Next: /work-card ${id}`);
