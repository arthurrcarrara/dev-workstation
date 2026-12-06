#!/usr/bin/env node
// The interactive console: a small local server for the human (run it in your own terminal).
//   node .workstation/bin/serve.mjs [--port 4777] [--open]
// It serves the console live (the page updates when the session changes knowledge) and turns its
// buttons into actions: approve a plan, answer a decision, review a spec, doc, rule, recipe, ADR or
// diagram, merge knowledge, reset the loop guard, set a debt's status, send the session a message.
// Things for Claude go to the inbox (state/inbox.jsonl); hooks/inbox.mjs hands them to the session.
//
// Safety: it listens on 127.0.0.1 only; a secret made at start-up (never written to disk) is
// required, carried in a SameSite=Strict cookie; requests must come from the console's own
// origin and Host; actions are a fixed list that run the workstation's own scripts. It never
// pushes, never touches code or protected branches. Agents can't start it or call it (bash-guard).
import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawnSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, watch, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { rootOrExit, ws, git, currentRole, addToInbox, addReview, readInbox, writeInbox, lockProvenRules } from "../hooks/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = rootOrExit();
const w = ws(root);
const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const firstPort = Number(opt("--port", process.env.WS_PORT || 4777));
const token = randomBytes(24).toString("base64url");
let port = firstPort;

// ---------- helpers ----------
const node = (script, a = [], extraEnv = {}) =>
  spawnSync("node", [join(here, `${script}.mjs`), ...a], { cwd: root, encoding: "utf8", env: { ...process.env, ...extraEnv }, maxBuffer: 64 * 1024 * 1024 });
const out = (r) => `${r.stdout || ""}${r.stderr || ""}`.trim();
const send = (res, code, body, type = "application/json; charset=utf-8", headers = {}) => {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", ...headers });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const same = (a, b) => { const x = Buffer.from(String(a || "")), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const cookie = (req) => Object.fromEntries((req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p.length === 2));
const hostOk = (req) => [`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host);
const originOk = (req) => !req.headers.origin || [`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin);
const authed = (req) => same(cookie(req).ws_t, token);
const readBody = (req) => new Promise((ok, bad) => {
  let n = 0; const chunks = [];
  req.on("data", (c) => { n += c.length; if (n > 64 * 1024) { bad(new Error("too large")); req.destroy(); } else chunks.push(c); });
  req.on("end", () => { try { ok(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { bad(new Error("bad JSON")); } });
});
const text = (v, max = 4000) => String(v ?? "").replace(/\r/g, "").trim().slice(0, max);
const listMd = (d) => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".md")) : []);
const activeCard = () => { const r = currentRole(root); return r.startsWith("card:") ? r.slice(5) : null; };
const cardExists = (id) => /^CARD-\d+$/.test(id) && existsSync(join(w.cards, id, "spec.md"));
const fail = (msg) => { const e = new Error(msg); e.user = true; throw e; };

