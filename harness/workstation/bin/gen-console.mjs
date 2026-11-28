#!/usr/bin/env node
// Generate the workstation console: one self-contained HTML page with every document
// (cards, recipes, business rules, decisions, debt, metrics, boundaries) and a "Next" panel
// that says what to do now, with ready-to-paste messages for the Claude session.
//   node .workstation/bin/gen-console.mjs            writes .workstation/state/console.html
//   node .workstation/bin/gen-console.mjs --out <f>  writes elsewhere
// The page is static: buttons copy messages; paste them into the session.
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { spawnSync } from "node:child_process";
import {
  rootOrExit, ws, loadPolicy, loadProject, currentRole, readFrontMatter, readClaims, git,
  listRecipes, readRecipe, checkoutOf,
} from "../hooks/lib.mjs";

const root = rootOrExit();
const w = ws(root);
const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : join(w.state, "console.html");
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);
const list = (d, ext = ".md") => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(ext) && !f.startsWith(".")).sort() : []);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const node = (script, a) => spawnSync("node", [join(w.dir, "bin", `${script}.mjs`), ...a], { cwd: root, encoding: "utf8" });

// ---------- minimal markdown ----------
function md(src) {
  if (!src) return "";
  const text = src.replace(/^---\n[\s\S]*?\n---\n?/, "").replace(/<!--[\s\S]*?-->/g, "");
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/^\[ \] /, '<span class="box">☐</span> ')
      .replace(/^\[x\] /i, '<span class="box done">☑</span> ');
  const lines = text.split("\n");
  let html = "";
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) {
      let code = "";
      while (++i < lines.length && !/^```/.test(lines[i])) code += lines[i] + "\n";
      html += `<pre><code>${esc(code)}</code></pre>`;
    } else if (/^#{1,6} /.test(l)) {
      const n = Math.min(l.match(/^#+/)[0].length + 2, 6);
      html += `<h${n}>${inline(l.replace(/^#+ /, ""))}</h${n}>`;
    } else if (/^\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r) => !/^\|[\s|:-]+\|$/.test(r));
      html += "<table><thead><tr>" + cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>" +
        body.slice(1).map((r) => "<tr>" + cells(r).map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>").join("") + "</tbody></table>";
    } else if (/^\s*([-*]|\d+\.) /.test(l)) {
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.) /, ""));
      i--;
      html += "<ul>" + items.map((x) => `<li>${inline(x)}</li>`).join("") + "</ul>";
    } else if (/^>\s?/.test(l)) html += `<blockquote>${inline(l.replace(/^>\s?/, ""))}</blockquote>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
  }
  return html;
}

// ---------- data ----------
const policy = loadPolicy(root);
const { cfg, profile } = loadProject(root);
const role = currentRole(root);
const activeId = role.startsWith("card:") ? role.slice(5) : null;
const kBranch = git(w.dir, "symbolic-ref", "--short", "HEAD");
const project = basename(root);

const cards = list(w.cards, "").filter((d) => existsSync(join(w.cards, d, "spec.md"))).map((id) => {
  const dir = join(w.cards, id);
  const fm = readFrontMatter(join(dir, "spec.md")) || {};
  const log = (read(join(dir, "log.jsonl")) || "").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const lastStage = [...log].reverse().find((e) => e.event === "stage")?.name;
  const status = log.some((e) => e.event === "done") ? "done" : log.some((e) => e.event === "aborted") ? "aborted" : lastStage || "intake";
  const tasks = (read(join(dir, "tasks.md")) || "").split("\n").filter((l) => /^\|\s*\d+\s*\|/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  const title = (read(join(dir, "spec.md")) || "").match(/^# (.+)$/m)?.[1] || id;
  const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  return {
    id, dir, fm, log, status, tasks, title,
    recipes: asList(fm.recipes), keeps: asList(fm.keeps), decisions: asList(fm.decisions),
    claims: (readClaims(root, id) || []).filter((g) => !g.includes("<")),
    checkout: fm.branch ? checkoutOf(root, fm.branch) : null,
    planApproved: log.some((e) => e.event === "plan-approved"),
    loopTrip: (() => { const i = log.map((e) => e.event).lastIndexOf("loop-trip"); return i >= 0 && i === log.length - 1 ? log[i] : null; })(),
    lastReview: [...log].reverse().find((e) => e.event === "review"),
    docs: Object.fromEntries(["spec", "plan", "tasks", "claims", "doc-changes", "pr"].map((n) => [n, read(join(dir, `${n}.md`))])),
  };
});
const active = cards.find((c) => c.id === activeId) || null;

const recipes = listRecipes(root).map((id) => {
  const r = readRecipe(root, id);
  const t = (read(join(w.flows, `${id}.recipe.md`)) || "").match(/^# (.+)$/m)?.[1] || id;
  return { id, flow: id.split("/")[0], title: t, ...r.fm, then: r.then.length };
});
const decisionsDir = join(w.knowledge, "decisions", "open");
const openDecs = list(decisionsDir).map((f) => ({ file: f, id: f.match(/^(DEC-\d+)/)?.[1] || f.replace(/\.md$/, ""), body: read(join(decisionsDir, f)) }));
const adrs = list(join(w.knowledge, "decisions", "adr")).map((f) => ({ file: f, body: read(join(w.knowledge, "decisions", "adr", f)) }));
const debt = list(join(w.knowledge, "debt")).map((f) => ({ file: f, body: read(join(w.knowledge, "debt", f)) }));
const rules = list(join(w.knowledge, "rules")).map((f) => ({ file: f, body: read(join(w.knowledge, "rules", f)) }));
const metricsRun = node("card-report", ["--json"]);
let metrics = [];
try { metrics = JSON.parse(metricsRun.stdout || "[]"); } catch {}

// ---------- next steps ----------
const steps = [];
const msg = (label, text, kind = "message") => ({ label, text, kind });
const kExists = (b) => !!git(w.dir, "rev-parse", "--verify", "--quiet", `refs/heads/${b}`);
const kDirty = !!git(w.dir, "status", "--porcelain");
// Knowledge not yet in stable: commits on the branch that main lacks, or uncommitted work on it.
const kPending = (b) => Number(git(w.dir, "rev-list", "--count", `main..${b}`) || 0) > 0 || (kBranch === b && kDirty);
// A closed card whose knowledge isn't in stable yet: say exactly what's left.
const finishSteps = (c) => {
  if (!c.fm.branch) return [];
  const pending = kExists(c.fm.branch) && kPending(c.fm.branch);
  const mergeAct = msg("Merge its knowledge into stable", `! node .workstation/bin/merge-knowledge.mjs ${c.fm.branch}`, "terminal");
  if (c.fm.type === "discover") {
    return pending
      ? [{ title: `${c.id} (discover) is done: merge its knowledge`, body: "Automatic merging didn't happen (it's off, or there was a conflict). It changed no code, so there's nothing to push: review its knowledge and merge it.", actions: [mergeAct, msg("Or discard it", `! node .workstation/bin/merge-knowledge.mjs ${c.fm.branch} --discard`, "terminal")] }]
      : [];
  }
  const upstream = c.checkout && git(c.checkout, "rev-parse", "--abbrev-ref", `${c.fm.branch}@{upstream}`);
  const ahead = upstream ? Number(git(c.checkout, "rev-list", "--count", `${upstream}..${c.fm.branch}`) || 0) : null;
  const out = [];
  if (ahead === null || ahead > 0) {
    out.push({ title: `${c.id} is done and committed locally: push it`, body: `Review the branch ${c.fm.branch}${c.checkout ? ` at ${c.checkout}` : ""}, push it, and open the PR with pr.md as its description.`, actions: [msg("Push (terminal)", `git -C ${c.checkout || root} push -u origin ${c.fm.branch}`, "terminal"), ...(c.docs.pr ? [msg("PR description", c.docs.pr, "text")] : [])] });
  }
  if (pending) out.push({ title: `${c.id}: merge its knowledge after the code is merged`, body: "Stable knowledge should only describe code that shipped. Once the PR is merged, merge the card's knowledge.", actions: [mergeAct] });
  return out;
};
if (!cards.length) {
  steps.push({ title: "Start the first card", body: "Create a feature branch from your stable version, then start a card in the session.", actions: [msg("In a terminal", "git branch feature/<name> <stable-version>", "terminal"), msg("In the session", '/work-card new "<what you want to build>"')] });
} else if (!active) {
  for (const c of cards.filter((c) => c.status === "done")) steps.push(...finishSteps(c));
  const open = cards.filter((c) => !["done", "aborted"].includes(c.status));
  steps.push({ title: open.length ? "No active card" : "All cards are closed", body: open.length ? "Resume an open card, or start a new one." : "Start the next card when you're ready.", actions: [...open.map((c) => msg(`Resume ${c.id}`, `/work-card ${c.id}`)), msg("New card", '/work-card new "<what you want to build>"')] });
} else {
  const c = active;
  const intake = node("check-card", [c.id, "--intake"]);
  const ready = node("check-card", [c.id]);
  const done = node("check-card", [c.id, "--done"]);
  const problems = (r) => r.stdout.split("\n").filter((l) => l.startsWith("  - ")).map((l) => l.slice(4));
  if (c.loopTrip) {
    steps.push({ title: "The loop guard stopped the session", body: `It reported: ${c.loopTrip.detail}. Look at what it tried (a DEC file explains), then reset it and tell the session how to continue.`, actions: [msg("In the session", "! node .workstation/bin/reset-guard.mjs", "terminal"), msg("Then tell it", `I reset the loop guard. Continue ${c.id}.`)] });
  }
  for (const d of openDecs) {
    const linked = c.decisions.includes(d.id);
    steps.push({ title: `Decide ${d.id}${linked ? ` (blocks ${c.id})` : ""}`, body: (d.body.match(/^# (.+)$/m)?.[1] || d.file), decision: d.id, actions: [] });
  }
  if (intake.status !== 0) {
    steps.push({ title: `${c.id}: the spec isn't ready`, body: "Intake is still open. Answer the session's questions; it records them in the spec.", list: problems(intake), actions: [msg("In the session", `/work-card ${c.id}`)] });
  } else if (c.status === "done") {
    steps.push(...finishSteps(c));
  } else if (ready.status === 0 && !c.planApproved) {
    steps.push({ title: `${c.id}: approve the plan`, body: "Phases, tasks and claims are ready. Review them below, then approve or ask for changes.", plan: c.id, actions: [msg("Approve", `Plan for ${c.id} approved. Go ahead and build.`)] });
  } else if (ready.status !== 0) {
    steps.push({ title: `${c.id}: planning`, body: "The plan isn't complete yet; the session is working on it.", list: problems(ready), actions: [msg("Nudge", `Continue ${c.id}.`)] });
  } else {
    const total = c.tasks.length;
    const finished = c.tasks.filter((t) => t[4] === "done").length;
    steps.push({ title: `${c.id}: ${c.status} (${finished}/${total} tasks)`, body: c.lastReview ? `Last review: ${c.lastReview.mustFix ?? 0} must-fix.` : "Building, one task at a time.", list: done.status !== 0 ? problems(done) : [], actions: [msg("Continue", `Continue ${c.id}.`)] });
  }
}

