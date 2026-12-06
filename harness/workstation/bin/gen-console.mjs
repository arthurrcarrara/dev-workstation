#!/usr/bin/env node
// Generate the workstation console: one self-contained, offline HTML page with tabs for
// Now, Board, Card, Docs, Rules & recipes, Decisions, Changes, Debt, Metrics and Settings.
// It shows what to do next with ready-to-paste messages for the Claude session.
//   node .workstation/bin/gen-console.mjs            writes .workstation/state/console.html
//   node .workstation/bin/gen-console.mjs --out <f>  writes elsewhere
//   --json / --stdout                                 print the data / the page instead (serve.mjs uses them)
// Data is collected here; the page's look and behavior live in console-ui.css / console-ui.js,
// inlined so the output is a single file that loads nothing from the internet.
import { readFileSync, writeFileSync, writeSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  rootOrExit, ws, loadPolicy, loadProject, currentRole, parseFrontMatter, parseClaims, git,
  listRecipes, readRecipe, checkoutOf, knowledgeSettings, toolEnv, readReviews, readInbox,
} from "../hooks/lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = rootOrExit();
const w = ws(root);
const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : join(w.state, "console.html");
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);
const list = (d, ext = ".md") => (existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(ext) && !f.startsWith(".")).sort() : []);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const node = (script, a) => spawnSync("node", [join(w.dir, "bin", `${script}.mjs`), ...a], { cwd: root, encoding: "utf8" });
const body = (text) => md((text || "").replace(/^# .+\n?/m, "")); // the page shows the title itself
const titleOf = (text, fallback) => (text || "").match(/^# (.+)$/m)?.[1]?.trim() || fallback;
const field = (text, name) => (text || "").match(new RegExp(`^- \\*\\*${name}:\\*\\*\\s*(.+)$`, "mi"))?.[1]?.trim() || null;

// ---------- minimal markdown (escaped) ----------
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
      const lang = l.slice(3).trim().split(/\s/)[0].toLowerCase();
      let code = "";
      while (++i < lines.length && !/^```/.test(lines[i])) code += lines[i] + "\n";
      html += lang === "mermaid" ? `<pre class="diagram-src" data-lang="mermaid"><code>${esc(code)}</code></pre>` : `<pre><code>${esc(code)}</code></pre>`;
    } else if (/^#{1,6} /.test(l)) {
      const n = Math.min(l.match(/^#+/)[0].length + 1, 6);
      html += `<h${n}>${inline(l.replace(/^#+ /, ""))}</h${n}>`;
    } else if (/^\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const cells = (r) => r.replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const body = rows.filter((r) => !/^\|[\s|:-]+\|$/.test(r));
      html += '<div class="scroll"><table><thead><tr>' + cells(body[0]).map((c) => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>" +
        body.slice(1).map((r) => "<tr>" + cells(r).map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>").join("") + "</tbody></table></div>";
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

// ---------- project state ----------
const policy = loadPolicy(root);
const { cfg, profile, sensors, proof } = loadProject(root);
const role = currentRole(root);
const activeId = role.startsWith("card:") ? role.slice(5) : null;
const kBranch = git(w.dir, "symbolic-ref", "--short", "HEAD");
const kDirty = !!git(w.dir, "status", "--porcelain");
const kExists = (b) => !!git(w.dir, "rev-parse", "--verify", "--quiet", `refs/heads/${b}`);
const kPending = (b) => Number(git(w.dir, "rev-list", "--count", `main..${b}`) || 0) > 0 || (kBranch === b && kDirty);
const version = (() => { try { return JSON.parse(read(join(w.dir, "bin", "VERSION.json")) || "{}"); } catch { return {}; } })();
const STAGES = ["intake", "explore", "plan", "build", "review", "close", "done"];

// ---------- cards: from every knowledge branch ----------
// The checked-out knowledge branch is read from disk (it may hold unsaved work). Cards that live
// only on other branches are read with `git show`, so nothing is checked out. A card found on
// several branches is read from its own branch (spec `branch:`), else from stable (main).
const asList = (v) => (Array.isArray(v) ? v : v && !String(v).startsWith("<") ? [v] : []);
const kRefs = (git(w.dir, "for-each-ref", "refs/heads", "--format=%(refname:short)") || "").split("\n").filter(Boolean);
const showK = (ref, path) => { const r = spawnSync("git", ["-C", w.dir, "show", `${ref}:${path}`], { encoding: "utf8" }); return r.status === 0 ? r.stdout : null; };
const idsOn = (ref) => (git(w.dir, "ls-tree", "--name-only", `${ref}:cards`) || "").split("\n").filter((id) => id && !id.startsWith(".") && showK(ref, `cards/${id}/spec.md`) !== null);
const inStable = new Set(kExists("main") ? idsOn("main") : []);
const sources = new Map(); // card id -> { ref, disk }
for (const id of list(w.cards, "").filter((d) => existsSync(join(w.cards, d, "spec.md")))) sources.set(id, { ref: kBranch, disk: true });
const elsewhere = new Map();
for (const ref of kRefs.filter((r) => r !== kBranch)) for (const id of idsOn(ref)) if (!sources.has(id)) elsewhere.set(id, [...(elsewhere.get(id) || []), ref]);
for (const [id, refs] of elsewhere) {
  const own = refs.find((r) => parseFrontMatter(showK(r, `cards/${id}/spec.md`)).branch === r);
  sources.set(id, { ref: own || (refs.includes("main") ? "main" : refs[0]), disk: false });
}
const sourceLabel = (id, src, branch) =>
  branch && src.ref === branch ? "its knowledge branch" : src.ref === "main" || inStable.has(id) ? "stable knowledge" : `knowledge branch ${src.ref}`;
const LOOP_GAP = 10 * 60e3; // trips closer than this belong to one stop (older guards logged every blocked call)
const loopStops = (log) => {
  const stops = [];
  for (const e of log.filter((x) => x.event === "loop-trip")) {
    const last = stops[stops.length - 1];
    if (last && Date.parse(e.at) - Date.parse(last.until) < LOOP_GAP) { last.until = e.at; last.calls++; }
    else stops.push({ at: e.at, until: e.at, calls: 1, detail: e.detail });
  }
  return stops;
};
const cards = [...sources.keys()].sort((a, b) => (Number(a.match(/\d+$/)?.[0]) || 0) - (Number(b.match(/\d+$/)?.[0]) || 0) || a.localeCompare(b)).map((id) => {
  const src = sources.get(id);
  const dir = join(w.cards, id);
  const rd = (name) => (src.disk ? read(join(dir, name)) : showK(src.ref, `cards/${id}/${name}`));
  const fm = parseFrontMatter(rd("spec.md")) || {};
  const log = (rd("log.jsonl") || "").trim().split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  // The latest of stage / done / aborted wins: an aborted card can be picked up again.
  const last = [...log].reverse().find((e) => ["stage", "done", "aborted"].includes(e.event));
  const status = !last ? "intake" : last.event !== "stage" ? last.event : STAGES.includes(last.name) ? last.name : "intake";
  const tasks = (rd("tasks.md") || "").split("\n").filter((l) => /^\|\s*\d+\s*\|/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  const phases = [...(rd("plan.md") || "").matchAll(/^- ([\w-]+):\s*(.*)$/gm)].map((m) => ({ id: m[1], text: m[2] })).filter((p) => profile.phases.some((x) => x.id === p.id));
  const branch = fm.branch && !fm.branch.startsWith("<") ? fm.branch : null;
  const lastLoop = log.map((e) => e.event).lastIndexOf("loop-trip");
  return {
    id, status, branch, type: fm.type && !fm.type.includes("|") ? fm.type : "?",
    title: titleOf(rd("spec.md"), id).replace(/^CARD-\d+:\s*/, ""),
    checkout: branch ? checkoutOf(root, branch) : null,
    claims: parseClaims(rd("claims.md")).filter((g) => !g.includes("<")),
    tasks, phases, log,
    recipes: asList(fm.recipes), keeps: asList(fm.keeps), decisions: asList(fm.decisions),
    planApproved: log.some((e) => e.event === "plan-approved"),
    loopTrip: lastLoop >= 0 && lastLoop === log.length - 1 ? log[lastLoop] : null,
    lastReview: [...log].reverse().find((e) => e.event === "review") || null,
    // what the board shows on each tile, so you don't have to open the card
    source: { ref: src.ref, label: sourceLabel(id, src, branch) },
    reviewRounds: log.filter((e) => e.event === "review").length,
    mustFix: log.filter((e) => e.event === "review").reduce((n, e) => n + (Number(e.mustFix) || 0), 0),
    firstReviewClean: ((r) => (r ? (Number(r.mustFix) || 0) === 0 : null))(log.find((e) => e.event === "review")),
    hours: ((a, b) => (a && b ? Math.round(((Date.parse(b.at) - Date.parse(a.at)) / 36e5) * 10) / 10 : null))(log.find((e) => e.event === "stage" || e.event === "created"), log.find((e) => e.event === "done")),
    loopStops: loopStops(log),
    debtCreated: log.filter((e) => e.event === "debt-created").length,
    abortReason: [...log].reverse().find((e) => e.event === "aborted")?.reason || null,
    docs: Object.fromEntries(["spec", "plan", "tasks", "doc-changes", "pr"].map((n) => [n, md(rd(`${n}.md`))]).filter(([, v]) => v)),
    prText: rd("pr.md"),
  };
});
const active = cards.find((c) => c.id === activeId) || null;

// ---------- knowledge ----------
const K = w.knowledge;
const proofDirs = [...new Set([root, ...cards.map((c) => c.checkout).filter(Boolean)])];
const recipes = listRecipes(root).map((id) => {
  const r = readRecipe(root, id);
  const proof = r.fm.proof || null;
  const lines = (xs) => xs.map((l) => l.replace(/^- /, ""));
  return {
    id, flow: id.split("/")[0], title: titleOf(read(join(w.flows, `${id}.recipe.md`)), id), step: r.fm.step, kind: r.fm.kind, actor: r.fm.actor || "", surface: r.fm.surface || "", status: r.fm.status, rules: r.fm.rules || [], proof, open: r.fm.open || [], thens: r.then.length,
    given: lines(r.given), when: lines(r.when), then: lines(r.then),
    // Proof tests are code: they live in the project or in a card's checkout, not in the knowledge.
    proofFound: proof ? proofDirs.some((d) => existsSync(join(d, proof))) : false,
  };
});
const rules = list(join(K, "rules")).map((f) => {
  const text = read(join(K, "rules", f));
  const rows = text.split("\n").filter((l) => /^\|\s*R-/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  return { domain: f.replace(/\.md$/, ""), file: `knowledge/rules/${f}`, html: md(text), rows: rows.map((r) => ({ id: r[0], rule: r[1] || "", source: r[2] || "", status: r[3] || "" })) };
});
const adrs = list(join(K, "decisions", "adr")).map((f) => {
  const text = read(join(K, "decisions", "adr", f));
  return { id: f.match(/^(ADR-\d+)/)?.[1] || f.replace(/\.md$/, ""), file: f, title: titleOf(text, f).replace(/^ADR-\d+:\s*/, ""), status: field(text, "Status"), date: field(text, "Date"), card: field(text, "Card"), resolves: field(text, "Resolves"), html: body(text) };
});
const openDecs = list(join(K, "decisions", "open")).map((f) => {
  const text = read(join(K, "decisions", "open", f));
  const id = f.match(/^(DEC-\d+)/)?.[1] || f.replace(/\.md$/, "");
  const section = (name) => (text.match(new RegExp(`^## ${name}\\s*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m"))?.[1] || "").trim();
  const options = [...section("Options").matchAll(/^\s*(?:\d+\.|[-*])\s*\*\*([A-Z0-9]+)[:.]?\*\*:?\s*(.+)$/gm)].map((m) => ({ key: m[1], text: m[2].trim() })).filter((o) => !/^\.\.\./.test(o.text));
  const question = section("Question").split("\n\n")[0].replace(/\n/g, " ").trim();
  const status = field(text, "Status") || "open";
  return { id, file: f, status, stale: /^(closed|resolved|answered|accepted)\b/i.test(status), title: titleOf(text, f).replace(/^DEC-\d+:\s*/, ""), raisedBy: field(text, "Raised by"), options, question: /^What needs deciding/.test(question) ? "" : question, blocks: cards.filter((c) => c.decisions.includes(id) && c.status !== "done").map((c) => c.id), html: body(text) };
});
const debt = list(join(K, "debt")).map((f) => {
  const text = read(join(K, "debt", f));
  return { id: f.match(/^(DEBT-\d+)/)?.[1] || f.replace(/\.md$/, ""), title: titleOf(text, f).replace(/^DEBT-\d+:\s*/, ""), status: (field(text, "Status") || "open").split(/\s/)[0], severity: field(text, "Severity"), area: field(text, "Area / files"), card: field(text, "Created by"), html: body(text) };
});
const docs = [
  { id: "brief", title: "Brief", path: "knowledge/brief.md", html: body(read(join(K, "brief.md"))) },
  ...list(join(K, "architecture")).map((f) => ({ id: `arch-${f}`, title: titleOf(read(join(K, "architecture", f)), f.replace(/\.md$/, "")), path: `knowledge/architecture/${f}`, html: body(read(join(K, "architecture", f))) })),
  ...(existsSync(join(K, "glossary.md")) ? [{ id: "glossary", title: "Glossary", path: "knowledge/glossary.md", html: body(read(join(K, "glossary.md"))) }] : []),
].filter((d) => d.html);

// ---------- changes: knowledge on the current branch vs stable ----------
const changes = { branch: kBranch, files: [], diffs: {}, pendingBranches: [], commits: 0, dirty: kDirty };
if (kBranch && kBranch !== "main" && kExists("main")) {
  for (const l of (git(w.dir, "diff", "--numstat", "main") || "").split("\n").filter(Boolean)) {
    const [add, del, path] = l.split("\t");
    changes.files.push({ path, add: Number(add) || 0, del: Number(del) || 0, kind: "changed" });
  }
  for (const path of (git(w.dir, "ls-files", "--others", "--exclude-standard") || "").split("\n").filter(Boolean)) {
    changes.files.push({ path, add: (read(join(w.dir, path)) || "").split("\n").length, del: 0, kind: "new, unsaved" });
  }
  for (const f of changes.files.slice(0, 60)) {
    const raw = f.kind === "new, unsaved" ? (read(join(w.dir, f.path)) || "").split("\n").map((l) => "+" + l).join("\n") : git(w.dir, "diff", "main", "--", f.path) || "";
    const lines = raw.split("\n").filter((l) => !/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode)/.test(l)).slice(0, 400);
    changes.diffs[f.path] = lines.map((l) => `<span class="${l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("@@") ? "hunk" : "ctx"}">${esc(l) || " "}</span>`).join("");
  }
  changes.commits = Number(git(w.dir, "rev-list", "--count", `main..${kBranch}`) || 0);
}
for (const b of (git(w.dir, "for-each-ref", "refs/heads", "--format=%(refname:short)") || "").split("\n").filter(Boolean)) {
  if (b !== "main" && kPending(b)) changes.pendingBranches.push({ branch: b, card: cards.find((c) => c.branch === b)?.id || null, type: cards.find((c) => c.branch === b)?.type || null });
}

// ---------- metrics ----------
let metrics = [];
try { metrics = JSON.parse(node("card-report", ["--json"]).stdout || "[]"); } catch {}

// ---------- next steps ----------
const steps = [];
const msg = (label, text, kind = "message") => ({ label, text, kind });
const finishSteps = (c) => {
  if (!c.branch) return [];
  const pending = kExists(c.branch) && kPending(c.branch);
  const mergeAct = msg("Merge its knowledge into stable", `! node .workstation/bin/merge-knowledge.mjs ${c.branch}`, "terminal");
  if (c.type === "discover") {
    return pending ? [{ tone: "attention", tag: "Merge", title: `${c.id} (discover) is done: merge its knowledge`, body: "Automatic merging didn't happen (it's off, or there was a conflict). It changed no code, so there's nothing to push: review its knowledge and merge it.", card: c.id, actions: [mergeAct, msg("Or discard it", `! node .workstation/bin/merge-knowledge.mjs ${c.branch} --discard`, "terminal")] }] : [];
  }
  const upstream = c.checkout && git(c.checkout, "rev-parse", "--abbrev-ref", `${c.branch}@{upstream}`);
  const ahead = upstream ? Number(git(c.checkout, "rev-list", "--count", `${upstream}..${c.branch}`) || 0) : null;
  const res = [];
  if (ahead === null || ahead > 0) res.push({ tone: "attention", tag: "Push", title: `${c.id} is done and committed locally: push it`, body: `Review ${c.branch}${c.checkout ? ` at ${c.checkout}` : ""}, push it and open the PR with pr.md as its description.`, card: c.id, actions: [msg("Push (terminal)", `git -C ${c.checkout || root} push -u origin ${c.branch}`, "terminal"), ...(c.prText ? [msg("PR description", c.prText, "text")] : [])] });
  if (pending) {
    const auto = knowledgeSettings(policy).mergeWhenShipped !== false;
    res.push(auto
      ? { tone: "info", tag: "After merge", title: `${c.id}: its knowledge merges into stable by itself once the PR is merged`, body: "Checked at the start of every session and before the next card starts (GitHub, or your last git fetch). Nothing to do; to check right now, run sync-knowledge.", card: c.id, actions: [msg("Check now (terminal)", "node .workstation/bin/sync-knowledge.mjs", "terminal"), mergeAct] }
      : { tone: "info", tag: "After merge", title: `${c.id}: merge its knowledge after the code is merged`, body: "Stable knowledge should only describe code that shipped.", card: c.id, actions: [mergeAct] });
  }
  return res;
};
const problems = (r) => r.stdout.split("\n").filter((l) => l.startsWith("  - ")).map((l) => l.slice(4));
if (!cards.length) {
  steps.push({ tone: "info", tag: "Start", title: "Start the first card", body: "Create a feature branch from your stable version, then start a card in the session.", actions: [msg("In a terminal", "git branch feature/<name> <stable-version>", "terminal"), msg("In the session", '/work-card new "<what you want to build>"')] });
} else if (!active) {
  for (const c of cards.filter((c) => c.status === "done")) steps.push(...finishSteps(c));
  const open = cards.filter((c) => !["done", "aborted"].includes(c.status));
  steps.push({ tone: "info", tag: open.length ? "Resume" : "Next card", title: open.length ? "No active card" : "All cards are closed", body: open.length ? "Resume an open card, or start a new one." : "Start the next card when you're ready.", actions: [...open.map((c) => msg(`Resume ${c.id}`, `/work-card ${c.id}`)), msg("New card", '/work-card new "<what you want to build>"')] });
} else {
  const c = active;
  if (c.loopTrip) steps.push({ tone: "attention", tag: "Loop guard", title: "The loop guard stopped the session", body: `It reported: ${c.loopTrip.detail}. Look at what it tried (a DEC file explains), then reset it.`, card: c.id, actions: [msg("In the session", "! node .workstation/bin/reset-guard.mjs", "terminal"), msg("Then tell it", `I reset the loop guard. Continue ${c.id}.`)] });
  const intake = node("check-card", [c.id, "--intake"]);
  const ready = node("check-card", [c.id]);
  const done = node("check-card", [c.id, "--done"]);
  if (intake.status !== 0) steps.push({ tone: "attention", tag: "Intake", title: `${c.id}: the spec isn't ready`, body: "Answer the session's questions; it records them in the spec.", list: problems(intake), card: c.id, actions: [msg("In the session", `/work-card ${c.id}`)] });
  else if (c.status === "done") steps.push(...finishSteps(c));
  else if (ready.status === 0 && !c.planApproved) steps.push({ tone: "attention", tag: "Plan approval", title: `Approve the plan for ${c.title}`, body: `${c.tasks.length} tasks across ${c.phases.length} phases.${c.claims.length ? ` Claims: ${c.claims.slice(0, 4).join(", ")}${c.claims.length > 4 ? "…" : ""}.` : ""}`, card: c.id, plan: c.id, actions: [msg("Approve", `Plan for ${c.id} approved. Go ahead and build.`)] });
  else if (ready.status !== 0) steps.push({ tone: "info", tag: "Planning", title: `${c.id}: planning`, body: "The plan isn't complete yet; the session is working on it.", list: problems(ready), card: c.id, actions: [msg("Nudge", `Continue ${c.id}.`)] });
  else {
    const fin = c.tasks.filter((t) => t[4] === "done").length;
    steps.push({ tone: "info", tag: c.status, title: `${c.id}: ${c.status} (${fin}/${c.tasks.length} tasks)`, body: c.lastReview ? `Last review: ${c.lastReview.mustFix ?? 0} must-fix.` : "Building, one task at a time.", list: done.status !== 0 ? problems(done) : [], card: c.id, actions: [msg("Continue", `Continue ${c.id}.`)] });
  }
}
const dayAgo = Date.now() - 3 * 864e5;
for (const c of cards.filter((c) => c.type === "discover" && c.status === "done" && c.branch && !kPending(c.branch))) {
  const at = [...c.log].reverse().find((e) => e.event === "done")?.at;
  if (at && Date.parse(at) > dayAgo) steps.push({ tone: "ok", tag: "Done", title: `${c.id} (discover) finished and its knowledge merged into stable${knowledgeSettings(policy).autoMerge ? " automatically" : ""}.`, card: c.id, actions: [] });
}
for (const d of openDecs.filter((x) => !x.stale)) steps.push({ tone: "attention", tag: "Open decision", title: d.title, sub: `${d.id}${d.blocks.length ? ` · blocks ${d.blocks.join(", ")}` : ""}`, decision: d.id, actions: [] });

// ---------- housekeeping: records that disagree with themselves ----------
const housekeeping = openDecs.filter((d) => d.stale).map((d) => ({
  kind: "stale-decision", id: d.id,
  text: `${d.id} says "${d.status.split(/[.(]/)[0].trim()}" but is still in decisions/open/.`,
  message: `${d.id} is ${d.status.split(/[\s(]/)[0].toLowerCase()}: move it out of knowledge/decisions/open/ (write an ADR if the answer is a lasting decision).`,
}));

// ---------- health and recent activity ----------
const lastTrip = cards.flatMap((c) => c.log.filter((e) => e.event === "loop-trip").map((e) => ({ ...e, card: c.id }))).sort((a, b) => b.at.localeCompare(a.at))[0];
const configured = Object.entries(sensors).filter(([, v]) => v).map(([k]) => k);
const health = [
  { label: "Sensors", value: configured.length ? configured.map((k) => String(sensors[k]).split(" ")[0]).join(" · ") : "none configured", tone: configured.length ? "ok" : "warn" },
  { label: "Loop guard", value: active?.loopTrip ? "stopped the session" : lastTrip ? `last trip ${lastTrip.at.slice(5, 16).replace("T", " ")}` : "no trips", tone: active?.loopTrip ? "warn" : "ok" },
  { label: "Knowledge", value: kDirty ? `unsaved changes on ${kBranch}` : `saved · ${changes.pendingBranches.length} pending merge${changes.pendingBranches.length === 1 ? "" : "s"}`, tone: kDirty ? "warn" : "ok" },
  { label: "Pushing", value: policy.git?.allowPush ? "agents may push work branches" : "yours (local commits only)", tone: "neutral" },
];
const recent = cards.flatMap((c) => c.log.map((e) => ({ at: e.at, card: c.id, text: [e.event, e.name, e.reason, e.detail, e.task && `task ${e.task}`, e.mustFix !== undefined && `${e.mustFix} must-fix`].filter(Boolean).join(" · ") }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);

// ---------- settings ----------
const settings = {
  profile: profile.name, cardTypes: Object.keys(profile.cardTypes), sensors, proof,
  tools: active?.checkout ? toolEnv(root, active.checkout).dirs.map((d) => d.slice(active.checkout.length + 1)) : [],
  git: policy.git || {}, knowledge: knowledgeSettings(policy),
  loopGuard: { sameCommandMax: 5, sameEditMax: 2, revertMax: 2, fileEditBudget: 40, ...(policy.loopGuard || {}), toolCallsSinceProgressMax: policy.loopGuard?.toolCallsSinceProgressMax ?? policy.loopGuard?.toolCallsMax ?? 400 },
  outside: { claudeMemory: true, allow: [], ...(policy.outside || {}) },
  rulesCount: policy.rules.length, indexHtml: md(read(w.index)),
};

const data = {
  // The page's own code: an open tab whose code differs reloads itself after an install.
  uiHash: createHash("sha1").update(["console-ui.css", "console-diagrams.js", "console-ui.js"].map((f) => read(join(here, f)) || "").join("\0")).digest("hex").slice(0, 12),
  project: basename(root), root, generatedAt: new Date().toISOString(), role, activeId, kBranch, version,
  stages: STAGES.slice(0, 6), steps, health, recent,
  cards: cards.map(({ prText, ...c }) => c), recipes, rules, adrs, openDecs, debt, docs, changes, metrics, settings, housekeeping,
  knowledgeBranches: kRefs,
  reviews: readReviews(root), inbox: readInbox(root).slice(-30), serve: process.env.WS_SERVE === "1",
};
if (args.includes("--json")) { writeSync(1, JSON.stringify(data)); process.exit(0); } // sync: a pipe would be cut off by exit

// ---------- page ----------
const fonts = [["Regular", 400], ["Medium", 500], ["SemiBold", 600], ["Bold", 700]]
  .filter(([n]) => existsSync(join(here, "fonts", `inter-${n}.woff`)))
  .map(([n, wt]) => `@font-face{font-family:"Inter";font-style:normal;font-weight:${wt};font-display:swap;src:url(data:font/woff;base64,${readFileSync(join(here, "fonts", `inter-${n}.woff`)).toString("base64")}) format("woff")}`)
  .join(""); // Inter (SIL OFL, see fonts/LICENSE-Inter.txt), embedded so the page looks the same on every machine, offline
const css = fonts + readFileSync(join(here, "console-ui.css"), "utf8");
const js = readFileSync(join(here, "console-diagrams.js"), "utf8") + "\n" + readFileSync(join(here, "console-ui.js"), "utf8");
const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Workstation console · ${esc(data.project)}</title>
<style>${css}</style></head>
<body>
<div id="app"><noscript>The console needs JavaScript to show its tabs.</noscript></div>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<div class="stalebar" role="status">New changes from the session. <button type="button" data-act="refresh">Show them</button></div>
<div class="offbar" role="status">Lost the connection to serve.mjs. Is it still running?</div>
<script type="application/json" id="ws-data">${json}</script>
<script>${js}</script>
</body></html>
`;
if (args.includes("--stdout")) { writeSync(1, html); process.exit(0); } // used by serve.mjs
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`Console written to ${out}`);