// ---------- edits the human makes through the console ----------
// Returns the rule's file, or null when its status wasn't one of `from` (left as it was).
function setRuleStatus(ruleId, status, from = null) {
  const dir = join(w.knowledge, "rules");
  for (const f of listMd(dir)) {
    const p = join(dir, f), src = readFileSync(p, "utf8");
    const lines = src.split("\n");
    const i = lines.findIndex((l) => new RegExp(`^\\|\\s*${ruleId.replace(/[-]/g, "\\-")}\\s*\\|`).test(l));
    if (i < 0) continue;
    const cells = lines[i].split("|").slice(1, -1).map((c) => c.trim());
    while (cells.length < 4) cells.push("");
    if (cells[3] === "locked") fail(`${ruleId} is locked; it changes only through a card.`);
    if (from && !from.includes(cells[3])) return null;
    cells[3] = status;
    lines[i] = `| ${cells.join(" | ")} |`;
    writeFileSync(p, lines.join("\n"));
    return `knowledge/rules/${f}`;
  }
  fail(`No rule ${ruleId} in knowledge/rules/.`);
}
function setDebtStatus(id, status) {
  const dir = join(w.knowledge, "debt");
  const f = listMd(dir).find((x) => x.startsWith(`${id}-`) || x === `${id}.md`);
  if (!f) fail(`No debt item ${id}.`);
  const p = join(dir, f), src = readFileSync(p, "utf8");
  const next = /^- \*\*Status:\*\*.*$/m.test(src) ? src.replace(/^- \*\*Status:\*\*.*$/m, `- **Status:** ${status}`) : src.replace(/^(# .*\n)/, `$1\n- **Status:** ${status}\n`);
  writeFileSync(p, next);
}

// What the human can do. Each returns { ok, note } and may queue a message for the session.
const KINDS = ["spec", "plan", "doc", "adr", "rule", "recipe", "diagram", "debt"];
const ACTIONS = {
  "approve-plan"({ card }) {
    if (!cardExists(card)) fail(`Unknown card ${card}.`);
    node("card-log", [card, "plan-approved", "by=console"]);
    addReview(root, { kind: "plan", id: card, verdict: "approve" });
    addToInbox(root, { kind: "approve-plan", card, message: `Plan for ${card} approved in the console (plan-approved is already logged). Go ahead and build.` });
    return { note: `Plan for ${card} approved. The session builds on its next turn.` };
  },
  "change-plan"({ card, note }) {
    if (!cardExists(card)) fail(`Unknown card ${card}.`);
    if (!text(note)) fail("Say what should change.");
    node("card-log", [card, "human-intervention", "reason=plan-changed"]);
    addReview(root, { kind: "plan", id: card, verdict: "changes", note: text(note) });
    addToInbox(root, { kind: "change-plan", card, message: `Change the plan for ${card}: ${text(note)}\nThen show me the updated plan for approval.` });
    return { note: "Change request sent to the session." };
  },
  "answer-decision"({ id, answer }) {
    if (!/^DEC-\d+$/.test(id) || !listMd(join(w.knowledge, "decisions", "open")).some((f) => f.startsWith(`${id}-`) || f === `${id}.md`)) fail(`${id} isn't an open decision.`);
    if (!text(answer)) fail("Write your decision first.");
    addReview(root, { kind: "decision", id, verdict: "answer", note: text(answer) });
    addToInbox(root, { kind: "answer-decision", target: id, message: `Decision ${id}: ${text(answer)}\nRecord it (resolve the DEC, write an ADR if it's a lasting decision) and continue.` });
    return { note: `Answer for ${id} sent to the session.` };
  },
  review({ kind, id, verdict, note, label }) {
    if (!KINDS.includes(kind)) fail(`Can't review '${kind}'.`);
    if (!["approve", "changes", "comment"].includes(verdict)) fail("Verdict must be approve, changes or comment.");
    id = text(id, 300); label = text(label, 300) || `${kind} ${id}`; note = text(note);
    if (!id) fail("Nothing to review.");
    if (verdict !== "approve" && !note) fail(verdict === "changes" ? "Say what should change." : "Write the comment first.");
    let extra = "";
    if (verdict === "approve" && kind === "recipe") {
      const r = node("confirm-recipe", [id, "--by", "human"]);
      if (r.status !== 0) fail(`Can't confirm ${id} yet:\n${out(r)}`);
      extra = " (now confirmed)";
    }
    // Approving a draft rule confirms it; if every recipe citing it is already proven, it locks too.
    // Superseded and constraint rules keep their status: the approval is recorded, nothing more.
    if (verdict === "approve" && kind === "rule") {
      if (setRuleStatus(id, "confirmed", ["draft", "confirmed", ""])) extra = lockProvenRules(root, { only: [id] }).length ? " (now confirmed and locked: its recipes are proven)" : " (now confirmed)";
    }
    addReview(root, { kind, id, verdict, ...(note ? { note } : {}), label });
    const msg = verdict === "approve" ? `I approved ${label}${extra}.${note ? ` ${note}` : ""}` : verdict === "changes" ? `Please change ${label}: ${note}` : `A comment on ${label}: ${note}`;
    addToInbox(root, { kind: "review", target: `${kind}:${id}`, verdict, message: msg });
    return { note: verdict === "approve" ? `Approved${extra}.` : "Sent to the session." };
  },
  "debt-status"({ id, status }) {
    if (!/^DEBT-\d+$/.test(id) || !["open", "scheduled", "paid"].includes(status)) fail("Unknown debt item or status.");
    setDebtStatus(id, status);
    addReview(root, { kind: "debt", id, verdict: `status:${status}` });
    return { note: `${id} is now ${status}.` };
  },
  "merge-knowledge"({ branch, discard }) {
    if (!/^[\w./-]+$/.test(branch || "") || !git(w.dir, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)) fail(`No knowledge branch ${branch}.`);
    const r = node("merge-knowledge", [branch, ...(discard ? ["--discard"] : [])]);
    if (r.status !== 0) fail(out(r) || "Merge failed.");
    return { note: out(r).split("\n").pop() };
  },
  "reset-guard"() {
    const r = node("reset-guard");
    const card = activeCard();
    addToInbox(root, { kind: "reset-guard", message: `I reset the loop guard.${card ? ` Continue ${card}.` : ""}` });
    return { note: out(r) };
  },
  message({ text: t }) {
    if (!text(t)) fail("Write a message first.");
    addToInbox(root, { kind: "message", message: text(t) });
    return { note: "Sent to the session." };
  },
  "cancel-inbox"({ id }) {
    const all = readInbox(root);
    if (!all.some((i) => i.id === id && i.status === "pending")) fail("That message was already delivered.");
    writeInbox(root, all.filter((i) => i.id !== id));
    return { note: "Withdrawn." };
  },
};

// ---------- live updates ----------
const clients = new Set();
let timer = null;
const notify = () => { clearTimeout(timer); timer = setTimeout(() => { for (const c of clients) c.write(`event: change\ndata: ${Date.now()}\n\n`); }, 300); };
try {
  watch(w.dir, { recursive: true }, (_e, f) => {
    const p = String(f || "").split("\\").join("/");
    if (!p || p.startsWith(".git/") || p === ".git" || p.startsWith("state/console") || p.startsWith("state/loop-") || p.endsWith(".tmp")) return;
    notify();
  });
} catch (e) { console.error(`Live updates are off (${e.message}). Reload the page to refresh.`); }
setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 25000).unref();

// ---------- HTTP ----------
const server = createServer(async (req, res) => {
  try {
    if (!hostOk(req)) return send(res, 421, { error: "Wrong host." });
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === "GET" && url.pathname === "/" && url.searchParams.has("t")) {
      if (!same(url.searchParams.get("t"), token)) return send(res, 403, "Wrong or old link. Use the one serve.mjs printed.", "text/plain; charset=utf-8");
      return send(res, 303, "", "text/plain", { Location: "/", "Set-Cookie": `ws_t=${token}; HttpOnly; SameSite=Strict; Path=/` });
    }
    if (!authed(req)) return send(res, 403, "Open the console with the link serve.mjs printed in your terminal.", "text/plain; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/") {
      const r = node("gen-console", ["--stdout"], { WS_SERVE: "1" });
      return r.status === 0 ? send(res, 200, r.stdout, "text/html; charset=utf-8") : send(res, 500, out(r), "text/plain; charset=utf-8");
    }
    if (req.method === "GET" && url.pathname === "/data") {
      const r = node("gen-console", ["--json"], { WS_SERVE: "1" });
      return r.status === 0 ? send(res, 200, r.stdout) : send(res, 500, { error: out(r) });
    }
    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 2000\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/action") {
      if (!originOk(req) || req.headers["x-workstation"] !== "1") return send(res, 403, { error: "Not from the console." });
      const body = await readBody(req);
      const act = ACTIONS[body.type];
      if (!act) return send(res, 400, { error: `Unknown action ${body.type}.` });
      const result = act(body);
      console.log(`${new Date().toLocaleTimeString()}  ${body.type}${body.card ? " " + body.card : ""}${body.id ? " " + body.id : ""}${body.verdict ? " " + body.verdict : ""}`);
      notify();
      return send(res, 200, { ok: true, ...result });
    }
    send(res, 404, { error: "Not found." });
  } catch (e) {
    send(res, e.user ? 400 : 500, { error: e.message });
  }
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE" && port < firstPort + 10) { port++; server.listen(port, "127.0.0.1"); }
  else { console.error(e.message); process.exit(1); }
});
server.listen(port, "127.0.0.1", () => {
  const link = `http://127.0.0.1:${port}/?t=${token}`;
  console.log(`Workstation console for ${root}\n\n  ${link}\n\nOpen it in your browser (the link carries this run's secret; don't share it). Ctrl+C to stop.`);
  if (args.includes("--open")) {
    const opener = existsSync("/proc/sys/fs/binfmt_misc/WSLInterop") || process.env.WSL_DISTRO_NAME ? ["cmd.exe", ["/c", "start", "", link.replace(/&/g, "^&")]] : process.platform === "darwin" ? ["open", [link]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", link]] : ["xdg-open", [link]];
    try { spawn(opener[0], opener[1], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
  }
});
