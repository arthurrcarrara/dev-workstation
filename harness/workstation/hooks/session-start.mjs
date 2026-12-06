#!/usr/bin/env node
// SessionStart: merge the knowledge of finished cards whose code has shipped (see
// sync-knowledge.mjs), so nobody has to remember merge-knowledge.mjs. Never blocks a session.
import { existsSync, writeSync } from "node:fs";
import { join } from "node:path";
import { readStdin, projectRoot, syncKnowledge, currentRole, enterCardKnowledge } from "./lib.mjs";

try {
  const input = readStdin();
  const root = projectRoot(input);
  if (existsSync(join(root, ".workstation", "policy.json"))) {
    const { results = [] } = syncKnowledge(root);
    const role = currentRole(root);
    const entered = role.startsWith("card:") ? enterCardKnowledge(root, role.slice(5)) : { msg: null };
    const lines = results.filter((r) => r.merged || r.state === "closed" || (r.state === "merged" && !r.merged)).map((r) => r.msg);
    if (entered.msg) lines.push(`${role.slice(5)}: ${entered.msg}`);
    if (entered.ok === false) lines.push(entered.msg);
    if (lines.length) writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: `Workstation knowledge sync:\n- ${lines.join("\n- ")}\nMention this to the human in one line when you first reply.` } }));
  }
} catch {}
process.exit(0);