// ---------- html ----------
const badge = (s) => `<span class="badge b-${esc(s)}">${esc(s)}</span>`;
const copyBtn = (a) => `<div class="act act-${a.kind}"><div class="act-label">${esc(a.label)}</div><pre class="act-text">${esc(a.text)}</pre><button data-copy="${esc(a.text)}">Copy</button></div>`;
const section = (id, title, inner, open = false) => `<details id="${id}"${open ? " open" : ""}><summary>${title}</summary><div class="sec">${inner}</div></details>`;
const STAGES = ["intake", "explore", "plan", "build", "review", "close", "done"];

const nextHtml = steps.map((s) => `
  <div class="step">
    <h3>${esc(s.title)}</h3>
    <p>${esc(s.body)}</p>
    ${s.list?.length ? `<ul class="problems">${s.list.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
    ${s.decision ? `<div class="answer"><textarea data-dec="${esc(s.decision)}" placeholder="Your decision for ${esc(s.decision)}, and why"></textarea><button data-answer="${esc(s.decision)}">Copy answer for the session</button></div>` : ""}
    ${s.plan ? `<div class="answer"><textarea data-change="${esc(s.plan)}" placeholder="What should change in the plan?"></textarea><button data-changeplan="${esc(s.plan)}">Copy change request</button></div>` : ""}
    <div class="acts">${s.actions.map(copyBtn).join("")}</div>
  </div>`).join("");

const board = `<div class="board">${STAGES.map((st) => `<div class="col"><h4>${st}</h4>${cards.filter((c) => c.status === st || (st === "intake" && c.status === "created")).map((c) => `<a class="card${c.id === activeId ? " active" : ""}" href="#card-${esc(c.id)}"><b>${esc(c.id)}</b> ${badge(c.fm.type || "?")}<br>${esc(c.title.replace(/^CARD-\d+:\s*/, ""))}<br><small>${esc(c.fm.branch || "")}</small></a>`).join("") || '<p class="empty">—</p>'}</div>`).join("")}</div>`;

const recipeTable = (ids) => {
  const rows = recipes.filter((r) => !ids || ids.includes(r.id));
  if (!rows.length) return '<p class="empty">No recipes.</p>';
  return `<table><thead><tr><th>Recipe</th><th>Kind</th><th>Actor</th><th>Surface</th><th>Status</th><th>Thens</th><th>Proof</th><th>Open</th></tr></thead><tbody>${rows.map((r) => `<tr><td><code>${esc(r.id)}</code><br>${esc(r.title)}</td><td>${esc(r.kind)}</td><td>${esc(r.actor || "")}</td><td>${esc(r.surface || "")}</td><td>${badge(r.status)}</td><td>${r.then}</td><td>${r.proof ? `<code>${esc(r.proof)}</code>` : "—"}</td><td>${esc((r.open || []).join(", ") || "—")}</td></tr>`).join("")}</tbody></table>`;
};

const cardHtml = cards.map((c) => section(`card-${c.id}`, `${esc(c.id)} · ${esc(c.title.replace(/^CARD-\d+:\s*/, ""))} ${badge(c.fm.type || "?")} ${badge(c.status)}`, `
  <p class="meta">Branch <code>${esc(c.fm.branch || "—")}</code> · checkout <code>${esc(c.checkout || "not checked out")}</code>${c.claims.length ? ` · claims ${c.claims.map((x) => `<code>${esc(x)}</code>`).join(" ")}` : ""}</p>
  ${c.recipes.length || c.keeps.length ? `<h4>Delivers</h4>${recipeTable(c.recipes)}<h4>Keeps (must not break)</h4>${recipeTable(c.keeps)}` : ""}
  <div class="tabs">${["spec", "plan", "tasks", "doc-changes", "pr"].filter((n) => c.docs[n]).map((n) => `<details${n === "spec" ? " open" : ""}><summary>${n}.md</summary>${md(c.docs[n])}</details>`).join("")}</div>
  <details><summary>Log (${c.log.length} events)</summary><table><tbody>${c.log.map((e) => `<tr><td><small>${esc(e.at.replace("T", " ").slice(0, 16))}</small></td><td>${esc(e.event)}</td><td>${esc(Object.entries(e).filter(([k]) => !["at", "event"].includes(k)).map(([k, v]) => `${k}=${v}`).join(" "))}</td></tr>`).join("")}</tbody></table></details>`, c.id === activeId)).join("") || '<p class="empty">No cards yet.</p>';

const flows = [...new Set(recipes.map((r) => r.flow))];
const metricCols = ["id", "type", "status", "hours", "reviewRounds", "firstReviewClean", "mustFix", "interventions", "loopTrips", "sensorFails", "decisions", "debt"];

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Workstation · ${esc(project)}</title>
<style>
:root{--bg:#fafaf9;--fg:#1c1917;--muted:#78716c;--line:#e7e5e4;--card:#fff;--accent:#2563eb;--ok:#15803d;--warn:#b45309;--bad:#b91c1c;--code:#f5f5f4}
@media (prefers-color-scheme:dark){:root{--bg:#0c0a09;--fg:#e7e5e4;--muted:#a8a29e;--line:#292524;--card:#1c1917;--accent:#60a5fa;--ok:#4ade80;--warn:#fbbf24;--bad:#f87171;--code:#292524}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--fg)}
header{padding:20px 28px;border-bottom:1px solid var(--line);display:flex;flex-wrap:wrap;gap:8px 24px;align-items:baseline}
header h1{font-size:20px;margin:0}header .meta{color:var(--muted);font-size:13px}
nav{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 28px;display:flex;gap:16px;flex-wrap:wrap;font-size:14px;z-index:2}
nav a{color:var(--accent);text-decoration:none}
main{padding:20px 28px;max-width:1200px}
h2{font-size:17px;margin:28px 0 10px}h3{font-size:16px;margin:0 0 6px}h4{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:16px 0 6px}
.step{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:8px;padding:14px 16px;margin-bottom:12px}
.step p{margin:0 0 8px}.problems{color:var(--warn);margin:4px 0 8px}
.acts{display:flex;flex-wrap:wrap;gap:10px}.act{flex:1 1 320px;border:1px solid var(--line);border-radius:6px;padding:8px 10px;background:var(--bg);position:relative}
.act-label{font-size:12px;color:var(--muted);margin-bottom:4px}.act-text{margin:0;white-space:pre-wrap;font-size:13px;max-height:180px;overflow:auto;padding-right:64px}
.act button{position:absolute;top:8px;right:8px}
button{font:inherit;font-size:13px;padding:4px 10px;border-radius:6px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer}button:hover{border-color:var(--accent)}
textarea{width:100%;min-height:64px;font:inherit;font-size:14px;padding:8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--fg);margin-bottom:6px}
.answer{margin:8px 0}
.board{display:grid;grid-template-columns:repeat(7,minmax(130px,1fr));gap:8px;overflow-x:auto}
.col{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px;min-height:80px}.col h4{margin:0 0 6px}
.card{display:block;border:1px solid var(--line);border-radius:6px;padding:6px 8px;margin-bottom:6px;color:var(--fg);text-decoration:none;font-size:13px;background:var(--bg)}
.card.active{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
details{background:var(--card);border:1px solid var(--line);border-radius:8px;margin-bottom:8px}details>summary{cursor:pointer;padding:10px 14px;font-weight:600}
details details{background:var(--bg)}.sec{padding:0 14px 12px}details>*:not(summary){margin-left:14px;margin-right:14px}
table{border-collapse:collapse;width:100%;font-size:13px;margin:6px 0 10px}th,td{border-bottom:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}th{color:var(--muted);font-weight:600}
code{background:var(--code);padding:1px 5px;border-radius:4px;font-size:12.5px}pre{background:var(--code);padding:10px;border-radius:6px;overflow:auto}pre code{background:none;padding:0}
blockquote{margin:6px 0;padding-left:10px;border-left:3px solid var(--line);color:var(--muted)}
.badge{display:inline-block;font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;border:1px solid var(--line);color:var(--muted);vertical-align:middle}
.b-locked,.b-done{color:var(--ok);border-color:var(--ok)}.b-confirmed,.b-build,.b-review{color:var(--accent);border-color:var(--accent)}.b-draft,.b-intake,.b-plan,.b-explore{color:var(--warn);border-color:var(--warn)}.b-aborted{color:var(--bad);border-color:var(--bad)}
.empty{color:var(--muted);font-size:13px}.meta{color:var(--muted);font-size:13px}.box{font-size:14px}.box.done{color:var(--ok)}
.toast{position:fixed;bottom:20px;right:20px;background:var(--fg);color:var(--bg);padding:8px 14px;border-radius:6px;opacity:0;transition:opacity .2s}.toast.show{opacity:1}
</style></head><body>
<header><h1>Workstation · ${esc(project)}</h1>
<span class="meta">Active: <b>${esc(role)}</b> · knowledge branch <code>${esc(kBranch || "?")}</code> · profile <code>${esc(cfg.profile)}</code> · generated ${esc(new Date().toISOString().replace("T", " ").slice(0, 16))} UTC</span></header>
<nav><a href="#next">Next</a><a href="#board">Board</a><a href="#cards">Cards</a><a href="#recipes">Recipes</a><a href="#rules">Rules</a><a href="#decisions">Decisions</a><a href="#debt">Debt</a><a href="#metrics">Metrics</a><a href="#project">Project</a></nav>
<main>
<h2 id="next">Next</h2>${nextHtml}
<p class="meta">Regenerate after changes: <code>node .workstation/bin/gen-console.mjs</code>. Buttons copy a message; paste it into the Claude session (started in the project root).</p>
<h2 id="board">Board</h2>${board}
<h2 id="cards">Cards</h2>${cardHtml}
<h2 id="recipes">Recipes</h2>${flows.map((f) => section(`flow-${f}`, `${esc(f)} · ${recipes.filter((r) => r.flow === f).length} recipes`, recipeTable(recipes.filter((r) => r.flow === f).map((r) => r.id)), true)).join("") || '<p class="empty">No recipes yet.</p>'}
<h2 id="rules">Business rules</h2>${rules.map((r) => section(`rules-${r.file}`, esc(r.file.replace(/\.md$/, "")), md(r.body), true)).join("") || '<p class="empty">No business rules recorded yet.</p>'}
<h2 id="decisions">Decisions</h2>
<h4>Open (${openDecs.length})</h4>${openDecs.map((d) => section(`dec-${d.id}`, esc(d.file.replace(/\.md$/, "")), md(d.body), true)).join("") || '<p class="empty">None open.</p>'}
<h4>Accepted (${adrs.length})</h4>${adrs.map((d) => section(`adr-${d.file}`, esc(d.file.replace(/\.md$/, "")), md(d.body))).join("") || '<p class="empty">None yet.</p>'}
<h2 id="debt">Debt (${debt.length})</h2>${debt.map((d) => section(`debt-${d.file}`, esc(d.file.replace(/\.md$/, "")), md(d.body))).join("") || '<p class="empty">No debt recorded.</p>'}
<h2 id="metrics">Metrics</h2>${metrics.length ? `<table><thead><tr>${metricCols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${metrics.map((m) => `<tr>${metricCols.map((c) => `<td>${esc(m[c] === null ? "—" : m[c] === true ? "yes" : m[c] === false ? "no" : m[c])}</td>`).join("")}</tr>`).join("")}</tbody></table>` : '<p class="empty">No card logs yet.</p>'}
<h2 id="project">Project</h2>
${section("brief", "Brief", md(read(join(w.knowledge, "brief.md"))))}
${section("architecture", "Architecture", list(join(w.knowledge, "architecture")).map((f) => md(read(join(w.knowledge, "architecture", f)))).join("") || '<p class="empty">Nothing yet.</p>')}
${section("boundaries", "Boundaries (INDEX.md)", md(read(w.index)))}
${section("config", "Config", `<pre><code>${esc(JSON.stringify(cfg, null, 2))}</code></pre><p class="meta">Profile <code>${esc(profile.name)}</code>: card types ${Object.keys(profile.cardTypes).map((t) => `<code>${t}</code>`).join(" ")}; pushing ${policy.git?.allowPush ? "allowed" : "is yours (agents commit locally only)"}.</p>`)}
</main>
<div class="toast" id="toast">Copied</div>
<script>
const toast = (t) => { const el = document.getElementById("toast"); el.textContent = t; el.classList.add("show"); setTimeout(() => el.classList.remove("show"), 1400); };
const copy = async (text) => {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch {} ta.remove(); }
  toast("Copied — paste it into the session");
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.copy !== undefined) copy(b.dataset.copy);
  if (b.dataset.answer) { const v = document.querySelector('textarea[data-dec="' + b.dataset.answer + '"]').value.trim(); if (!v) return toast("Write the decision first"); copy("Decision " + b.dataset.answer + ": " + v + "\\nRecord it (resolve the DEC, write an ADR if it's a lasting decision) and continue."); }
  if (b.dataset.changeplan) { const v = document.querySelector('textarea[data-change="' + b.dataset.changeplan + '"]').value.trim(); if (!v) return toast("Write what should change first"); copy("Change the plan for " + b.dataset.changeplan + ": " + v + "\\nThen show me the updated plan for approval."); }
});
</script>
</body></html>
`;

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Console written to ${out}`);
