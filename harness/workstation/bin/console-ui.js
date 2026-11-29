/* Workstation console UI. Renders the embedded data (#ws-data) into tabs. No network access. */
(() => {
  "use strict";
  const D = JSON.parse(document.getElementById("ws-data").textContent);
  const app = document.getElementById("app");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ALL_STAGES = [...D.stages, "done"];
  const TABS = [["now", "Now"], ["board", "Board"], ["card", "Card"], ["docs", "Docs"], ["rules", "Rules & recipes"], ["decisions", "Decisions"], ["changes", "Changes"], ["debt", "Debt"], ["metrics", "Metrics"], ["settings", "Settings"]];
  const S = {
    tab: "now", card: D.activeId || (D.cards[D.cards.length - 1] || {}).id || null, sub: "plan", type: "all",
    doc: (D.docs[0] || {}).id || null, rule: null, adr: (D.adrs[D.adrs.length - 1] || {}).id || null,
    file: (D.changes.files[0] || {}).path || null, debt: "open", q: "",
  };

  // ---------- small helpers ----------
  const TYPE_TONE = { new: "t-accent", maintain: "t-neutral", modernize: "t-ok", discover: "t-purple" };
  const STATUS_TONE = { locked: "t-ok", confirmed: "t-accent", draft: "t-warn", done: "t-ok", aborted: "t-bad", open: "t-warn", scheduled: "t-accent", paid: "t-ok" };
  const chip = (text, tone = "t-neutral") => `<span class="chip ${tone}">${esc(text)}</span>`;
  const typeChip = (t) => chip(t, TYPE_TONE[t] || "t-neutral");
  const statusChip = (s) => chip(s, STATUS_TONE[String(s).toLowerCase()] || "t-neutral");
  const card = (id) => D.cards.find((c) => c.id === id);
  const pad = (n) => String(n).padStart(2, "0");
  const when = (iso) => {
    if (!iso) return "";
    const d = new Date(iso), now = new Date(), hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return d.toDateString() === now.toDateString() ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
  };
  const cap = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };
  const copyBtn = (text, label = "Copy", primary = false) => `<button type="button" class="${primary ? "primary" : ""}" data-copy="${esc(text)}">${esc(label)}</button>`;
  const stageIdx = (s) => Math.max(0, D.stages.indexOf(s));
  const empty = (text) => `<div class="panel dashed">${esc(text)}</div>`;
  const recipe = (id) => D.recipes.find((r) => r.id === id);
  const attention = D.steps.filter((s) => s.tone === "attention").length;
  const badges = { now: attention, decisions: D.openDecs.length, debt: D.debt.filter((d) => d.status === "open").length };

  // ---------- header ----------
  function header() {
    const a = card(D.activeId);
    return `<header class="top">
      <div class="bar">
        <div class="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2"></rect><path d="M8 21h8M12 18v3M7 9l3 2-3 2M12 13h5"></path></svg>
          <b>Workstation</b><span aria-hidden="true" style="color:var(--muted2)">/</span><span class="proj">${esc(D.project)}</span>
        </div>
        <div class="meta">
          ${a ? `<a class="chip t-accent" href="#card/${esc(a.id)}" style="text-decoration:none">${esc(a.id)} · ${esc(a.status)}</a>` : chip(D.role === "session" ? "no active card" : D.role)}
          ${a && a.branch ? `<span class="chip outline">${esc(a.branch)}</span>` : ""}
          <span title="${esc(D.generatedAt)}">Updated ${esc(ago(D.generatedAt))}</span>
          <button type="button" data-act="reload" style="min-height:34px;padding:5px 12px;font-size:13px">Reload</button>
          <label class="search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg><span class="sr">Search</span><input id="q" type="search" placeholder="Search cards, rules, decisions  /" value="${esc(S.q)}"></label>
        </div>
      </div>
      <nav class="tabs" aria-label="Console sections">${TABS.map(([id, label]) => `<a href="#${id}"${S.tab === id ? ' aria-current="page"' : ""}>${esc(label)}${badges[id] ? `<span class="badge">${badges[id]}</span>` : ""}</a>`).join("")}</nav>
    </header>`;
  }

  // ---------- Now ----------
  function stepHtml(s) {
    const dec = s.decision ? D.openDecs.find((d) => d.id === s.decision) : null;
    return `<article class="step" data-q>
      <div class="tags">${chip(s.tag, s.tone === "attention" ? "t-warn" : "t-accent")}${s.sub ? `<span class="sub2">${esc(s.sub)}</span>` : s.card ? `<span class="sub2">${esc(s.card)}</span>` : ""}</div>
      <h3>${esc(s.title)}</h3>
      ${s.body ? `<p>${esc(s.body)}</p>` : ""}
      ${s.list && s.list.length ? `<ul class="problems">${s.list.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : ""}
      ${s.plan && card(s.plan) && card(s.plan).phases.length ? `<div class="phasegrid">${card(s.plan).phases.map((p) => `<div><div class="k">${esc(p.id)}</div><div class="v">${esc(p.text)}</div></div>`).join("")}</div>` : ""}
      ${dec && dec.question ? `<p>${esc(dec.question)}</p>` : ""}
      ${dec ? decisionInput(dec) : ""}
      ${dec ? `<details><summary style="cursor:pointer;font-size:14px;color:var(--muted)">Read ${esc(dec.id)}</summary><div class="prose" style="margin-top:8px;font-size:14px">${dec.html}</div></details>
        <div class="actions"><button type="button" class="primary" data-answer="${esc(dec.id)}">Copy answer</button><a href="#decisions">Open in Decisions →</a></div>` : ""}
      ${s.actions.map((a, i) => `<div class="act"><span class="k">${esc(a.label)}</span><pre class="msg">${esc(a.text)}</pre><div class="actions">${copyBtn(a.text, i === 0 && s.plan ? "Copy approval" : "Copy", i === 0)}${i === 0 && s.plan ? `<button type="button" data-act="toggle-change" data-card="${esc(s.plan)}">Request changes</button><a href="#card/${esc(s.plan)}">Review the full plan →</a>` : ""}</div></div>`).join("")}
      ${s.plan ? `<div class="hidden" data-change-box="${esc(s.plan)}"><label class="field">What should change in the plan?<textarea data-change="${esc(s.plan)}" placeholder="e.g. Split task 7 into two"></textarea></label><div class="actions" style="margin-top:8px"><button type="button" data-changeplan="${esc(s.plan)}">Copy change request</button></div></div>` : ""}
    </article>`;
  }
  function decisionInput(dec) {
    const opts = dec.options || [];
    return `${opts.length ? `<div class="options" role="group" aria-label="Options for ${esc(dec.id)}">${opts.map((o) => `<button type="button" data-opt="${esc(o.key)}" data-for="${esc(dec.id)}">${esc(o.key)} · ${esc(o.text.replace(/\s*\(.*\)\s*$/, ""))}</button>`).join("")}</div>` : ""}
      <label class="field">Your decision and why<textarea data-dec="${esc(dec.id)}" placeholder="${opts.length ? `e.g. ${esc(opts[0].key)}, because …` : `Your answer for ${esc(dec.id)}, and why`}"></textarea></label>`;
  }
  function activePanel() {
    const a = card(D.activeId);
    if (!a) return `<section class="panel"><div class="label">Active card</div><p class="empty" style="margin:8px 0 0">None. Start or resume one in the session.</p></section>`;
    const i = stageIdx(a.status), fin = a.tasks.filter((t) => t[4] === "done").length;
    return `<section class="panel">
      <div class="label">Active card</div>
      <a href="#card/${esc(a.id)}" style="display:block;margin-top:6px;font-size:17px;font-weight:700;color:var(--fg);text-decoration:none">${esc(a.id)} · ${esc(a.title)}</a>
      <div class="bars">${D.stages.map((_, k) => `<span class="${a.status === "done" || k < i ? "done" : k === i ? "now" : ""}"></span>`).join("")}</div>
      <div style="margin-top:6px;display:flex;justify-content:space-between;font-size:12px;color:var(--muted2)"><span>intake</span><span style="color:var(--accent-fg);font-weight:600">${esc(a.status)}</span><span>close</span></div>
      <dl class="kv" style="margin-top:14px"><dt>Type</dt><dd>${esc(a.type)}</dd><dt>Tasks</dt><dd>${fin} of ${a.tasks.length} done</dd>${a.branch ? `<dt>Branch</dt><dd class="mono">${esc(a.branch)}</dd>` : ""}${a.checkout ? `<dt>Checkout</dt><dd class="mono">${esc(a.checkout.replace(D.root + "/", ""))}</dd>` : ""}</dl>
    </section>`;
  }
  function viewNow() {
    const quiet = !D.steps.some((s) => s.tone === "attention");
    return `<div class="cols">
      <section class="grow">
        <div><h1>Now</h1><p class="sub">${attention ? `${attention} thing${attention > 1 ? "s" : ""} need${attention > 1 ? "" : "s"} you.` : "Nothing needs you right now."} Each answer is a message you paste into the Claude session.</p></div>
        ${D.steps.filter((s) => s.tone !== "ok").map(stepHtml).join("")}
        ${D.steps.filter((s) => s.tone === "ok").map((s) => `<div class="banner" data-q><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l4 4 10-10"></path></svg><span>${esc(s.title)}</span></div>`).join("")}
        ${quiet && !D.steps.some((s) => s.tone === "ok") ? `<div class="banner"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l4 4 10-10"></path></svg><span>All clear. The session will regenerate this page when it needs you.</span></div>` : ""}
      </section>
      <aside class="side">
        ${activePanel()}
        <section class="panel"><div class="label">Health</div><ul class="plain" style="margin-top:10px">${D.health.map((h) => `<li class="kvrow"><span>${esc(h.label)}</span><span class="v-${esc(h.tone)}" style="text-align:right">${esc(h.value)}</span></li>`).join("")}</ul></section>
        <section class="panel"><div class="label">Recent</div>${D.recent.length ? `<ol class="plain recent" style="margin-top:10px">${D.recent.map((r) => `<li data-q><span class="when">${esc(when(r.at))}</span><span><a href="#card/${esc(r.card)}">${esc(r.card)}</a> · ${esc(r.text)}</span></li>`).join("")}</ol>` : `<p class="empty">No activity yet.</p>`}</section>
      </aside>
    </div>`;
  }

  // ---------- Board ----------
  function viewBoard() {
    const types = ["all", ...new Set(D.cards.map((c) => c.type))];
    const shown = D.cards.filter((c) => S.type === "all" || c.type === S.type);
    const note = (c) => {
      if (c.loopTrip) return `<div class="note t-warn">Loop guard stopped it</div>`;
      if (c.id === D.activeId && c.status === "plan" && !c.planApproved) return `<div class="note t-warn">Waiting for plan approval</div>`;
      if (c.status === "done") {
        const p = D.changes.pendingBranches.find((b) => b.branch === c.branch);
        return p ? `<div class="note t-warn">Knowledge not merged yet</div>` : `<div class="note t-ok">Knowledge in stable</div>`;
      }
      return "";
    };
    return `<div class="headrow"><div><h1>Board</h1><p class="sub">Cards by stage. One card is active at a time.</p></div>
      <div class="filters" role="group" aria-label="Filter by type">${types.map((t) => `<button type="button" class="pill" data-type="${esc(t)}" aria-pressed="${S.type === t}">${esc(t)} · ${t === "all" ? D.cards.length : D.cards.filter((c) => c.type === t).length}</button>`).join("")}</div></div>
      <div class="scroll"><div class="lanes">${ALL_STAGES.map((st) => {
        const cs = shown.filter((c) => c.status === st || (st === "close" && c.status === "aborted"));
        return `<section class="lane"><h2>${esc(st)} · ${cs.length}</h2>${cs.map((c) => `<a class="kcard${c.id === D.activeId ? " active" : ""}" href="#card/${esc(c.id)}" data-q>
          <div class="row"><span class="mono" style="color:var(--fg)">${esc(c.id)}</span>${typeChip(c.type)}</div>
          <div class="ttl">${esc(c.title)}</div>${note(c)}
          <div class="row"><span>${c.tasks.filter((t) => t[4] === "done").length}/${c.tasks.length} tasks</span><span>${c.recipes.length} recipes</span></div>
          ${c.branch ? `<div class="mono" style="font-size:11px;color:var(--muted2);overflow-wrap:anywhere">${esc(c.branch)}</div>` : ""}</a>`).join("")}</section>`;
      }).join("")}</div></div>
      <p class="empty" style="margin:0">Start the next card in the session: <code>/work-card new "&lt;what to build&gt;"</code> after creating its branch.</p>`;
  }

  // ---------- Card ----------
  function recipeTable(ids) {
    const rows = ids.map((id) => recipe(id) || { id, title: "(missing)", status: "missing" });
    if (!rows.length) return `<p class="empty">None.</p>`;
    return `<div class="scroll"><table><thead><tr><th>Recipe</th><th>Actor · surface</th><th>Status</th><th>Proof</th></tr></thead><tbody>${rows.map((r) => `<tr data-q><td><span class="mono">${esc(r.id)}</span><br>${esc(r.title)}</td><td>${esc([r.actor, r.surface].filter(Boolean).join(" · ") || "—")}</td><td>${statusChip(r.status)}</td><td>${r.proof ? `<span class="mono">${esc(r.proof)}</span>` : "—"}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function viewCard() {
    const c = card(S.card);
    if (!c) return `<h1>Card</h1>${empty("No cards yet. Start one in the session with /work-card new \"...\".")}`;
    const i = stageIdx(c.status);
    const planStep = D.steps.find((s) => s.plan === c.id);
    const subs = [["spec", "Spec"], ["plan", "Plan & tasks"], ["claims", `Claims · ${c.claims.length}`], ["recipes", `Recipes · ${c.recipes.length + c.keeps.length}`], ["log", "Log"], ["pr", "PR"]];
    let body = "";
    if (S.sub === "plan") {
      body = `<div class="cols"><section class="grow"><div class="panel scroll"><h2>Tasks · ${c.tasks.filter((t) => t[4] === "done").length} of ${c.tasks.length} done</h2>
        ${c.tasks.length ? `<table><thead><tr><th>#</th><th>Phase</th><th>Task</th><th>Done check</th><th>Status</th></tr></thead><tbody>${c.tasks.map((t) => `<tr data-q><td>${esc(t[0])}</td><td>${esc(t[1])}</td><td>${esc(t[2])}</td><td class="mono">${esc(t[3])}</td><td>${t[4] === "done" ? statusChip("done") : esc(t[4] || "todo")}</td></tr>`).join("")}</tbody></table>` : `<p class="empty">No tasks yet.</p>`}</div></section>
        <aside class="side"><section class="panel"><h2>Phases</h2>${c.phases.length ? `<ul class="plain">${c.phases.map((p) => `<li><b>${esc(p.id)}</b>: ${esc(p.text)}</li>`).join("")}</ul>` : `<p class="empty">Not planned yet.</p>`}</section>
        ${planStep ? `<section class="panel"><label class="field">What should change in the plan?<textarea data-change="${esc(c.id)}" placeholder="e.g. Split task 7 into two"></textarea></label><div class="actions" style="margin-top:10px"><button type="button" data-changeplan="${esc(c.id)}">Copy change request</button></div></section>` : ""}</aside></div>`;
    } else if (S.sub === "spec") body = c.docs.spec ? `<section class="panel prose">${c.docs.spec}</section>` : empty("No spec yet.");
    else if (S.sub === "claims") body = c.claims.length ? `<section class="panel"><p class="empty" style="margin:0 0 12px">The card may only write these paths in its checkout. Everything else stays read-only.</p><ul class="claims">${c.claims.map((g) => `<li data-q>${esc(g)}</li>`).join("")}</ul></section>` : empty(c.type === "discover" ? "Discover cards write no code, so they have no claims." : "No claims yet: nothing in the code is writable for this card.");
    else if (S.sub === "recipes") body = `<section class="panel"><h2>Delivers</h2>${recipeTable(c.recipes)}<h2 style="margin-top:18px">Keeps (must not break)</h2>${recipeTable(c.keeps)}</section>`;
    else if (S.sub === "log") body = c.log.length ? `<section class="panel"><ol class="plain recent">${[...c.log].reverse().map((e) => `<li data-q><span class="when">${esc(when(e.at))}</span><span>${esc([e.event, e.name, e.reason, e.detail, e.task && `task ${e.task}`, e.mustFix !== undefined && `${e.mustFix} must-fix`, e.type, e.branch].filter(Boolean).join(" · "))}</span></li>`).join("")}</ol></section>` : empty("No events yet.");
    else if (S.sub === "pr") body = c.docs.pr ? `<section class="panel prose">${c.docs.pr}</section>` : empty("The PR description is written when the card closes. You push the branch and paste it.");
    return `<div class="headrow"><div style="min-width:0">
        <div class="tags" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span class="mono" style="color:var(--muted)">${esc(c.id)}</span>${typeChip(c.type)}${chip(c.status + (planStep ? " · waiting for you" : ""), planStep ? "t-warn" : STATUS_TONE[c.status] || "t-accent")}</div>
        <h1 style="margin-top:6px">${esc(c.title)}</h1>
        <p class="sub" style="font-size:14px">${c.branch ? `Code on <code>${esc(c.branch)}</code>${c.checkout ? ` in <code>${esc(c.checkout.replace(D.root + "/", ""))}</code>` : ""} · knowledge on the same-named branch` : "No branch."}</p></div>
        <div class="actions">${D.cards.length > 1 ? `<label class="sr" for="card-pick">Card</label><select id="card-pick" style="font:inherit;font-size:14px;min-height:42px;border-radius:8px;border:1px solid var(--line2);background:var(--surface);color:var(--fg);padding:0 10px">${[...D.cards].reverse().map((x) => `<option value="${esc(x.id)}"${x.id === c.id ? " selected" : ""}>${esc(x.id)} · ${esc(x.title)}</option>`).join("")}</select>` : ""}
        ${planStep ? copyBtn(planStep.actions[0].text, "Copy approval", true) + `<button type="button" data-act="card-change">Request changes</button>` : ""}</div></div>
      <ol class="stepper" aria-label="Stages">${D.stages.map((st, k) => `<li class="${c.status === "done" || k < i ? "done" : k === i ? "now" : ""}">${esc(cap(st))}${c.status === "done" || k < i ? " ✓" : ""}</li>`).join("")}</ol>
      <div class="subtabs" role="tablist" aria-label="Card sections">${subs.map(([id, label]) => `<button type="button" role="tab" data-sub="${id}" aria-selected="${S.sub === id}">${esc(label)}</button>`).join("")}</div>
      ${body}`;
  }

  // ---------- Docs ----------
  function viewDocs() {
    const d = D.docs.find((x) => x.id === S.doc) || D.docs[0];
    return `<div class="cols">
      <nav class="side doclist" aria-label="Documents" style="flex:1 1 240px">
        <div><div class="label" style="margin-bottom:6px">Project</div>${D.docs.map((x) => `<a href="#docs" data-doc="${esc(x.id)}" aria-current="${d && x.id === d.id}">${esc(x.title)}</a>`).join("") || `<p class="empty">No documents yet.</p>`}</div>
        <div><div class="label" style="margin-bottom:6px">Accepted decisions</div>${D.adrs.map((a) => `<a href="#decisions" data-adr="${esc(a.id)}"><span class="mono" style="color:var(--muted2)">${esc(a.id)}</span> ${esc(a.title)}</a>`).join("") || `<p class="empty">None yet.</p>`}</div>
        <p class="empty" style="font-size:12px">Showing the knowledge repo on <code>${esc(D.kBranch || "?")}</code>. <a href="#changes">See what changed</a>.</p>
      </nav>
      <article class="grow panel prose" style="padding:28px 32px;max-width:none">${d ? `<div class="headrow" style="margin-bottom:8px"><h1>${esc(d.title)}</h1><span class="mono" style="color:var(--muted2);font-size:12px">${esc(d.path)}</span></div>${d.html}` : `<p class="empty">No brief yet. A card writes it as it learns the project.</p>`}</article>
    </div>`;
  }

  // ---------- Rules & recipes ----------
  function trace(ruleId) {
    const row = D.rules.flatMap((r) => r.rows).find((x) => x.id === ruleId);
    if (!row) return `<p class="empty">Select a rule to trace it.</p>`;
    const short = ruleId.split("-").pop();
    const rs = D.recipes.filter((r) => (r.rules || []).some((x) => x === ruleId || x === short));
    const decs = [...new Set((row.source.match(/DEC-\d+/g) || []))];
    const adrs = D.adrs.filter((a) => decs.some((d) => (a.resolves || "").includes(d)) || (row.source || "").includes(a.id));
    const cs = D.cards.filter((c) => rs.some((r) => c.recipes.includes(r.id) || c.keeps.includes(r.id)));
    const proofs = rs.filter((r) => r.proof);
    const locked = rs.length && rs.every((r) => r.status === "locked");
    return `<div class="label">Trace · ${esc(ruleId)}</div><p style="margin:8px 0 12px;font-size:14px">${esc(row.rule)}</p>
      <ol class="trace">
        <li><div class="k">Source</div>${esc(row.source || "—")}</li>
        <li><div class="k">Decided in</div>${decs.length || adrs.length ? [...decs, ...adrs.map((a) => a.id)].map((x) => `<a href="#decisions" data-adr="${esc(x)}">${esc(x)}</a>`).join(" → ") : "—"}</li>
        <li><div class="k">Proven by</div>${rs.length ? rs.map((r) => `<span class="mono">${esc(r.id)}</span> ${statusChip(r.status)}`).join("<br>") : "no recipe cites it yet"}</li>
        <li><div class="k">Tests</div>${proofs.length ? proofs.map((r) => `<span class="mono">${esc(r.proof)}</span>`).join("<br>") : "not written yet"}</li>
        <li><div class="k">Delivered by</div>${cs.length ? cs.map((c) => `<a href="#card/${esc(c.id)}">${esc(c.id)} · ${esc(c.title)}</a>`).join("<br>") : "—"}</li>
      </ol>
      <div style="margin-top:12px">${locked ? `<div class="banner" style="padding:8px 10px;font-size:12px">Locked: every recipe that proves it passes its test.</div>` : rs.length ? `<div class="chip t-warn" style="white-space:normal;line-height:1.45;padding:8px 10px;border-radius:8px">Locks when ${rs.map((r) => r.id.split("/")[1].slice(0, 3)).join(", ")} pass their tests.</div>` : ""}</div>`;
  }
  function viewRules() {
    const allRows = D.rules.flatMap((r) => r.rows);
    if (!S.rule && allRows.length) S.rule = allRows[0].id;
    const flows = [...new Set(D.recipes.map((r) => r.flow))];
    return `<div><h1>Rules &amp; recipes</h1><p class="sub">Business rules say what must be true. Recipes prove it, one observable behavior at a time.</p></div>
      <div class="cols"><section class="grow">
        ${D.rules.length ? D.rules.map((r) => `<div class="panel scroll"><h2>Business rules · ${esc(r.domain)}</h2>${r.rows.length ? `<table><thead><tr><th>ID</th><th>Rule</th><th>Source</th><th>Status</th></tr></thead><tbody>${r.rows.map((x) => `<tr class="click${S.rule === x.id ? " sel" : ""}" data-rule="${esc(x.id)}" data-q tabindex="0"><td class="mono">${esc(x.id)}</td><td>${esc(x.rule)}</td><td>${esc(x.source)}</td><td>${statusChip(x.status)}</td></tr>`).join("")}</tbody></table>` : `<div class="prose">${r.html}</div>`}</div>`).join("") : empty("No business rules recorded yet. Cards and the rule-extractor role write them as they learn the project.")}
        ${flows.length ? flows.map((f) => {
          const rs = D.recipes.filter((r) => r.flow === f);
          const n = (s) => rs.filter((r) => r.status === s).length;
          return `<div class="panel scroll"><div class="headrow"><h2>Recipes · ${esc(f)}</h2><span class="empty" style="font-size:13px">${rs.length} recipes · ${n("locked")} locked · ${n("confirmed")} confirmed · ${n("draft")} draft</span></div>
            <table><thead><tr><th>Step</th><th>Recipe</th><th>Actor · surface</th><th>Rules</th><th>Status</th><th>Proof</th></tr></thead><tbody>${rs.map((r) => `<tr data-q><td>${esc(r.step)}</td><td>${esc(r.title)}${r.open.length ? ` <span class="chip t-warn">${esc(r.open.join(", "))}</span>` : ""}</td><td>${esc([r.actor, r.surface].filter(Boolean).join(" · ") || "—")}</td><td class="mono">${esc((r.rules || []).join(", ") || "—")}</td><td>${statusChip(r.status)}</td><td>${r.proof ? `<span class="mono">${esc(r.proof)}</span>` : "—"}</td></tr>`).join("")}</tbody></table></div>`;
        }).join("") : empty("No recipes yet. /extract-recipes or a card's intake writes them.")}
      </section>
      <aside class="side"><section class="panel" style="position:sticky;top:130px">${trace(S.rule)}</section></aside></div>`;
  }

  // ---------- Decisions ----------
  function viewDecisions() {
    const a = D.adrs.find((x) => x.id === S.adr);
    const affects = a ? D.rules.flatMap((r) => r.rows).filter((x) => (x.source || "").includes(a.id) || (a.resolves && (x.source || "").includes(a.resolves.split(/[\s,]/)[0]))) : [];
    return `<div><h1>Decisions</h1><p class="sub">Open questions block the cards that link them. Accepted ones become ADRs and are never edited, only superseded.</p></div>
      <section style="display:flex;flex-direction:column;gap:12px"><div class="label">Open · ${D.openDecs.length}</div>
        ${D.openDecs.length ? D.openDecs.map((d) => `<article class="step" data-q><div class="cols">
          <div class="grow" style="gap:10px"><div class="tags"><span class="sub2">${esc(d.id)}</span>${d.blocks.length ? chip(`blocks ${d.blocks.join(", ")}`, "t-warn") : ""}${d.raisedBy ? `<span class="sub2">raised by ${esc(d.raisedBy)}</span>` : ""}</div><h3>${esc(d.title)}</h3><div class="prose" style="font-size:14px">${d.html}</div></div>
          <div class="side" style="gap:10px">${decisionInput(d)}<button type="button" class="primary" data-answer="${esc(d.id)}">Copy answer for the session</button></div>
        </div></article>`).join("") : `<p class="empty">Nothing open.</p>`}
      </section>
      <section class="cols"><div class="grow" style="gap:10px"><div class="label">Accepted · ${D.adrs.length}</div>
        ${D.adrs.length ? [...D.adrs].reverse().map((x) => `<a href="#decisions" class="adr${x.id === S.adr ? " sel" : ""}" data-adr="${esc(x.id)}" data-q><span class="mono" style="color:var(--muted)">${esc(x.id)}</span><span style="flex:1;font-weight:${x.id === S.adr ? 600 : 400}">${esc(x.title)}</span><span style="font-size:12px;color:var(--muted2)">${esc(x.resolves ? `from ${x.resolves}` : x.card || "")}</span></a>`).join("") : `<p class="empty">No accepted decisions yet.</p>`}</div>
        <aside class="side">${a ? `<section class="panel"><div class="label">History · ${esc(a.id)}</div><ol class="trace" style="margin-top:12px">
          ${a.resolves ? `<li><div class="k">Question</div>${esc(a.resolves)}</li>` : ""}
          <li><div class="k">${esc(a.date || "")} · accepted${a.card ? ` in ${esc(a.card)}` : ""}</div>${esc(a.title)}</li>
          <li><div class="k">Status</div>${esc(a.status || "accepted")}</li>
          <li><div class="k">Affects</div>${affects.length ? affects.map((r) => `<a href="#rules" data-rule="${esc(r.id)}">${esc(r.id)}</a>`).join(", ") : "—"}${a.card ? ` · <a href="#card/${esc(a.card)}">${esc(a.card)}</a>` : ""}</li></ol>
          <details style="margin-top:12px"><summary style="cursor:pointer;font-size:14px">Read the ADR</summary><div class="prose" style="font-size:14px;margin-top:8px">${a.html}</div></details></section>` : ""}</aside></section>`;
  }

  // ---------- Changes ----------
  function viewChanges() {
    const C = D.changes;
    const pend = C.pendingBranches;
    const head = `<div class="headrow"><div><h1>Changes</h1><p class="sub">What the current card changed in knowledge, compared with stable.</p></div>
      ${C.branch && C.branch !== "main" ? `<span class="chip outline" style="font-size:13px;padding:6px 12px">${esc(C.branch)} vs main · ${C.commits} commit${C.commits === 1 ? "" : "s"} · ${C.dirty ? "unsaved changes" : "all saved"}</span>` : ""}</div>`;
    let body;
    if (!C.branch || C.branch === "main") body = empty("The knowledge repo is on main (stable). Changes appear here while a card works on its branch.");
    else if (!C.files.length) body = empty("This card hasn't changed any knowledge yet.");
    else {
      const f = C.files.find((x) => x.path === S.file) || C.files[0];
      body = `<div class="cols"><section class="side panel" style="padding:14px"><h2 style="margin:4px 6px 10px">${C.files.length} file${C.files.length === 1 ? "" : "s"}</h2><ul class="plain files">${C.files.map((x) => `<li class="${x.path === f.path ? "sel" : ""}" data-file="${esc(x.path)}" data-q tabindex="0"><span class="p">${esc(x.path)}</span><span>${x.kind === "new, unsaved" ? `<span class="v-warn">unsaved</span>` : `<span class="add-n">+${x.add}</span> <span class="del-n">−${x.del}</span>`}</span></li>`).join("")}</ul></section>
        <section class="grow panel" style="padding:0;overflow:hidden"><div style="display:flex;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line);font-size:13px"><span class="mono">${esc(f.path)}</span><span class="empty" style="font-size:12px">${esc(f.kind)}</span></div><pre class="diff">${C.diffs[f.path] || ""}</pre></section></div>`;
    }
    const merges = pend.length ? `<section class="panel"><h2>Waiting to merge into stable · ${pend.length}</h2><ul class="plain">${pend.map((p) => `<li class="kvrow" data-q><span><span class="mono">${esc(p.branch)}</span>${p.card ? ` · <a href="#card/${esc(p.card)}">${esc(p.card)}</a>` : ""}${p.type === "discover" ? " · discover" : " · after its code is merged"}</span>${copyBtn(`! node .workstation/bin/merge-knowledge.mjs ${p.branch}`, "Copy merge command")}</li>`).join("")}</ul></section>` : "";
    return head + body + merges;
  }

  // ---------- Debt ----------
  function viewDebt() {
    const statuses = ["open", "scheduled", "paid"];
    const rows = D.debt.filter((d) => d.status === S.debt);
    return `<div class="headrow"><div><h1>Debt</h1><p class="sub">Shortcuts taken on purpose, so none of them are forgotten.</p></div>
      <div class="filters" role="group" aria-label="Filter by status">${statuses.map((s) => `<button type="button" class="pill" data-debt="${s}" aria-pressed="${S.debt === s}">${s} · ${D.debt.filter((d) => d.status === s).length}</button>`).join("")}</div></div>
      ${rows.length ? rows.map((d) => `<section class="panel" data-q><div class="cols"><div class="grow" style="gap:6px"><div class="tags" style="display:flex;gap:8px;flex-wrap:wrap"><span class="mono" style="color:var(--muted)">${esc(d.id)}</span>${d.severity ? chip(d.severity, d.severity === "high" ? "t-bad" : d.severity === "medium" ? "t-warn" : "t-neutral") : ""}${statusChip(d.status)}</div><h3>${esc(d.title)}</h3>
        <details><summary style="cursor:pointer;font-size:14px;color:var(--muted)">Details</summary><div class="prose" style="font-size:14px;margin-top:8px">${d.html}</div></details></div>
        <dl class="kv side">${d.area ? `<dt>Area</dt><dd class="mono">${esc(d.area)}</dd>` : ""}${d.card ? `<dt>Created by</dt><dd><a href="#card/${esc(d.card)}">${esc(d.card)}</a></dd>` : ""}</dl></div></section>`).join("") : empty(D.debt.length ? `No ${S.debt} debt.` : "No debt recorded yet. When a card takes a shortcut, it writes a DEBT file saying what it did, why, what leaving it costs and how to pay it off.")}`;
  }

  // ---------- Metrics ----------
  function viewMetrics() {
    const M = D.metrics;
    const sum = (k) => M.reduce((s, m) => s + (m[k] || 0), 0);
    const reviewed = M.filter((m) => m.firstReviewClean !== null);
    const cols = ["id", "type", "status", "hours", "reviewRounds", "mustFix", "interventions", "loopTrips", "sensorFails", "decisions", "debt"];
    const heads = ["Card", "Type", "Status", "Hours", "Review rounds", "Must-fix", "Interventions", "Loop trips", "Sensor fails", "Decisions", "Debt"];
    const cell = (v) => (v === null || v === undefined ? "—" : v === true ? "yes" : v === false ? "no" : esc(v));
    return `<div><h1>Metrics</h1><p class="sub">Is the process working? Each number comes from the cards' logs.</p></div>
      <div class="grid4">
        <section class="panel tile"><div class="empty" style="font-size:13px">Cards done</div><div class="n">${M.filter((m) => m.status === "done").length} <span style="font-size:15px;color:var(--muted2);font-weight:500">of ${M.length}</span></div></section>
        <section class="panel tile"><div class="empty" style="font-size:13px">First review clean</div><div class="n">${reviewed.length ? `${reviewed.filter((m) => m.firstReviewClean).length}/${reviewed.length}` : "—"}</div><div class="s">${reviewed.length ? "" : "no reviews yet"}</div></section>
        <section class="panel tile"><div class="empty" style="font-size:13px">Your interventions</div><div class="n">${sum("interventions")}</div><div class="s">answers to questions don't count</div></section>
        <section class="panel tile"><div class="empty" style="font-size:13px">Loop-guard trips</div><div class="n">${sum("loopTrips")}</div></section>
      </div>
      <section class="panel scroll"><h2>Per card</h2>${M.length ? `<table style="min-width:900px"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${M.map((m) => `<tr data-q>${cols.map((k) => `<td>${k === "id" ? `<a href="#card/${esc(m.id)}">${esc(m.id)}</a>` : cell(m[k])}</td>`).join("")}</tr>`).join("")}</tbody></table>` : `<p class="empty">No card logs yet.</p>`}</section>`;
  }

  // ---------- Settings ----------
  function viewSettings() {
    const T = D.settings, g = T.git, k = T.knowledge, l = T.loopGuard, o = T.outside;
    const cmd = (v) => (v ? `<span class="mono">${esc(v)}</span>` : `<span class="empty" style="font-size:13px">not set</span>`);
    return `<div class="headrow"><div><h1>Settings</h1><p class="sub">Read-only. You change these in <code>.workstation/config.json</code> and <code>policy.json</code>; agents can't.</p></div>
      <span class="empty" style="font-size:13px">Workstation <span class="mono">${esc(D.version.ref || "unknown")}${D.version.commit ? ` @ ${esc(D.version.commit)}` : ""}</span></span></div>
      <div class="grid2">
        <section class="panel"><h2>Checks</h2><dl class="kv"><dt>Profile</dt><dd>${esc(T.profile)}</dd>${Object.entries(T.sensors).map(([n, v]) => `<dt>${esc(n)}</dt><dd>${cmd(v)}</dd>`).join("")}${Object.entries(T.proof).map(([n, v]) => `<dt>Proof · ${esc(n)}</dt><dd>${cmd(v)}</dd>`).join("")}<dt>Tools from</dt><dd>${T.tools.length ? `<span class="mono">${esc(T.tools.join(", "))}</span> (in the card checkout)` : "the system PATH"}</dd></dl></section>
        <section class="panel"><h2>Git scope</h2><dl class="kv"><dt>Protected</dt><dd class="mono">${esc((g.protectedBranches || []).join(", "))}</dd><dt>Work branches</dt><dd class="mono">${esc((g.workBranches || []).join(", "))}</dd><dt>Pushing</dt><dd>${g.allowPush ? "Agents may push work branches" : "Yours. Agents commit locally only."}</dd><dt>Worktrees</dt><dd class="mono">${esc(g.worktreeDir || "")}</dd><dt>Always yours</dt><dd>--no-verify, git config, clean, history rewrites, deleting protected branches</dd></dl></section>
        <section class="panel"><h2>Saving knowledge</h2><dl class="kv"><dt>Auto-commit</dt><dd>${k.autoCommit ? "On: after every stage, plan approval, done or abort" : "Off"}</dd><dt>Auto-merge</dt><dd>${k.autoMerge === "always" ? "every card, when done" : k.autoMerge === "discover" ? "discover cards, when done" : "off: you merge"}</dd><dt>Repo</dt><dd class="mono">.workstation/ · main = stable</dd></dl></section>
        <section class="panel"><h2>Loop guard</h2><dl class="kv"><dt>Same command</dt><dd>${l.sameCommandMax}× with no change in between</dd><dt>Same edit</dt><dd>${l.sameEditMax}×</dd><dt>Undo / redo</dt><dd>${l.revertMax}×</dd><dt>Edits to one code file</dt><dd>${l.fileEditBudget} (workstation docs don't count)</dd><dt>Tool calls per session</dt><dd>${l.toolCallsMax}</dd></dl></section>
        <section class="panel"><h2>Outside the project</h2><dl class="kv"><dt>Claude memory</dt><dd>${o.claudeMemory ? "Allowed for this project only" : "Blocked"}</dd><dt>Also allowed</dt><dd>${o.allow && o.allow.length ? `<span class="mono">${esc(o.allow.join(", "))}</span>` : "nothing"}</dd><dt>Everything else</dt><dd>Blocked</dd></dl></section>
        <section class="panel"><h2>Boundaries</h2><p style="margin:0 0 10px;font-size:13px;color:var(--fg2)">${T.rulesCount} rules decide who may write where. Card types: ${T.cardTypes.map((t) => `<code>${esc(t)}</code>`).join(" ")}.</p><details><summary style="cursor:pointer;font-size:14px">View all rules (INDEX.md)</summary><div class="prose" style="font-size:13px;margin-top:8px">${T.indexHtml}</div></details></section>
      </div>`;
  }

  const VIEWS = { now: viewNow, board: viewBoard, card: viewCard, docs: viewDocs, rules: viewRules, decisions: viewDecisions, changes: viewChanges, debt: viewDebt, metrics: viewMetrics, settings: viewSettings };

  // ---------- render, routing, search ----------
  function applySearch() {
    const q = S.q.trim().toLowerCase();
    document.querySelectorAll("#main [data-q]").forEach((el) => el.classList.toggle("hidden", !!q && !el.textContent.toLowerCase().includes(q)));
  }
  function render(keepFocus) {
    app.innerHTML = header() + `<main id="main">${VIEWS[S.tab]()}</main>`;
    document.title = `${TABS.find((t) => t[0] === S.tab)[1]} · Workstation · ${D.project}`;
    applySearch();
    if (keepFocus) { const q = document.getElementById("q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }
  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    const [tab, arg] = h.split("/");
    S.tab = VIEWS[tab] ? tab : "now";
    if (tab === "card" && arg && card(arg)) S.card = arg;
    render();
    window.scrollTo(0, 0);
  }

  const toast = (t) => { const el = document.getElementById("toast"); el.textContent = t; el.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), 1600); };
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); }
    catch { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch (e) {} ta.remove(); }
    toast("Copied. Paste it into the Claude session.");
  };

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-opt],[data-copy],[data-answer],[data-changeplan],[data-act],[data-type],[data-sub],[data-doc],[data-rule],[data-adr],[data-file],[data-debt]");
    if (!t) return;
    const d = t.dataset;
    if (d.copy !== undefined) return copy(d.copy);
    if (d.answer) {
      const v = (document.querySelector(`textarea[data-dec="${CSS.escape(d.answer)}"]`) || {}).value || "";
      if (!v.trim()) return toast("Write your decision first.");
      return copy(`Decision ${d.answer}: ${v.trim()}\nRecord it (resolve the DEC, write an ADR if it's a lasting decision) and continue.`);
    }
    if (d.changeplan) {
      const v = (document.querySelector(`textarea[data-change="${CSS.escape(d.changeplan)}"]`) || {}).value || "";
      if (!v.trim()) return toast("Write what should change first.");
      return copy(`Change the plan for ${d.changeplan}: ${v.trim()}\nThen show me the updated plan for approval.`);
    }
    if (d.act === "reload") return location.reload();
    if (d.act === "card-change") { S.sub = "plan"; render(); const ta = document.querySelector(`textarea[data-change="${CSS.escape(S.card)}"]`); if (ta) { ta.scrollIntoView({ block: "center" }); ta.focus(); } return; }
    if (d.opt) { const ta = document.querySelector(`textarea[data-dec="${CSS.escape(d.for)}"]`); if (ta) { if (!ta.value.trim() || /^[A-Z0-9]+, because /.test(ta.value)) ta.value = `${d.opt}, because `; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } document.querySelectorAll(`[data-for="${CSS.escape(d.for)}"]`).forEach((b) => b.setAttribute("aria-pressed", String(b === t))); return; }
    if (d.act === "toggle-change") { const box = document.querySelector(`[data-change-box="${CSS.escape(d.card)}"]`); if (box) { box.classList.toggle("hidden"); box.querySelector("textarea").focus(); } return; }
    if (d.type) { S.type = d.type; return render(); }
    if (d.sub) { S.sub = d.sub; return render(); }
    if (d.debt) { S.debt = d.debt; return render(); }
    if (d.file) { S.file = d.file; return render(); }
    if (d.doc) { e.preventDefault(); S.doc = d.doc; if (S.tab !== "docs") location.hash = "#docs"; else render(); return; }
    if (d.rule) { e.preventDefault(); S.rule = d.rule; if (S.tab !== "rules") location.hash = "#rules"; else render(); return; }
    if (d.adr) { e.preventDefault(); S.adr = d.adr.startsWith("ADR") ? d.adr : (D.adrs.find((a) => (a.resolves || "").includes(d.adr)) || {}).id || S.adr; if (S.tab !== "decisions") location.hash = "#decisions"; else render(); return; }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); document.getElementById("q").focus(); }
    if (e.key === "Enter" && e.target.matches("tr[data-rule],li[data-file]")) e.target.click();
  });
  document.addEventListener("input", (e) => { if (e.target.id === "q") { S.q = e.target.value; applySearch(); } });
  document.addEventListener("change", (e) => { if (e.target.id === "card-pick") location.hash = `#card/${e.target.value}`; });
  window.addEventListener("hashchange", route);
  route();
})();
