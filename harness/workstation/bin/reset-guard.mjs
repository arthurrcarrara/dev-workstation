#!/usr/bin/env node
// Clear loop-guard counters (human, after looking at why the agent was looping).
import { readdirSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { rootOrExit, ws } from "../hooks/lib.mjs";

const { state } = ws(rootOrExit());
if (existsSync(state)) for (const f of readdirSync(state)) if (f.startsWith("loop-")) rmSync(join(state, f));
console.log("Loop-guard state cleared.");
