#!/usr/bin/env node
// Clear loop-guard counters (after a human has looked at why the agent was looping).
import { rmSync } from "node:fs";
import { join } from "node:path";

rmSync(join(process.cwd(), ".workstation", "state"), { recursive: true, force: true });
console.log("Loop-guard state cleared.");
