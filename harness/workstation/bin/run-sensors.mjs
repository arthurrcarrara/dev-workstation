#!/usr/bin/env node
// Run the project's sensors (profile defaults + .workstation/config.json overrides) in the
// checkout where the code is: the active card's branch, or --card <ID>, or --in <dir>.
//   node .workstation/bin/run-sensors.mjs [test,lint] [--card CARD-12 | --in <dir>]
import { spawnSync } from "node:child_process";
import { rootOrExit, loadProject, currentRole, cardBranch, checkoutOf, toolEnv } from "../hooks/lib.mjs";

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const root = rootOrExit();
const role = currentRole(root);
const card = opt("--card") || (role.startsWith("card:") ? role.slice(5) : null);
const where = opt("--in") || (card && checkoutOf(root, cardBranch(root, card))) || root;
const only = args.find((a) => !a.startsWith("--") && a !== opt("--card") && a !== opt("--in"))?.split(",");
const { profile, sensors } = loadProject(root);
let failed = 0;
const { env, dirs } = toolEnv(root, where);
console.log(`Sensors in ${where}${dirs.length ? ` (tools from ${dirs.map((d) => d.slice(where.length + 1)).join(", ")})` : ""}`);
for (const [name, cmd] of Object.entries(sensors)) {
  if (only && !only.includes(name)) continue;
  if (!cmd) {
    console.log(`SKIP  ${name}  (not configured in profile '${profile.name}' or .workstation/config.json)`);
    continue;
  }
  const r = spawnSync(cmd, { shell: true, cwd: where, stdio: "inherit", env });
  if (r.status !== 0) failed++;
  console.log(`${r.status === 0 ? "PASS" : "FAIL"}  ${name}  $ ${cmd}`);
}
process.exit(failed ? 1 : 0);
