#!/usr/bin/env node
// Run the project's sensors (profile defaults + workstation.config.json overrides).
//   node scripts/run-sensors.mjs              all configured sensors
//   node scripts/run-sensors.mjs test,lint    only these
// Unconfigured (null) sensors are reported, not failed. Exit 1 if any configured sensor fails.
import { spawnSync } from "node:child_process";
import { loadProject } from "../.claude/hooks/lib.mjs";

const root = process.cwd();
const { profile, sensors } = loadProject(root);
const only = process.argv[2]?.split(",");
let failed = 0;

for (const [name, cmd] of Object.entries(sensors)) {
  if (only && !only.includes(name)) continue;
  if (!cmd) {
    console.log(`SKIP  ${name}  (not configured in profile '${profile.name}' or workstation.config.json)`);
    continue;
  }
  const r = spawnSync(cmd, { shell: true, cwd: root, stdio: "inherit" });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  $ ${cmd}`);
}
process.exit(failed ? 1 : 0);
