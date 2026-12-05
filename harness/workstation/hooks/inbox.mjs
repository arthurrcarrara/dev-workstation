#!/usr/bin/env node
// Delivers what the human did in the workstation console to the Claude session.
//   UserPromptSubmit: pending items are added to the context of the message they just sent.
//   Stop:             if items are pending when Claude is about to stop, Claude keeps going with them,
//                     so an approval or answer given in the console is picked up without typing.
// Items are marked delivered once handed over, so nothing is delivered twice and Stop can't loop.
import { existsSync, writeSync } from "node:fs";
import { join } from "node:path";
import { readStdin, projectRoot, takeInbox, inboxText } from "./lib.mjs";

const input = readStdin();
const root = projectRoot(input);
if (!existsSync(join(root, ".workstation", "policy.json"))) process.exit(0);

if (!["Stop", "UserPromptSubmit"].includes(input.hook_event_name)) process.exit(0); // subagents don't take the human's messages
const items = takeInbox(root);
if (!items.length) process.exit(0);
const text = inboxText(items);

if (input.hook_event_name === "Stop") {
  writeSync(1, JSON.stringify({ decision: "block", reason: text }));
} else {
  writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } }));
}
process.exit(0);
