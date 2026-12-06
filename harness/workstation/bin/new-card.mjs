#!/usr/bin/env node
// Scaffold a card in .workstation/cards from the template. Usually called by start-card.mjs.
//   node .workstation/bin/new-card.mjs [CARD-ID] --type <type> --branch <branch> [--title "..."]
// Without an id, the next free CARD-<n> is used. Prints the id.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { rootOrExit, ws, loadProject, logCardEvent, git } from "../hooks/lib.mjs";

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const root = rootOrExit();
const w = ws(root);
const types = Object.keys(loadProject(root).profile.cardTypes);
const type = opt("--type");
const branch = opt("--branch");
const title = opt("--title") || "<title>";

const nextId = () => {
  // Cards live on their own knowledge branches, so count every branch, not just this checkout.
  const n = existsSync(w.cards) ? readdirSync(w.cards).map((d) => Number(d.match(/^CARD-(\d+)$/)?.[1] || 0)) : [];
  const refs = (git(w.dir, "for-each-ref", "refs/heads", "--format=%(refname:short)") || "").split("\n").filter(Boolean);
  for (const b of refs) for (const f of (git(w.dir, "ls-tree", "--name-only", `${b}:cards`) || "").split("\n")) n.push(Number(f.match(/^CARD-(\d+)$/)?.[1] || 0));
  return `CARD-${Math.max(0, ...n) + 1}`;
};
const id = args[0] && !args[0].startsWith("--") ? args[0] : nextId();

if (!/^[\w-]+$/.test(id) || !types.includes(type) || !branch) {
  console.error(`Usage: new-card.mjs [CARD-ID] --type <${types.join("|")}> --branch <branch> [--title "..."]`);
  process.exit(1);
}
const dir = join(w.cards, id);
if (existsSync(dir)) {
  console.error(`Card ${id} already exists.`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const tpl = join(w.templates, "card");
for (const f of readdirSync(tpl)) {
  let text = readFileSync(join(tpl, f), "utf8").replaceAll("CARD-000", id);
  if (f === "spec.md") text = text.replace(/^type: .*$/m, `type: ${type}`).replace(/^branch: .*$/m, `branch: ${branch}`).replace("<title>", title);
  writeFileSync(join(dir, f), text);
}
logCardEvent(root, `card:${id}`, "created", { type, branch });
console.log(id);
