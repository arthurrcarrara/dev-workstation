/* Workstation console UI. Renders the embedded data (#ws-data) into tabs. No network access. */
(() => {
  "use strict";
  let D = JSON.parse(document.getElementById("ws-data").textContent);
  const LIVE = !!D.serve; // served by serve.mjs: buttons act directly instead of copying messages
  const app = document.getElementById("app");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ALL_STAGES = [...D.stages, "done"];
  const TABS = [["now", "Now"], ["board", "Board"], ["card", "Card"], ["docs", "Docs"], ["rules", "Rules & recipes"], ["trace", "Trace map"], ["decisions", "Decisions"], ["changes", "Changes"], ["debt", "Debt"], ["metrics", "Metrics"], ["settings", "Settings"]];
  // Everything you can point at has its own address (#tab/arg/sub), so the browser's Back,
  // the breadcrumb's Back and bookmarks all work. Only search text and open/closed sections live here.
  const S = { tab: "now", arg: "", sub: "", q: "", folds: {}, trail: [], board: { needs: false, source: "all" }, traceGaps: true };

  // ---------- small helpers ----------
  const TYPE_TONE = { new: "t-accent", maintain: "t-neutral", modernize: "t-ok", discover: "t-purple" };
  const STATUS_TONE = { locked: "t-ok", confirmed: "t-accent", accepted: "t-accent", proved: "t-ok", "not proven": "t-warn", "file missing": "t-bad", missing: "t-bad", superseded: "t-neutral", constraint: "t-purple", draft: "t-warn", done: "t-ok", aborted: "t-bad", open: "t-warn", scheduled: "t-accent", paid: "t-ok" };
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
  const attn = () => D.steps.filter((s) => s.tone === "attention").length;
  const pendingInbox = () => (D.inbox || []).filter((i) => i.status === "pending");
  const badgesOf = () => ({ now: attn(), decisions: D.openDecs.filter((d) => !d.stale).length, debt: D.debt.filter((d) => d.status === "open").length });

  // ---------- reviews: your verdict on a spec, plan, doc, ADR, rule, recipe, diagram or debt item ----------
  const reviewsOf = (kind, id) => (D.reviews || {})[`${kind}:${id}`] || [];
  const VERDICT = { approve: ["Approved", "t-ok"], changes: ["Changes requested", "t-warn"], comment: ["Commented", "t-neutral"], answer: ["Answered", "t-accent"] };
  function reviewStatus(kind, id) {
    const last = reviewsOf(kind, id).filter((r) => VERDICT[r.verdict]).pop();
    if (!last) return chip("Not reviewed", "t-neutral");
    const [label, tone] = VERDICT[last.verdict];
    return `<span class="chip ${tone}" title="${esc(last.note || "")}">${esc(label)} · ${esc(when(last.at))}</span>`;
  }
  // compact = one line for table rows; otherwise a bar with Approve / Request changes / Comment.
  function reviewBar(kind, id, label, compact = false) {
    const data = `data-rv-kind="${esc(kind)}" data-rv-id="${esc(id)}" data-rv-label="${esc(label)}"`;
    const hist = reviewsOf(kind, id);
    return `<div class="review${compact ? " compact" : ""}" ${data}>
      <div class="rvrow">${reviewStatus(kind, id)}
        <button type="button" class="${compact ? "sm" : "primary sm"}" data-review="approve">${LIVE ? "Approve" : "Copy approval"}</button>
        <button type="button" class="sm" data-review-open="changes">Request changes</button>
        ${compact ? "" : `<button type="button" class="sm" data-review-open="comment">Comment</button>`}
        ${hist.length && !compact ? `<details class="rvhist"><summary>History · ${hist.length}</summary><ol class="plain recent">${[...hist].reverse().map((r) => `<li><span class="when">${esc(when(r.at))}</span><span>${esc((VERDICT[r.verdict] || [r.verdict])[0])}${r.note ? `: ${esc(r.note)}` : ""}</span></li>`).join("")}</ol></details>` : ""}
      </div>
      <div class="rvbox hidden"><textarea placeholder="What should change, and why?"></textarea><div class="actions"><button type="button" class="primary sm" data-review-send>${LIVE ? "Send" : "Copy message"}</button><button type="button" class="sm" data-review-cancel>Cancel</button></div></div>
    </div>`;
  }
  const reviewMessage = (verdict, label, note) => (verdict === "approve" ? `I approved ${label}.${note ? ` ${note}` : ""}` : verdict === "changes" ? `Please change ${label}: ${note}` : `A comment on ${label}: ${note}`);

  // ---------- header ----------
  function header() {
    const a = card(D.activeId);
    return `<header class="top">
      <div class="bar">
        <div class="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2"></rect><path d="M8 21h8M12 18v3M7 9l3 2-3 2M12 13h5"></path></svg>
          <b>Workstation console</b><span aria-hidden="true" style="color:var(--muted2)">/</span><span class="proj">${esc(D.project)}</span>
        </div>
        <div class="meta">
          ${a ? `<a class="chip t-accent" href="#card/${esc(a.id)}" style="text-decoration:none">${esc(a.id)} · ${esc(a.status)}</a>` : chip(D.role === "session" ? "no active card" : D.role)}
          ${a && a.branch ? `<span class="chip outline">${esc(a.branch)}</span>` : ""}
          ${LIVE ? `<span class="live" title="Connected to serve.mjs: changes appear as they happen"><span class="dot"></span>Live</span>` : `<span title="${esc(D.generatedAt)}">Updated ${esc(ago(D.generatedAt))}</span>
          <button type="button" data-act="reload" style="min-height:34px;padding:5px 12px;font-size:13px">Reload</button>`}
          <label class="search"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg><span class="sr">Search</span><input id="q" type="search" placeholder="Search cards, rules, decisions  /" value="${esc(S.q)}"></label>
        </div>
      </div>
      <nav class="tabs" aria-label="Console sections">${TABS.map(([id, label]) => `<a href="#${id}"${S.tab === id ? ' aria-current="page"' : ""}>${esc(label)}${badgesOf()[id] ? `<span class="badge">${badgesOf()[id]}</span>` : ""}</a>`).join("")}</nav>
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
        <div class="actions"><button type="button" class="primary" data-answer="${esc(dec.id)}">${LIVE ? "Send answer" : "Copy answer"}</button><a href="#decisions/${esc(dec.id)}">Open decision →</a></div>` : ""}
      ${s.actions.map((a, i) => actionHtml(s, a, i)).join("")}
      ${s.plan ? `<div class="hidden" data-change-box="${esc(s.plan)}"><label class="field">What should change in the plan?<textarea data-change="${esc(s.plan)}" placeholder="e.g. Split task 7 into two"></textarea></label><div class="actions" style="margin-top:8px"><button type="button" data-changeplan="${esc(s.plan)}">${LIVE ? "Send change request" : "Copy change request"}</button></div></div>` : ""}
    </article>`;
  }
  // One suggested action of a step. Live: things the server can do become buttons that do them;
  // messages for Claude get "Send". Commands that stay yours (like git push) are always copied.
  function actionHtml(s, a, i) {
    const t = a.text, extra = i === 0 && s.plan ? `<button type="button" data-act="toggle-change" data-card="${esc(s.plan)}">Request changes</button><a href="#card/${esc(s.plan)}">Review the full plan →</a>` : "";
    let btn = copyBtn(t, i === 0 && s.plan ? "Copy approval" : "Copy", i === 0);
    if (LIVE) {
      const merge = t.match(/merge-knowledge\.mjs\s+(\S+)(\s+--discard)?/);
      if (/reset-guard\.mjs/.test(t)) btn = `<button type="button" class="primary" data-act="reset-guard">Reset the loop guard</button>`;
      else if (merge) btn = `<button type="button" class="${merge[2] ? "" : "primary"}" data-merge="${esc(merge[1])}"${merge[2] ? " data-discard" : ""}>${merge[2] ? "Discard it" : "Merge into stable"}</button>`;
      else if (s.plan && i === 0) btn = `<button type="button" class="primary" data-approve-plan="${esc(s.plan)}">Approve plan</button>`;
      else if (a.kind === "message") btn = `<button type="button" class="${i === 0 ? "primary" : ""}" data-send="${esc(t)}">Send to the session</button>${copyBtn(t)}`;
      if (a.kind !== "terminal" || /reset-guard|merge-knowledge/.test(t)) return `<div class="act"><span class="k">${esc(a.label)}</span>${a.kind === "message" && !(s.plan && i === 0) ? `<pre class="msg">${esc(t)}</pre>` : ""}<div class="actions">${btn}${extra}</div></div>`;
    }
    return `<div class="act"><span class="k">${esc(a.label)}</span><pre class="msg">${esc(t)}</pre><div class="actions">${btn}${extra}</div></div>`;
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
    const pend = pendingInbox(), recentIn = (D.inbox || []).filter((i) => i.status === "delivered").slice(-4).reverse();
    return `<div class="cols">
      <section class="grow">
        <div><h1>Now</h1><p class="sub">${attn() ? `${attn()} thing${attn() > 1 ? "s" : ""} need${attn() > 1 ? "" : "s"} you.` : "Nothing needs you right now."} ${LIVE ? "What you do here goes straight to the Claude session." : "Each answer is a message you paste into the Claude session."}</p></div>
        ${D.steps.filter((s) => s.tone !== "ok").map(stepHtml).join("")}
        ${D.steps.filter((s) => s.tone === "ok").map((s) => `<div class="banner" data-q><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l4 4 10-10"></path></svg><span>${esc(s.title)}</span></div>`).join("")}
        ${quiet && !D.steps.some((s) => s.tone === "ok") ? `<div class="banner"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l4 4 10-10"></path></svg><span>All clear. The session will regenerate this page when it needs you.</span></div>` : ""}
      </section>
      <aside class="side">
        ${LIVE ? `<section class="panel"><div class="label">To the session</div>
          ${pend.length ? `<ul class="plain inbox" style="margin-top:10px">${pend.map((i) => `<li><span class="chip t-warn">waiting</span><span class="txt">${esc(i.message.split("\n")[0])}</span><button type="button" class="link" data-withdraw="${esc(i.id)}">Withdraw</button></li>`).join("")}</ul><p class="empty" style="font-size:12px;margin:8px 0 0">Delivered when Claude finishes its current step, or with your next message in the session.</p>` : `<p class="empty" style="margin:8px 0 0;font-size:13px">Nothing waiting.</p>`}
          ${recentIn.length ? `<details class="rvhist" style="margin-top:8px"><summary>Delivered · ${recentIn.length}</summary><ol class="plain recent">${recentIn.map((i) => `<li><span class="when">${esc(when(i.deliveredAt))}</span><span>${esc(i.message.split("\n")[0])}</span></li>`).join("")}</ol></details>` : ""}
          <label class="field" style="margin-top:12px">Message the session<textarea id="msg-session" placeholder="e.g. Use the existing logger in task 3"></textarea></label>
          <div class="actions" style="margin-top:8px"><button type="button" data-act="send-message">Send</button></div></section>` : ""}
        ${activePanel()}
        <section class="panel"><div class="label">Health</div><ul class="plain" style="margin-top:10px">${D.health.map((h) => `<li class="kvrow"><span>${esc(h.label)}</span><span class="v-${esc(h.tone)}" style="text-align:right">${esc(h.value)}</span></li>`).join("")}</ul></section>
        <section class="panel"><div class="label">Recent</div>${D.recent.length ? `<ol class="plain recent" style="margin-top:10px">${D.recent.map((r) => `<li data-q><span class="when">${esc(when(r.at))}</span><span><a href="#card/${esc(r.card)}">${esc(r.card)}</a> · ${esc(r.text)}</span></li>`).join("")}</ol>` : `<p class="empty">No activity yet.</p>`}</section>
      </aside>
    </div>`;
  }

  // ---------- navigation helpers: breadcrumbs, back, folds ----------
  const enc = (s) => encodeURIComponent(s);
  const crumbs = (items) => {
    if (items.length < 2) return "";
    const parent = items[items.length - 2][1];
    return `<nav class="crumbs" aria-label="Breadcrumb"><button type="button" class="back" data-act="back" data-parent="${esc(parent)}">← Back</button><ol>${items.map(([label, href], i) => `<li>${i < items.length - 1 ? `<a href="${esc(href)}">${esc(label)}</a>` : `<span aria-current="page">${esc(label)}</span>`}</li>`).join("")}</ol></nav>`;
  };
  // A collapsible section. Its open/closed state is remembered per key while the page is open.
  const fold = (key, summary, body, open = true, extra = "") =>
    `<details class="fold" data-key="${esc(key)}"${(S.folds[key] ?? open) ? " open" : ""}${extra}><summary>${summary}</summary><div class="fold-body">${body}</div></details>`;
  const foldBar = () => `<div class="foldbar"><button type="button" class="link" data-act="expand">Expand all</button><span aria-hidden="true">·</span><button type="button" class="link" data-act="collapse">Collapse all</button></div>`;
  // Long markdown documents read better as sections you can close: wrap each top-level heading in a fold.
  function sectionize(el, keyBase) {
    const lvl = ["H2", "H3", "H4"].find((h) => el.querySelector(`:scope > ${h.toLowerCase()}`));
    if (!lvl) return;
    const kids = [...el.children], out = document.createDocumentFragment();
    let cur = null, n = 0;
    const total = kids.filter((k) => k.tagName === lvl).length;
    for (const k of kids) {
      if (k.tagName === lvl) {
        const key = `${keyBase}::${k.textContent.trim()}`;
        cur = document.createElement("details");
        cur.className = "fold sec"; cur.dataset.key = key;
        cur.open = S.folds[key] ?? (total <= 4 || n < 2);
        const sm = document.createElement("summary"); sm.innerHTML = k.innerHTML;
        const body = document.createElement("div"); body.className = "fold-body";
        cur.append(sm, body); out.append(cur); n++;
      } else if (cur) cur.lastChild.append(k);
      else out.append(k);
    }
    el.replaceChildren(out);
  }
  const prose = (html, key, style = "") => `<div class="prose" data-sections="${esc(key)}"${style ? ` style="${style}"` : ""}>${html}</div>`;
  const chev = `<svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>`;
  const rowLink = (href, left, right = "") => `<a class="rowlink" href="${esc(href)}" data-q><span class="l">${left}</span><span class="r">${right}${chev}</span></a>`;

  // ---------- Board ----------
  // Every card on every knowledge branch (the generator reads them with git show), with the
  // signals you'd otherwise open each card for, and what needs you on top.
  const needsYou = (c) => c.id === D.activeId && ((c.status === "plan" && !c.planApproved) || !!c.loopTrip) || D.steps.some((s) => s.tone === "attention" && s.card === c.id);
  function tileSignals(c) {
    const out = [];
    const nRec = c.recipes.length, nKeep = c.keeps.length;
    if (nRec || nKeep) out.push([`${nRec} recipe${nRec === 1 ? "" : "s"}${nKeep ? ` · ${nKeep} keeps` : ""}`, ""]);
    if (c.reviewRounds) out.push([`${c.reviewRounds} review round${c.reviewRounds > 1 ? "s" : ""} · ${c.mustFix} must-fix`, c.reviewRounds >= 2 ? "warn" : ""]);
    const open = c.decisions.filter((x) => D.openDecs.some((o) => o.id === x && !o.stale));
    if (open.length) out.push([`${open.join(", ")} open`, "warn"]);
    if (c.debtCreated) out.push([`${c.debtCreated} debt item${c.debtCreated > 1 ? "s" : ""}`, ""]);
    if (c.loopStops.length) out.push([`${c.loopStops.length} loop-guard stop${c.loopStops.length > 1 ? "s" : ""} (${c.loopStops.reduce((n, x) => n + x.calls, 0)} blocked calls)`, "bad"]);
    return out;
  }
  function tileNote(c) {
    if (c.loopTrip) return `<div class="note t-bad">Loop guard stopped it</div>`;
    if (c.id === D.activeId && c.status === "plan" && !c.planApproved) return `<div class="note t-warn">Waiting for your plan approval</div>`;
    if (c.status === "done") return D.changes.pendingBranches.find((b) => b.branch === c.branch) ? `<div class="note t-warn">Knowledge not merged yet</div>` : `<div class="note t-ok">Knowledge in stable</div>`;
    if (c.id === D.activeId && c.status === "review" && c.reviewRounds) return `<div class="note t-accent">Review round ${c.reviewRounds + 1} running</div>`;
    return "";
  }
  function tileActions(c) {
    if (c.id !== D.activeId) return "";
    const b = [];
    if (c.loopTrip) b.push(LIVE ? `<button type="button" class="primary sm" data-act="reset-guard">Reset loop guard</button>` : `<a class="pill" href="#now">See what to do</a>`);
    else if (c.status === "plan" && !c.planApproved) b.push(LIVE ? `<button type="button" class="primary sm" data-approve-plan="${esc(c.id)}">Approve plan</button>` : "", `<a class="pill sm" href="#card/${esc(c.id)}/plan">Review plan</a>`);
    return b.filter(Boolean).length ? `<div class="kact">${b.join("")}</div>` : "";
  }
  function tile(c) {
    const done = c.tasks.filter((t) => t[4] === "done").length, total = c.tasks.length;
    const pct = total ? Math.round((100 * done) / total) : 0;
    const sig = tileSignals(c);
    return `<article class="kcard${c.id === D.activeId ? " active" : ""}" data-q data-href="${esc(drawerHref(c.id))}">
      <div class="row"><span class="mono" style="color:var(--fg)">${esc(c.id)}</span>${typeChip(c.type)}</div>
      <a class="ttl" href="${esc(drawerHref(c.id))}" data-drawer="${esc(c.id)}">${esc(c.title)}</a>${tileNote(c)}
      ${total ? `<div class="prog"><div class="row"><span>${done}/${total} tasks</span><span>${c.hours !== null ? `${c.hours} h` : ""}</span></div><div class="pbar" aria-hidden="true"><span style="width:${pct}%" class="${done === total ? "full" : ""}"></span></div></div>` : ""}
      ${sig.length ? `<ul class="plain sig">${sig.map(([t, tone]) => `<li class="${tone}">${esc(t)}</li>`).join("")}</ul>` : ""}
      ${tileActions(c)}
      <div class="src">${c.branch ? `<span class="mono">${esc(c.branch)}</span>` : ""}${chip(c.source.label, c.source.label === "stable knowledge" ? "t-neutral" : "t-accent")}</div>
    </article>`;
  }
  function boardSummary() {
    const a = card(D.activeId);
    const needs = D.steps.filter((s) => s.tone === "attention");
    const reviewed = D.cards.filter((c) => c.reviewRounds > 0);
    const clean = reviewed.filter((c) => c.firstReviewClean).length;
    const stops = D.cards.flatMap((c) => c.loopStops.map((x) => ({ ...x, card: c.id })));
    return `<div class="grid4 summary">
      <div class="panel stat"><span class="label">Active</span><b>${a ? `${esc(a.id)} · ${esc(a.status)}` : "No active card"}</b><span>${a ? `${a.tasks.filter((t) => t[4] === "done").length} of ${a.tasks.length} tasks done` : "Start one with /work-card"}</span></div>
      <div class="panel stat${needs.length ? " attn" : ""}"><span class="label">Waiting on you · ${needs.length}</span>${needs.length ? needs.slice(0, 3).map((s) => `<a href="#now">${esc(s.title)}</a>`).join("") + (needs.length > 3 ? `<a href="#now">and ${needs.length - 3} more</a>` : "") : "<span>Nothing right now</span>"}</div>
      <div class="panel stat"><span class="label">First review clean</span><b>${reviewed.length ? `${clean} of ${reviewed.length}` : "—"}</b><span>${reviewed.reduce((n, c) => n + c.mustFix, 0)} must-fix across all reviews</span></div>
      <div class="panel stat"><span class="label">Loop guard</span><b>${stops.length ? `${stops.length} stop${stops.length > 1 ? "s" : ""}` : "No stops"}</b><span>${stops.length ? stops.map((x) => `${esc(x.card)}: ${x.calls} blocked call${x.calls > 1 ? "s" : ""}`).join(" · ") : "Nothing has looped"}</span></div>
    </div>`;
  }
  // ---------- card drawer: a card's state, signals and actions without leaving the board ----------
  // Its address is #board/<type>/<card>, so Back closes it and a link opens it.
  const drawerHref = (id) => `#board/${enc(S.arg || "all")}/${enc(id)}`;
  const logText = (e) => [e.event, e.name, e.reason, e.detail, e.task && `task ${e.task}`, e.mustFix !== undefined && `${e.mustFix} must-fix`, e.type, e.branch].filter(Boolean).join(" · ");
  const openDecsOf = (c) => D.openDecs.filter((o) => !o.stale && (c.decisions.includes(o.id) || (o.blocks || []).includes(c.id)));
  function drawer(c) {
    const i = stageIdx(c.status), done = c.tasks.filter((t) => t[4] === "done").length;
    const decs = openDecsOf(c);
    const resolved = c.decisions.filter((x) => !decs.some((o) => o.id === x));
    const linked = decs.length + resolved.length;
    const today = new Date().toISOString().slice(0, 10);
    const recent = [...c.log].reverse().slice(0, 6);
    const facts = [
      ["Tasks", c.tasks.length ? `${done} of ${c.tasks.length} done` : "not planned yet"],
      ["Review", c.reviewRounds ? `${c.reviewRounds} round${c.reviewRounds > 1 ? "s" : ""} · ${c.mustFix} must-fix${c.firstReviewClean ? " · first review clean" : ""}` : "not reviewed yet"],
      ["Recipes", `${c.recipes.length} delivered · ${c.keeps.length} kept`],
      ["Decisions", linked ? `${decs.length ? `${decs.map((o) => o.id).join(", ")} open` : ""}${decs.length && resolved.length ? " · " : ""}${resolved.length ? `${resolved.join(", ")} resolved` : ""}` : "none"],
      c.hours !== null && c.hours !== undefined ? ["Time", `${c.hours} h`] : null,
      c.debtCreated ? ["Debt created", String(c.debtCreated)] : null,
      c.loopStops.length ? ["Loop guard", `${c.loopStops.length} stop${c.loopStops.length > 1 ? "s" : ""} · ${c.loopStops.reduce((n, x) => n + x.calls, 0)} blocked calls`] : null,
      c.status === "aborted" && c.abortReason ? ["Aborted", c.abortReason.replace(/-/g, " ")] : null,
      c.checkout ? ["Checkout", c.checkout === D.root ? "the project folder" : c.checkout.replace(D.root + "/", "")] : null,
      ["Read from", c.source.label],
    ].filter(Boolean);
    return `<div class="scrim" data-act="close-drawer" aria-hidden="true"></div>
      <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div class="dhead"><div style="min-width:0">
            <div class="tags"><span class="mono">${esc(c.id)}</span>${typeChip(c.type)}${statusChip(c.status)}</div>
            <h2 id="drawer-title">${esc(c.title)}</h2>
            ${c.branch ? `<span class="mono sub2">${esc(c.branch)}</span>` : ""}</div>
          <button type="button" class="x" data-act="close-drawer" aria-label="Close ${esc(c.id)}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button></div>
        <div><div class="bars" style="margin-top:0">${D.stages.map((_, k) => `<span class="${c.status === "done" || k < i ? "done" : k === i && c.status !== "aborted" ? "now" : ""}"></span>`).join("")}</div>
          <div class="dstage"><span>intake</span><b>${esc(c.status)}</b><span>close</span></div></div>
        ${tileNote(c)}${tileActions(c)}
        ${decs.map((o) => `<section class="ddec"><div class="tags"><a class="mono" href="#decisions/${enc(o.id)}">${esc(o.id)}</a>${chip("open", "t-warn")}</div><h3>${esc(o.title)}</h3>${o.question ? `<p>${esc(o.question)}</p>` : ""}${decisionInput(o)}<div class="actions"><button type="button" class="primary sm" data-answer="${esc(o.id)}">${LIVE ? "Send answer" : "Copy answer"}</button></div></section>`).join("")}
        <dl class="kv">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
        <section><h3 class="label">Recent activity</h3>${recent.length ? `<ol class="plain recent">${recent.map((e) => { const d = (e.at || "").slice(0, 10); return `<li><span class="when">${esc(d === today ? (e.at || "").slice(11, 16) : `${d.slice(5)} ${(e.at || "").slice(11, 16)}`)}</span><span>${esc(logText(e))}</span></li>`; }).join("")}</ol>` : `<p class="empty">No events yet.</p>`}
          ${c.log.length > recent.length ? `<a href="#card/${esc(c.id)}/log">All ${c.log.length} events</a>` : ""}</section>
        <div class="dfoot">
          <label class="field">Message the session about ${esc(c.id)}<textarea id="drawer-msg" placeholder="e.g. Hold the review until DEC-008 is settled"></textarea></label>
          <div class="actions"><button type="button" class="primary sm" data-act="drawer-send" data-card="${esc(c.id)}">${LIVE ? "Send to the session" : "Copy message"}</button><a class="pill sm" href="#card/${esc(c.id)}">Open full card →</a>${c.recipes.length || c.keeps.length ? `<a class="pill sm" href="#trace/all/${enc(`card:${c.id}`)}">Trace map →</a>` : ""}</div></div>
      </aside>`;
  }
  function viewBoard() {
    const type = S.arg || "all", B = S.board;
    const types = ["all", ...new Set(D.cards.map((c) => c.type))];
    const refs = D.knowledgeBranches || [...new Set(D.cards.map((c) => c.source.ref))];
    const shown = D.cards.filter((c) => (type === "all" || c.type === type) && (!B.needs || needsYou(c)) && (B.source === "all" || c.source.ref === B.source));
    const nNeeds = D.cards.filter(needsYou).length;
    const aborted = shown.filter((c) => c.status === "aborted");
    return `<div class="headrow"><div><h1>Board</h1><p class="sub">Every card on every knowledge branch, read straight from git without switching branches. Open a card for its spec, plan, claims and log.</p></div>
      <div class="filters">
        <nav class="filters" aria-label="Filter by type">${types.map((t) => `<a class="pill" href="#board/${enc(t)}" aria-pressed="${type === t}">${esc(t)} · ${t === "all" ? D.cards.length : D.cards.filter((c) => c.type === t).length}</a>`).join("")}</nav>
        <button type="button" class="pill${B.needs ? " needs" : ""}" aria-pressed="${B.needs}" data-act="board-needs">Needs you · ${nNeeds} card${nNeeds === 1 ? "" : "s"}</button>
        <label class="pick">Knowledge <select id="board-source"><option value="all">all branches (${refs.length})</option>${refs.map((r) => `<option value="${esc(r)}"${B.source === r ? " selected" : ""}>${esc(r)}${r === "main" ? " (stable)" : ""}</option>`).join("")}</select></label>
      </div></div>
      ${boardSummary()}
      <div class="scroll"><div class="lanes">${ALL_STAGES.map((st) => {
        const cs = shown.filter((c) => c.status === st);
        return `<section class="lane"><h2>${esc(st)} · ${cs.length}</h2>${cs.length ? cs.map(tile).join("") : `<p class="empty" style="margin:4px;font-size:12px">No cards</p>`}</section>`;
      }).join("")}</div></div>
      ${aborted.length ? `<section class="aborted"><h2 class="label">Aborted · ${aborted.length}</h2>${aborted.map((c) => {
        const open = c.decisions.filter((x) => D.openDecs.some((o) => o.id === x && !o.stale));
        return `<a class="abrow" href="${esc(drawerHref(c.id))}" data-drawer="${esc(c.id)}" data-q><span class="mono">${esc(c.id)}</span>${typeChip(c.type)}<b>${esc(c.title)}</b>${c.abortReason ? `<span class="why">Reason: ${esc(c.abortReason.replace(/-/g, " "))}</span>` : ""}${open.map((x) => chip(`${x} still open`, "t-warn")).join("")}${c.branch ? `<span class="mono">${esc(c.branch)}</span>` : ""}</a>`;
      }).join("")}</section>` : ""}
      ${(D.housekeeping || []).length ? `<section class="panel"><h2>Housekeeping</h2><ul class="plain hk">${D.housekeeping.map((h) => `<li><span>${esc(h.text)}</span>${LIVE ? `<button type="button" class="sm" data-send="${esc(h.message)}">Ask the session to fix it</button>` : copyBtn(h.message, "Copy message")}</li>`).join("")}</ul></section>` : ""}
      <p class="empty" style="margin:0">Start the next card in the session: <code>/work-card new "&lt;what to build&gt;"</code> after creating its branch.</p>
      ${card(S.sub) ? drawer(card(S.sub)) : ""}`;
  }

  // ---------- Card ----------
  function recipeTable(ids) {
    const rows = ids.map((id) => recipe(id) || { id, title: "(missing)", status: "missing" });
    if (!rows.length) return `<p class="empty">None.</p>`;
    return `<div class="scroll"><table><thead><tr><th>Recipe</th><th>Actor · surface</th><th>Status</th><th>Proof</th></tr></thead><tbody>${rows.map((r) => `<tr data-q><td><span class="mono">${esc(r.id)}</span><br>${esc(r.title)}</td><td>${esc([r.actor, r.surface].filter(Boolean).join(" · ") || "—")}</td><td>${statusChip(r.status)}</td><td>${r.proof ? `<span class="mono">${esc(r.proof)}</span>` : "—"}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function cardList() {
    return `<div><h1>Cards</h1><p class="sub">Every card, newest first.</p></div>
      <section class="panel list">${D.cards.length ? [...D.cards].reverse().map((c) => rowLink(`#card/${c.id}`, `<span class="mono" style="color:var(--muted)">${esc(c.id)}</span> ${esc(c.title)}`, `${typeChip(c.type)} ${statusChip(c.status)}`)).join("") : `<p class="empty">No cards yet. Start one in the session with /work-card new "...".</p>`}</section>`;
  }
  function viewCard() {
    if (S.arg === "all") return crumbs([["Board", "#board"], ["All cards"]]) + cardList();
    const c = card(S.arg) || card(D.activeId) || D.cards[D.cards.length - 1];
    if (!c) return `<h1>Card</h1>${empty("No cards yet. Start one in the session with /work-card new \"...\".")}`;
    const i = stageIdx(c.status);
    const planStep = D.steps.find((s) => s.plan === c.id);
    const subs = [["spec", "Spec"], ["plan", "Plan & tasks"], ["claims", `Claims · ${c.claims.length}`], ["recipes", `Recipes · ${c.recipes.length + c.keeps.length}`], ["log", `Log · ${c.log.length}`], ["pr", "PR"]];
    const sub = subs.some(([id]) => id === S.sub) ? S.sub : c.type === "discover" || !c.tasks.length ? "spec" : "plan";
    const base = `#card/${c.id}`;
    let body = "";
    if (sub === "plan") {
      body = `<div class="cols"><section class="grow"><div class="panel scroll"><h2>Tasks · ${c.tasks.filter((t) => t[4] === "done").length} of ${c.tasks.length} done</h2>
        ${c.tasks.length ? `<table><thead><tr><th>#</th><th>Phase</th><th>Task</th><th>Done check</th><th>Status</th></tr></thead><tbody>${c.tasks.map((t) => `<tr data-q><td>${esc(t[0])}</td><td>${esc(t[1])}</td><td>${esc(t[2])}</td><td class="mono">${esc(t[3])}</td><td>${t[4] === "done" ? statusChip("done") : esc(t[4] || "todo")}</td></tr>`).join("")}</tbody></table>` : `<p class="empty">No tasks yet.</p>`}</div>
        ${c.docs.plan ? `<section class="panel">${fold(`${base}/plan-doc`, "<b>Plan document</b>", prose(c.docs.plan, `${base}/plan-doc`), false)}</section>` : ""}
        ${c.docs["doc-changes"] ? `<section class="panel">${fold(`${base}/doc-changes`, "<b>Documentation changes</b>", prose(c.docs["doc-changes"], `${base}/doc-changes`), false)}</section>` : ""}</section>
        <aside class="side"><section class="panel"><h2>Phases</h2>${c.phases.length ? `<ul class="plain">${c.phases.map((p) => `<li><b>${esc(p.id)}</b>: ${esc(p.text)}</li>`).join("")}</ul>` : `<p class="empty">Not planned yet.</p>`}</section>
        ${planStep ? `<section class="panel"><label class="field">What should change in the plan?<textarea data-change="${esc(c.id)}" placeholder="e.g. Split task 7 into two"></textarea></label><div class="actions" style="margin-top:10px"><button type="button" data-changeplan="${esc(c.id)}">${LIVE ? "Send change request" : "Copy change request"}</button></div></section>` : ""}
        ${c.planApproved ? `<section class="panel"><div class="label" style="margin-bottom:8px">Plan</div>${reviewStatus("plan", c.id).replace("Not reviewed", "Approved in the session")}</section>` : ""}</aside></div>`;
    } else if (sub === "spec") body = c.docs.spec ? `<section class="panel">${reviewBar("spec", c.id, `the spec for ${c.id}`)}${foldBar()}${prose(c.docs.spec, `${base}/spec`)}</section>` : empty("No spec yet.");
    else if (sub === "claims") body = c.claims.length ? `<section class="panel"><p class="empty" style="margin:0 0 12px">The card may only write these paths in its checkout. Everything else stays read-only.</p><ul class="claims">${c.claims.map((g) => `<li data-q>${esc(g)}</li>`).join("")}</ul></section>` : empty(c.type === "discover" ? "Discover cards write no code, so they have no claims." : "No claims yet: nothing in the code is writable for this card.");
    else if (sub === "recipes") body = `<section class="panel">${fold(`${base}/delivers`, `<b>Delivers · ${c.recipes.length}</b>`, recipeTable(c.recipes))}${fold(`${base}/keeps`, `<b>Keeps (must not break) · ${c.keeps.length}</b>`, recipeTable(c.keeps), c.keeps.length > 0)}</section>`;
    else if (sub === "log") {
      const days = {};
      for (const e of [...c.log].reverse()) (days[(e.at || "").slice(0, 10)] ||= []).push(e);
      const keys = Object.keys(days);
      body = keys.length ? `<section class="panel">${foldBar()}${keys.map((d, k) => fold(`${base}/log/${d}`, `<b>${esc(d)}</b> <span class="empty" style="font-size:13px">· ${days[d].length} event${days[d].length === 1 ? "" : "s"}</span>`, `<ol class="plain recent">${days[d].map((e) => `<li data-q><span class="when">${esc((e.at || "").slice(11, 16))}</span><span>${esc(logText(e))}</span></li>`).join("")}</ol>`, k === 0)).join("")}</section>` : empty("No events yet.");
    } else if (sub === "pr") body = c.docs.pr ? `<section class="panel">${prose(c.docs.pr, `${base}/pr`)}</section>` : empty("The PR description is written when the card closes. You push the branch and paste it.");
    const subLabel = subs.find(([id]) => id === sub)[1].replace(/ · \d+$/, "");
    return crumbs([["Board", "#board"], [`${c.id} · ${c.title}`, base], [subLabel]]) + `<div class="headrow"><div style="min-width:0">
        <div class="tags" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><span class="mono" style="color:var(--muted)">${esc(c.id)}</span>${typeChip(c.type)}${chip(c.status + (planStep ? " · waiting for you" : ""), planStep ? "t-warn" : STATUS_TONE[c.status] || "t-accent")}</div>
        <h1 style="margin-top:6px">${esc(c.title)}</h1>
        <p class="sub" style="font-size:14px">${c.branch ? `Code on <code>${esc(c.branch)}</code>${c.checkout ? ` in <code>${esc(c.checkout.replace(D.root + "/", ""))}</code>` : ""} · knowledge on the same-named branch` : "No branch."}</p></div>
        <div class="actions">${D.cards.length > 1 ? `<label class="sr" for="card-pick">Card</label><select id="card-pick" class="select">${[...D.cards].reverse().map((x) => `<option value="${esc(x.id)}"${x.id === c.id ? " selected" : ""}>${esc(x.id)} · ${esc(x.title)}</option>`).join("")}</select><a href="#card/all">All cards</a>` : ""}
        ${planStep ? (LIVE ? `<button type="button" class="primary" data-approve-plan="${esc(c.id)}">Approve plan</button>` : copyBtn(planStep.actions[0].text, "Copy approval", true)) + `<button type="button" data-act="card-change" data-card="${esc(c.id)}">Request changes</button>` : ""}</div></div>
      <ol class="stepper" aria-label="Stages">${D.stages.map((st, k) => `<li class="${c.status === "done" || k < i ? "done" : k === i ? "now" : ""}">${esc(cap(st))}${c.status === "done" || k < i ? " ✓" : ""}</li>`).join("")}</ol>
      <nav class="subtabs" aria-label="Card sections">${subs.map(([id, label]) => `<a href="${base}/${id}"${sub === id ? ' aria-current="page"' : ""}>${esc(label)}</a>`).join("")}</nav>
      ${body}`;
  }

  // ---------- Docs ----------
  function viewDocs() {
    const d = D.docs.find((x) => x.id === S.arg) || D.docs[0];
    return (S.arg && d ? crumbs([["Docs", "#docs"], [d.title]]) : "") + `<div class="cols">
      <nav class="side doclist" aria-label="Documents" style="flex:1 1 240px">
        <div><div class="label" style="margin-bottom:6px">Project</div>${D.docs.map((x) => `<a href="#docs/${enc(x.id)}" aria-current="${d && x.id === d.id}">${esc(x.title)}</a>`).join("") || `<p class="empty">No documents yet.</p>`}</div>
        <div><div class="label" style="margin-bottom:6px">Accepted decisions</div>${D.adrs.map((a) => `<a href="#decisions/${enc(a.id)}"><span class="mono" style="color:var(--muted2)">${esc(a.id)}</span> ${esc(a.title)}</a>`).join("") || `<p class="empty">None yet.</p>`}</div>
        <p class="empty" style="font-size:12px">Showing the knowledge repo on <code>${esc(D.kBranch || "?")}</code>. <a href="#changes">See what changed</a>.</p>
      </nav>
      <article class="grow panel" style="padding:28px 32px">${d ? `<div class="headrow" style="margin-bottom:8px"><h1>${esc(d.title)}</h1><span class="mono" style="color:var(--muted2);font-size:12px">${esc(d.path)}</span></div>${reviewBar("doc", d.path, `${d.title} (${d.path})`)}${foldBar()}${prose(d.html, `#docs/${d.id}`)}` : `<p class="empty">No brief yet. A card writes it as it learns the project.</p>`}</article>
    </div>`;
  }

  // ---------- Rules & recipes ----------
  const allRows = () => D.rules.flatMap((r) => r.rows);
  function trace(ruleId) {
    const row = allRows().find((x) => x.id === ruleId);
    if (!row) return `<div class="label">Trace</div><p class="empty">Pick a rule to see where it came from, what decided it and what proves it.</p>`;
    const short = ruleId.split("-").pop();
    const rs = D.recipes.filter((r) => (r.rules || []).some((x) => x === ruleId || x === short));
    const decs = [...new Set(row.source.match(/(DEC|ADR)-\d+/g) || [])];
    const adrs = D.adrs.filter((a) => decs.some((d) => (a.resolves || "").includes(d)) && !decs.includes(a.id));
    const cs = D.cards.filter((c) => rs.some((r) => c.recipes.includes(r.id) || c.keeps.includes(r.id)));
    const proofs = rs.filter((r) => r.proof);
    const locked = rs.length && rs.every((r) => r.status === "locked");
    const decLink = (x) => (x.startsWith("ADR") ? `<a href="#decisions/${enc(x)}">${esc(x)}</a>` : D.openDecs.some((o) => o.id === x) ? `<a href="#decisions/${enc(x)}">${esc(x)}</a> (open)` : esc(x));
    return `<div class="label">Trace · ${esc(ruleId)}</div><p style="margin:8px 0 12px;font-size:14px">${esc(row.rule)}</p>${reviewBar("rule", ruleId, `rule ${ruleId} ("${row.rule}")`)}
      <ol class="trace">
        <li><div class="k">Source</div>${esc(row.source || "—")}</li>
        <li><div class="k">Decided in</div>${decs.length || adrs.length ? [...decs.map(decLink), ...adrs.map((a) => decLink(a.id))].join(" → ") : "—"}</li>
        <li><div class="k">Proven by</div>${rs.length ? rs.map((r) => `<span class="mono">${esc(r.id)}</span> ${statusChip(r.status)}`).join("<br>") : "no recipe cites it yet"}</li>
        <li><div class="k">Tests</div>${proofs.length ? proofs.map((r) => `<span class="mono">${esc(r.proof)}</span>`).join("<br>") : "not written yet"}</li>
        <li><div class="k">Delivered by</div>${cs.length ? cs.map((c) => `<a href="#card/${esc(c.id)}">${esc(c.id)} · ${esc(c.title)}</a>`).join("<br>") : "—"}</li>
      </ol>
      ${rs.length ? `<a href="#trace/all/${enc(`rule:${ruleId}`)}" style="display:inline-block;margin-top:8px;font-size:13px">See its chain on the trace map →</a>` : ""}
      <div style="margin-top:12px">${row.status === "superseded" ? `<div class="chip" style="white-space:normal;line-height:1.45;padding:8px 10px;border-radius:8px">Superseded: another rule replaced it, so nothing needs to prove it.</div>` : row.status === "constraint" ? `<div class="chip t-purple" style="white-space:normal;line-height:1.45;padding:8px 10px;border-radius:8px">A constraint: scope or architecture, not behavior a test can show. No recipe needed.</div>` : row.status === "locked" ? `<div class="banner" style="padding:8px 10px;font-size:12px">Locked: every recipe that proves it passes its test.</div>` : locked && row.status === "draft" ? `<div class="chip t-warn" style="white-space:normal;line-height:1.45;padding:8px 10px;border-radius:8px">Proven, but still draft: approve it and it locks at once.</div>` : locked ? `<div class="chip t-warn" style="white-space:normal;line-height:1.45;padding:8px 10px;border-radius:8px">Proven and confirmed: <code>node .workstation/bin/lock-rules.mjs</code> locks it.</div>` : rs.length ? `<div class="chip t-warn" style="white-space:normal;line-height:1.45;padding:8px 10px;border-radius:8px">Locks when ${rs.map((r) => esc(r.id)).join(", ")} pass their tests.</div>` : ""}</div>`;
  }
  // A generated diagram of a flow's steps, so the flow itself can be reviewed and approved.
  // More than 4 steps run top to bottom: a long row would be shrunk past reading size.
  function flowDiagramSrc(f, rs) {
    const q = (t) => String(t).replace(/"/g, "'");
    const lines = [rs.length > 4 ? "flowchart TD" : "flowchart LR", ...rs.map((r, k) => `  s${k}["${q(`${r.step} · ${r.title}`)}${r.actor || r.surface ? `<br>${q([r.actor, r.surface].filter(Boolean).join(" · "))}` : ""}"]`), ...rs.slice(1).map((_, k) => `  s${k} --> s${k + 1}`)];
    return `<pre class="diagram-src" data-lang="mermaid" data-review-id="flow:${esc(f)}" data-review-label="the ${esc(f)} flow diagram"><code>${esc(lines.join("\n"))}</code></pre>`;
  }
  function viewRules() {
    const sel = S.arg && allRows().some((x) => x.id === S.arg) ? S.arg : null;
    const flows = [...new Set(D.recipes.map((r) => r.flow))];
    return (sel ? crumbs([["Rules & recipes", "#rules"], [sel]]) : "") + `<div class="headrow"><div><h1>Rules &amp; recipes</h1><p class="sub">Business rules say what must be true. Recipes prove it, one observable behavior at a time. Pick a rule to trace it, or see every link on the <a href="#trace">trace map</a>.</p></div>${foldBar()}</div>
      <div class="cols"><section class="grow">
        ${D.rules.length ? D.rules.map((r) => `<section class="panel">${fold(`#rules/domain/${r.domain}`, `<b>Business rules · ${esc(r.domain)}</b> <span class="empty" style="font-size:13px">· ${r.rows.length} rule${r.rows.length === 1 ? "" : "s"}</span>`,
          r.rows.length ? `<div class="scroll"><table><thead><tr><th>ID</th><th>Rule</th><th>Source</th><th>Status</th></tr></thead><tbody>${r.rows.map((x) => `<tr class="click${sel === x.id ? " sel" : ""}" data-href="#rules/${enc(x.id)}" data-q tabindex="0"><td class="mono">${esc(x.id)}</td><td>${esc(x.rule)}</td><td>${esc(x.source)}</td><td>${statusChip(x.status)}</td></tr>`).join("")}</tbody></table></div>` : prose(r.html, `#rules/domain/${r.domain}/doc`))}</section>`).join("") : empty("No business rules recorded yet. Cards and the rule-extractor role write them as they learn the project.")}
        ${flows.length ? flows.map((f) => {
          const rs = D.recipes.filter((r) => r.flow === f);
          const n = (s) => rs.filter((r) => r.status === s).length;
          return `<section class="panel">${fold(`#rules/flow/${f}`, `<b>Recipes · ${esc(f)}</b> <span class="empty" style="font-size:13px">· ${rs.length} · ${n("locked")} locked · ${n("confirmed")} confirmed · ${n("draft")} draft</span>`,
            `<div class="scroll"><table><thead><tr><th>Step</th><th>Recipe</th><th>Actor · surface</th><th>Rules</th><th>Status</th><th>Proof</th><th>Your review</th></tr></thead><tbody>${rs.map((r) => `<tr data-q><td>${esc(r.step)}</td><td>${esc(r.title)}${r.open.length ? ` <span class="chip t-warn">${esc(r.open.join(", "))}</span>` : ""}</td><td>${esc([r.actor, r.surface].filter(Boolean).join(" · ") || "—")}</td><td class="mono">${(r.rules || []).map((x) => { const full = allRows().find((y) => y.id === x || y.id.endsWith(`-${x}`)); return full ? `<a href="#rules/${enc(full.id)}">${esc(x)}</a>` : esc(x); }).join(", ") || "—"}</td><td>${statusChip(r.status)}</td><td>${r.proof ? `<span class="mono">${esc(r.proof)}</span>` : "—"}</td><td>${reviewBar("recipe", r.id, `recipe ${r.id} ("${r.title}")`, true)}</td></tr>`).join("")}</tbody></table></div>
            <div class="flowdiagram">${flowDiagramSrc(f, rs)}</div>`, flows.length <= 3)}</section>`;
        }).join("") : empty("No recipes yet. /extract-recipes or a card's intake writes them.")}
      </section>
      <aside class="side"><section class="panel sticky">${trace(sel)}</section></aside></div>`;
  }

  // ---------- Trace map: rules and decisions → recipes → proof tests → cards ----------
  // Every line is a link written in the knowledge: a recipe cites rules and decisions in `rules:`,
  // names its proof test in `proof:`, and a card lists the recipes it delivers or keeps.
  const citeOf = (x) => {
    const row = allRows().find((y) => y.id === x || y.id.endsWith(`-${x}`));
    if (row) return { key: `rule:${row.id}`, kind: "Business rule", code: row.id, title: row.rule, status: row.status, row };
    const adr = D.adrs.find((a) => a.id === x);
    if (adr) return { key: `adr:${adr.id}`, kind: "Decision", code: adr.id, title: adr.title, status: adr.status || "accepted", adr };
    const dec = D.openDecs.find((o) => o.id === x);
    if (dec) return { key: `dec:${dec.id}`, kind: "Open decision", code: dec.id, title: dec.title, status: "open", dec };
    const debt = D.debt.find((o) => o.id === x);
    if (debt) return { key: `debt:${debt.id}`, kind: "Debt", code: debt.id, title: debt.title, status: debt.status, debt };
    return { key: `unknown:${x}`, kind: "Not in the knowledge", code: x, title: "A recipe cites this, but no rule, decision or debt item has this id.", status: "missing", unknown: true };
  };
  const NO_PROOF = ["superseded", "constraint"];
  // Proven = at least one recipe cites it and every recipe citing it is locked (what locks a rule).
  const provenRule = (id) => { const rs = D.recipes.filter((r) => r.rules.some((x) => x === id || id.endsWith(`-${x}`))); return rs.length > 0 && rs.every((r) => r.status === "locked"); };
  const proofStatus = (r) => (!r.proofFound ? "file missing" : r.status === "locked" ? "proved" : "not proven");
  function traceGraph(flow) {
    const nodes = new Map(), edges = [], seen = new Set();
    const add = (col, n) => { if (!nodes.has(n.key)) nodes.set(n.key, { col, ...n }); return n.key; };
    const link = (a, b, keeps = false) => { if (!seen.has(`${a}>${b}`)) { seen.add(`${a}>${b}`); edges.push([a, b, keeps]); } };
    for (const r of D.recipes.filter((x) => flow === "all" || x.flow === flow)) {
      const rk = add(1, { key: `recipe:${r.id}`, kind: "Recipe", code: r.id, title: r.title, status: r.status, recipe: r });
      for (const x of r.rules) link(add(0, citeOf(x)), rk);
      let tail = rk;
      if (r.proof) { tail = add(2, { key: `proof:${r.proof}`, kind: "Proof test", code: r.proof.split("/").slice(0, -1).join("/"), title: r.proof.split("/").pop(), status: proofStatus(r), proof: r.proof, recipe: r }); link(rk, tail); }
      for (const c of D.cards) if (c.recipes.includes(r.id) || c.keeps.includes(r.id)) link(tail, add(3, { key: `card:${c.id}`, kind: "Card", code: c.id, title: c.title, status: c.status, card: c }), !c.recipes.includes(r.id));
    }
    const num = (k) => Number(k.match(/\d+$/)?.[0]) || 0;
    const col = (i) => [...nodes.values()].filter((n) => n.col === i);
    return { nodes, edges, cols: [col(0), col(1), col(2), col(3).sort((a, b) => num(a.key) - num(b.key))] };
  }
  // The chain of a node: everything upstream of it and everything downstream, not its siblings.
  function traceLit(g, focus) {
    const lit = new Set([focus]);
    const spread = (k, dir) => g.edges.forEach(([a, b]) => {
      if (dir > 0 && a === k && !lit.has(b)) { lit.add(b); spread(b, 1); }
      if (dir < 0 && b === k && !lit.has(a)) { lit.add(a); spread(a, -1); }
    });
    spread(focus, 1); spread(focus, -1);
    return lit;
  }
  // What the links don't cover. Rules count as cited if any recipe, in any flow, cites them.
  function traceGaps(g) {
    const citedAll = new Set(D.recipes.flatMap((r) => r.rules.map((x) => citeOf(x).key)));
    // Superseded and constraint rules have nothing to prove: they're never a gap.
    const rows = allRows().filter((x) => !NO_PROOF.includes(x.status)), uncited = rows.filter((x) => !citedAll.has(`rule:${x.id}`));
    const into = (k) => g.edges.filter(([, b]) => b === k).map(([a]) => g.nodes.get(a));
    const from = (k) => g.edges.filter(([a]) => a === k).map(([, b]) => g.nodes.get(b));
    const nodes = [...g.nodes.values()];
    const canLock = nodes.filter((n) => n.row && n.status === "confirmed" && provenRule(n.code));
    const unconfirmed = nodes.filter((n) => n.row && n.status === "draft" && provenRule(n.code));
    const noProof = g.cols[1].filter((n) => !n.recipe.proof);
    const missing = g.cols[2].filter((n) => n.status === "file missing");
    const unknown = nodes.filter((n) => n.unknown);
    const orphan = g.cols[1].filter((n) => !from(n.recipe.proof ? `proof:${n.recipe.proof}` : n.key).some((x) => x.card));
    const ids = (xs, href) => xs.slice(0, 8).map((x) => `<a href="${href(x)}">${esc(x.code || x.id)}</a>`).join(", ") + (xs.length > 8 ? ` and ${xs.length - 8} more` : "");
    const inMap = (n) => `#trace/${enc(S.arg || "all")}/${enc(n.key)}`;
    return [
      uncited.length && { title: `${uncited.length} of ${rows.length} rules aren't cited`, body: `No recipe cites them, so nothing proves them: ${ids(uncited, (x) => `#rules/${enc(x.id)}`)}. A rule that was replaced, or is scope rather than behavior, can say <code>superseded</code> or <code>constraint</code> instead.`, keys: [] },
      unconfirmed.length && { title: `${unconfirmed.length} proven rule${unconfirmed.length === 1 ? " waits" : "s wait"} for you`, body: `Their tests pass, so the code does what they say, but they're still draft: only you can say ${unconfirmed.length === 1 ? "it's" : "they're"} the rule you want. Approve ${unconfirmed.length === 1 ? "it" : "each"} here and ${unconfirmed.length === 1 ? "it locks" : "they lock"} at once: ${ids(unconfirmed, inMap)}.`, keys: unconfirmed.map((n) => n.key) },
      canLock.length && { title: `${canLock.length} confirmed rule${canLock.length === 1 ? " is" : "s are"} ready to lock`, body: `Every recipe citing ${canLock.length === 1 ? "it" : "them"} is proven: ${ids(canLock, inMap)}. In the session: <code>! node .workstation/bin/lock-rules.mjs</code>`, keys: canLock.map((n) => n.key) },
      noProof.length && { title: `${noProof.length} recipe${noProof.length === 1 ? " has" : "s have"} no proof test`, body: ids(noProof, inMap), keys: noProof.map((n) => n.key) },
      missing.length && { title: `${missing.length} proof file${missing.length === 1 ? " is" : "s are"} missing`, body: `Named in a recipe, but not found in the project or any card's checkout: ${ids(missing, inMap)}.`, keys: missing.map((n) => n.key) },
      unknown.length && { title: `${unknown.length} citation${unknown.length === 1 ? "" : "s"} point${unknown.length === 1 ? "s" : ""} nowhere`, body: `Recipes cite ${ids(unknown, inMap)}, but no rule, decision or debt item has ${unknown.length === 1 ? "that id" : "those ids"}.`, keys: unknown.map((n) => n.key) },
      orphan.length && { title: `${orphan.length} recipe${orphan.length === 1 ? "" : "s"} no card delivers`, body: `No card lists ${orphan.length === 1 ? "it" : "them"} in recipes or keeps: ${ids(orphan, inMap)}.`, keys: orphan.map((n) => n.key) },
    ].filter(Boolean);
  }
  function traceSide(g, n, flow) {
    const at = (k) => `#trace/${enc(flow)}/${enc(k)}`;
    if (!n) {
      const locked = g.cols[1].filter((x) => x.status === "locked").length;
      return `<div class="label">Trace map</div><p style="margin:8px 0 12px">Pick anything to light up its whole chain: where a rule is proven, what a test locks, what a card delivered.</p>
        <dl class="kv"><dt>Rules &amp; decisions</dt><dd>${g.cols[0].length} cited</dd><dt>Recipes</dt><dd>${g.cols[1].length} · ${locked} locked</dd><dt>Proof tests</dt><dd>${g.cols[2].length}</dd><dt>Cards</dt><dd>${g.cols[3].length}</dd></dl>`;
    }
    const linked = g.edges.filter(([a, b]) => a === n.key || b === n.key).map(([a, b, keeps]) => [g.nodes.get(a === n.key ? b : a), keeps]);
    const f = [], r = n.recipe;
    let body = "", actions = "";
    if (n.row) { f.push(["Source", n.row.source || "—"], ["Status", n.status]); actions = `<a class="pill sm" href="#rules/${enc(n.code)}">Open in Rules &amp; recipes →</a>`; body = reviewBar("rule", n.code, `rule ${n.code} ("${n.title}")`); }
    else if (n.adr) { f.push(["Status", n.status], ["Date", n.adr.date || "—"]); if (n.adr.resolves) f.push(["Resolves", n.adr.resolves]); actions = `<a class="pill sm" href="#decisions/${enc(n.code)}">Open the decision →</a>`; }
    else if (n.dec) { f.push(["Status", n.dec.status]); actions = `<a class="pill sm" href="#decisions/${enc(n.code)}">Answer it →</a>`; }
    else if (n.debt) { f.push(["Status", n.status]); actions = `<a class="pill sm" href="#debt/${enc(n.code)}">Open the debt item →</a>`; }
    else if (n.unknown) f.push(["Cited by", linked.map(([x]) => x.code).join(", ")]);
    else if (n.key.startsWith("recipe:")) {
      f.push(["Flow · step", `${r.flow} · ${r.step}`], ["Actor · surface", [r.actor, r.surface].filter(Boolean).join(" · ") || "—"]);
      if (r.open.length) f.push(["Open decisions", r.open.join(", ")]);
      const gwt = [["Given", r.given], ["When", r.when], ["Then", r.then]].filter(([, xs]) => xs && xs.length);
      body = (gwt.length ? `<div class="gwt">${gwt.map(([k, xs]) => `<div><div class="k">${k}</div>${xs.map((x) => `<p>${esc(x)}</p>`).join("")}</div>`).join("")}</div>` : "") + reviewBar("recipe", r.id, `recipe ${r.id} ("${r.title}")`);
    } else if (n.proof) {
      f.push(["Path", n.proof], ["Status", { proved: "Passed when its recipe was locked", "not proven": "Its recipe isn't locked yet, so it hasn't been run to prove it", "file missing": "Not found in the project or any card's checkout" }[n.status]]);
      actions = copyBtn(n.proof, "Copy path");
    } else if (n.card) {
      const c = n.card;
      f.push(["Type", c.type], ["Status", c.status], ["Delivers", `${c.recipes.length} recipe${c.recipes.length === 1 ? "" : "s"}`], ["Keeps", `${c.keeps.length} recipe${c.keeps.length === 1 ? "" : "s"}`]);
      if (c.branch) f.push(["Branch", c.branch]);
      actions = `<a class="pill sm" href="#board/all/${enc(c.id)}">Open on the board →</a><a class="pill sm" href="#card/${enc(c.id)}">Open full card →</a>`;
    }
    return `<div class="label">${esc(n.kind)}</div>
      <div class="dhead" style="margin-top:6px"><div><span class="mono" style="color:var(--muted);font-size:12px;overflow-wrap:anywhere">${esc(n.code)}</span><h2 style="margin:4px 0 6px;font-size:17px">${esc(n.title)}</h2>${statusChip(n.status)}</div>
        <a class="x" href="#trace/${enc(flow)}" aria-label="Clear selection">×</a></div>
      <dl class="kv" style="margin-top:12px">${f.map(([k, v]) => `<dt>${esc(k)}</dt><dd${k === "Path" || k === "Branch" ? ' class="mono"' : ""}>${esc(v)}</dd>`).join("")}</dl>
      ${body}
      <div class="label" style="margin-top:14px">Linked · ${linked.length}</div>
      <ul class="plain tlinked">${linked.map(([x, keeps]) => `<li><a href="${at(x.key)}"><span class="mono">${esc(x.code)}</span> ${esc(x.title)}</a>${keeps ? ` ${chip("keeps")}` : ""}</li>`).join("") || `<li class="empty">Nothing links to it.</li>`}</ul>
      ${actions ? `<div class="actions" style="margin-top:12px">${actions}</div>` : ""}`;
  }
  let TRACE = null; // what drawTrace needs after the page is in the DOM
  function viewTrace() {
    const flows = [...new Set(D.recipes.map((r) => r.flow))];
    const flow = flows.includes(S.arg) ? S.arg : "all";
    const g = traceGraph(flow);
    const sel = g.nodes.get(S.sub) || null;
    const lit = sel ? traceLit(g, sel.key) : null;
    const gaps = S.traceGaps ? traceGaps(g) : [];
    const gapKeys = new Set(gaps.flatMap((x) => x.keys));
    TRACE = { edges: g.edges, lit };
    const node = (n) => {
      const proven = S.traceGaps && n.row && ["draft", "confirmed"].includes(n.status) && gapKeys.has(n.key);
      const cls = ["tnode", lit && (lit.has(n.key) ? "lit" : "dim"), sel === n && "sel", (gapKeys.has(n.key) || n.unknown) && S.traceGaps && "gap", n.proof && "mono"].filter(Boolean).join(" ");
      return `<button type="button" class="${cls}" data-key="${esc(n.key)}" data-href="${sel === n ? `#trace/${enc(flow)}` : `#trace/${enc(flow)}/${enc(n.key)}`}" aria-pressed="${sel === n}" title="${esc(n.kind)}: ${esc(n.code)}">
        <span class="trow"><span class="mono">${esc(n.key.startsWith("recipe:") ? n.code.replace(/^[^/]+\//, "") : n.code)}</span>${proven ? chip(n.status === "draft" ? "draft · proven" : "confirmed · can lock", "t-warn") : statusChip(n.status)}</span>
        <span class="tt">${esc(n.title)}</span></button>`;
    };
    const locked = g.cols[1].filter((n) => n.status === "locked").length;
    const heads = [["Rules & decisions", `${g.cols[0].length} cited`], ["Recipes", `${locked} of ${g.cols[1].length} locked`], ["Proof tests", `${g.cols[2].filter((n) => n.status === "proved").length} proved`], ["Cards", `${g.cols[3].length}`]];
    return `<div class="headrow"><div><h1>Trace map</h1><p class="sub">Every line is a link written in the knowledge: a recipe cites its rules and decisions, a proof test locks the recipe, a card delivers it. Click anything to light up its whole chain.</p></div>
        <div class="tctl"><span class="legend"><i class="on"></i>selected chain</span><span class="legend"><i></i>other links</span><span class="legend"><i class="keeps"></i>kept by a card</span>
          <button type="button" class="sm" data-act="trace-gaps" aria-pressed="${!!S.traceGaps}">Show gaps</button>${sel ? `<a class="pill sm" href="#trace/${enc(flow)}">Clear selection</a>` : ""}</div></div>
      ${flows.length > 1 ? `<nav class="filters" aria-label="Filter by flow">${["all", ...flows].map((f) => `<a class="pill" href="#trace/${enc(f)}${sel ? `/${enc(sel.key)}` : ""}" aria-pressed="${f === flow}">${f === "all" ? "All flows" : esc(f)} · ${D.recipes.filter((r) => f === "all" || r.flow === f).length}</a>`).join("")}</nav>` : ""}
      ${gaps.length ? `<div class="tgaps">${gaps.map((x) => `<div class="tgap"><b>${esc(x.title)}</b><span>${x.body}</span></div>`).join("")}</div>` : ""}
      ${g.cols[1].length ? `<div class="tlayout"><div class="tmap" id="tmap"><svg class="tlines" aria-hidden="true"></svg>
        ${g.cols.map((ns, i) => `<div class="tcol"><div class="thead"><span>${esc(heads[i][0])}</span><span>${esc(heads[i][1])}</span></div>${ns.map(node).join("") || `<p class="empty" style="margin:4px 2px;font-size:13px">${esc(["No recipe here cites a rule or decision yet.", "", "No recipe here names a proof test yet.", "No card lists these recipes yet."][i])}</p>`}</div>`).join("")}</div>
        <aside class="panel tside">${traceSide(g, sel, flow)}</aside></div>` : empty("No recipes yet, so there's nothing to trace. /extract-recipes or a card's intake writes them.")}`;
  }
  // Lines are drawn from where the boxes actually are, so the columns can wrap and resize freely.
  // When the columns stack (narrow screens) there are no lines: the chain still lights up.
  function drawTrace() {
    const map = document.getElementById("tmap");
    if (!map || !TRACE) return;
    const svg = map.querySelector("svg.tlines"), box = map.getBoundingClientRect();
    svg.setAttribute("width", map.scrollWidth); svg.setAttribute("height", map.scrollHeight);
    const at = new Map([...map.querySelectorAll("[data-key]")].map((el) => [el.dataset.key, el.getBoundingClientRect()]));
    const paths = TRACE.edges.map(([a, b, keeps]) => {
      const ra = at.get(a), rb = at.get(b);
      if (!ra || !rb || rb.left <= ra.right) return null;
      const x1 = ra.right - box.left, y1 = ra.top + ra.height / 2 - box.top, x2 = rb.left - box.left, y2 = rb.top + rb.height / 2 - box.top, m = (x2 - x1) / 2;
      const hot = TRACE.lit && TRACE.lit.has(a) && TRACE.lit.has(b);
      return { hot, d: `<path class="${hot ? "on" : TRACE.lit ? "off" : ""}${keeps ? " keeps" : ""}" d="M${x1} ${y1} C${x1 + m} ${y1}, ${x2 - m} ${y2}, ${x2} ${y2}"></path>` };
    }).filter(Boolean);
    svg.innerHTML = [...paths.filter((p) => !p.hot), ...paths.filter((p) => p.hot)].map((p) => p.d).join("");
  }
  window.addEventListener("resize", () => { clearTimeout(drawTrace.t); drawTrace.t = setTimeout(drawTrace, 80); });

  // ---------- Decisions ----------
  function adrHistory(a) {
    const affects = allRows().filter((x) => (x.source || "").includes(a.id) || (a.resolves && (a.resolves.match(/DEC-\d+/g) || []).some((d) => (x.source || "").includes(d))));
    return `<section class="panel"><div class="label">History · ${esc(a.id)}</div><ol class="trace" style="margin-top:12px">
      ${a.resolves ? `<li><div class="k">Question</div>${esc(a.resolves)}</li>` : ""}
      <li><div class="k">${esc(a.date || "")} · accepted${a.card ? ` in <a href="#card/${esc(a.card)}">${esc(a.card)}</a>` : ""}</div>${esc(a.title)}</li>
      <li><div class="k">Status</div>${esc(a.status || "accepted")}</li>
      <li><div class="k">Affects</div>${affects.length ? affects.map((r) => `<a href="#rules/${enc(r.id)}">${esc(r.id)}</a>`).join(", ") : "—"}</li></ol></section>`;
  }
  function viewAdr(a) {
    const k = D.adrs.indexOf(a), prev = D.adrs[k - 1], next = D.adrs[k + 1];
    return crumbs([["Decisions", "#decisions"], [`${a.id} · ${a.title}`]]) + `<div class="cols">
      <article class="grow panel" style="padding:28px 32px"><div class="tags" style="display:flex;gap:8px;align-items:center"><span class="mono" style="color:var(--muted)">${esc(a.id)}</span>${statusChip(a.status || "accepted")}</div>
        <h1 style="margin:6px 0 10px">${esc(a.title)}</h1>${reviewBar("adr", a.id, `${a.id} (${a.title})`)}${foldBar()}${prose(a.html, `#decisions/${a.id}`)}
        <nav class="pager">${prev ? `<a href="#decisions/${enc(prev.id)}">← ${esc(prev.id)} · ${esc(prev.title)}</a>` : "<span></span>"}${next ? `<a href="#decisions/${enc(next.id)}">${esc(next.id)} · ${esc(next.title)} →</a>` : ""}</nav></article>
      <aside class="side">${adrHistory(a)}</aside></div>`;
  }
  function openDecBody(d) {
    return `<div class="cols"><div class="grow" style="gap:10px">${d.question ? `<p style="margin:0">${esc(d.question)}</p>` : ""}${fold(`#decisions/${d.id}/full`, "Read the full question", prose(d.html, `#decisions/${d.id}/doc`, "font-size:14px"), false)}</div>
      <div class="side" style="gap:10px">${decisionInput(d)}<button type="button" class="primary" data-answer="${esc(d.id)}">${LIVE ? "Send answer to the session" : "Copy answer for the session"}</button></div></div>`;
  }
  function viewDecisions() {
    const a = D.adrs.find((x) => x.id === S.arg);
    if (a) return viewAdr(a);
    const o = D.openDecs.find((x) => x.id === S.arg);
    if (o) return crumbs([["Decisions", "#decisions"], [`${o.id} · ${o.title}`]]) + `<div><div class="tags" style="display:flex;gap:8px;align-items:center"><span class="mono" style="color:var(--muted)">${esc(o.id)}</span>${chip("open", "t-warn")}${o.blocks.length ? chip(`blocks ${o.blocks.join(", ")}`, "t-warn") : ""}</div><h1 style="margin-top:6px">${esc(o.title)}</h1></div><section class="step">${openDecBody(o)}</section>`;
    return `<div class="headrow"><div><h1>Decisions</h1><p class="sub">Open questions block the cards that link them. Accepted ones become ADRs and are never edited, only superseded.</p></div>${foldBar()}</div>
      <section class="panel">${fold("#decisions/open", `<b>Open · ${D.openDecs.length}</b>`, D.openDecs.length ? D.openDecs.map((d) => `<article class="step inner" data-q>
          <div class="tags"><a class="mono" href="#decisions/${enc(d.id)}">${esc(d.id)}</a>${d.blocks.length ? chip(`blocks ${d.blocks.join(", ")}`, "t-warn") : ""}${d.raisedBy ? `<span class="sub2">raised by ${esc(d.raisedBy)}</span>` : ""}</div><h3>${esc(d.title)}</h3>${openDecBody(d)}</article>`).join("") : `<p class="empty">Nothing open.</p>`)}</section>
      <section class="panel list">${fold("#decisions/accepted", `<b>Accepted · ${D.adrs.length}</b>`, D.adrs.length ? [...D.adrs].reverse().map((x) => rowLink(`#decisions/${x.id}`, `<span class="mono" style="color:var(--muted)">${esc(x.id)}</span> ${esc(x.title)}`, `<span class="empty" style="font-size:12px">${esc([x.resolves && `from ${x.resolves}`, x.card, x.date].filter(Boolean).join(" · "))}</span>`)).join("") : `<p class="empty">No accepted decisions yet.</p>`)}</section>`;
  }

  // ---------- Changes ----------
  function viewChanges() {
    const C = D.changes, pend = C.pendingBranches;
    const head = `<div class="headrow"><div><h1>Changes</h1><p class="sub">What the current card changed in knowledge, compared with stable.</p></div>
      ${C.branch && C.branch !== "main" ? `<span class="chip outline" style="font-size:13px;padding:6px 12px">${esc(C.branch)} vs main · ${C.commits} commit${C.commits === 1 ? "" : "s"} · ${C.dirty ? "unsaved changes" : "all saved"}</span>` : ""}</div>`;
    let body;
    if (!C.branch || C.branch === "main") body = empty("The knowledge repo is on main (stable). Changes appear here while a card works on its branch.");
    else if (!C.files.length) body = empty("This card hasn't changed any knowledge yet.");
    else {
      const f = C.files.find((x) => x.path === S.arg) || C.files[0];
      const groups = {};
      for (const x of C.files) (groups[x.path.includes("/") ? x.path.split("/").slice(0, x.path.startsWith("cards/") || x.path.startsWith("flows/") || x.path.startsWith("knowledge/") ? 2 : 1).join("/") : "(root)"] ||= []).push(x);
      body = `<div class="cols"><section class="side panel" style="padding:14px"><h2 style="margin:4px 6px 10px">${C.files.length} file${C.files.length === 1 ? "" : "s"}</h2>${Object.entries(groups).map(([g, fs]) => fold(`#changes/group/${g}`, `<span class="mono" style="font-size:12px">${esc(g)}/</span> <span class="empty" style="font-size:12px">· ${fs.length}</span>`,
          `<ul class="plain files">${fs.map((x) => `<li${x.path === f.path ? ' class="sel"' : ""} data-q><a href="#changes/${enc(x.path)}"><span class="p">${esc(x.path.slice(g === "(root)" ? 0 : g.length + 1))}</span><span>${x.kind === "new, unsaved" ? `<span class="v-warn">unsaved</span>` : `<span class="add-n">+${x.add}</span> <span class="del-n">−${x.del}</span>`}</span></a></li>`).join("")}</ul>`, Object.keys(groups).length <= 4 || fs.includes(f))).join("")}</section>
        <section class="grow panel" style="padding:0;overflow:hidden"><div style="display:flex;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line);font-size:13px"><span class="mono">${esc(f.path)}</span><span class="empty" style="font-size:12px">${esc(f.kind)}</span></div><pre class="diff">${C.diffs[f.path] || ""}</pre></section></div>`;
    }
    const merges = pend.length ? `<section class="panel"><h2>Waiting to merge into stable · ${pend.length}</h2><ul class="plain">${pend.map((p) => `<li class="kvrow" data-q><span><span class="mono">${esc(p.branch)}</span>${p.card ? ` · <a href="#card/${esc(p.card)}">${esc(p.card)}</a>` : ""}${p.type === "discover" ? " · discover" : " · after its code is merged"}</span>${LIVE ? `<span class="actions"><button type="button" class="primary sm" data-merge="${esc(p.branch)}">Merge into stable</button><button type="button" class="sm" data-merge="${esc(p.branch)}" data-discard>Discard</button></span>` : copyBtn(`! node .workstation/bin/merge-knowledge.mjs ${p.branch}`, "Copy merge command")}</li>`).join("")}</ul></section>` : "";
    return head + body + merges;
  }

  // ---------- Debt ----------
  const debtSummary = (d) => `<span class="mono" style="color:var(--muted)">${esc(d.id)}</span> ${d.severity ? chip(d.severity, d.severity === "high" ? "t-bad" : d.severity === "medium" ? "t-warn" : "t-neutral") : ""} <b>${esc(d.title)}</b>`;
  const debtActions = (d) => (LIVE ? `<div class="actions" style="margin-top:10px">${["open", "scheduled", "paid"].filter((x) => x !== d.status).map((x) => `<button type="button" class="sm" data-debt-status="${x}" data-debt="${esc(d.id)}">Mark ${x}</button>`).join("")}</div>` : "");
  const debtMeta = (d) => `${debtActions(d)}<dl class="kv">${d.area ? `<dt>Area</dt><dd class="mono">${esc(d.area)}</dd>` : ""}${d.card ? `<dt>Created by</dt><dd><a href="#card/${esc(d.card)}">${esc(d.card)}</a></dd>` : ""}<dt>Status</dt><dd>${statusChip(d.status)}</dd></dl>`;
  function viewDebt() {
    const one = D.debt.find((d) => d.id === S.arg);
    if (one) return crumbs([["Debt", `#debt/${one.status}`], [`${one.id} · ${one.title}`]]) + `<div class="cols"><article class="grow panel" style="padding:28px 32px"><h1 style="margin:0 0 10px">${esc(one.title)}</h1>${reviewBar("debt", one.id, `${one.id} (${one.title})`)}${prose(one.html, `#debt/${one.id}`)}</article><aside class="side"><section class="panel">${debtMeta(one)}</section></aside></div>`;
    const statuses = ["open", "scheduled", "paid"];
    const st = statuses.includes(S.arg) ? S.arg : "open";
    const rows = D.debt.filter((d) => d.status === st);
    return `<div class="headrow"><div><h1>Debt</h1><p class="sub">Shortcuts taken on purpose, so none of them are forgotten.</p></div>
      <nav class="filters" aria-label="Filter by status">${statuses.map((s) => `<a class="pill" href="#debt/${s}" aria-pressed="${st === s}">${s} · ${D.debt.filter((d) => d.status === s).length}</a>`).join("")}</nav></div>
      ${rows.length ? `${foldBar()}<section class="panel">${rows.map((d) => fold(`#debt/item/${d.id}`, debtSummary(d), `<div class="cols"><div class="grow">${prose(d.html, `#debt/${d.id}/inline`, "font-size:14px")}<a href="#debt/${enc(d.id)}">Open on its own page →</a></div><div class="side">${debtMeta(d)}</div></div>`, rows.length <= 3, " data-q")).join("")}</section>` : empty(D.debt.length ? `No ${st} debt.` : "No debt recorded yet. When a card takes a shortcut, it writes a DEBT file saying what it did, why, what leaving it costs and how to pay it off.")}`;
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
        <section class="panel"><h2>Loop guard</h2><dl class="kv"><dt>Same command</dt><dd>${l.sameCommandMax}× with no change in between</dd><dt>Same edit</dt><dd>${l.sameEditMax}×</dd><dt>Undo / redo</dt><dd>${l.revertMax}×</dd><dt>Edits to one code file</dt><dd>${l.fileEditBudget} (workstation docs don't count)</dd><dt>Tool calls without a commit</dt><dd>${l.toolCallsSinceProgressMax}</dd></dl></section>
        <section class="panel"><h2>Outside the project</h2><dl class="kv"><dt>Claude memory</dt><dd>${o.claudeMemory ? "Allowed for this project only" : "Blocked"}</dd><dt>Also allowed</dt><dd>${o.allow && o.allow.length ? `<span class="mono">${esc(o.allow.join(", "))}</span>` : "nothing"}</dd><dt>Everything else</dt><dd>Blocked</dd></dl></section>
        <section class="panel"><h2>Boundaries</h2><p style="margin:0 0 10px;font-size:13px;color:var(--fg2)">${T.rulesCount} rules decide who may write where. Card types: ${T.cardTypes.map((t) => `<code>${esc(t)}</code>`).join(" ")}.</p><details><summary style="cursor:pointer;font-size:14px">View all rules (INDEX.md)</summary><div class="prose" style="font-size:13px;margin-top:8px">${T.indexHtml}</div></details></section>
      </div>`;
  }

  const VIEWS = { now: viewNow, board: viewBoard, card: viewCard, docs: viewDocs, rules: viewRules, trace: viewTrace, decisions: viewDecisions, changes: viewChanges, debt: viewDebt, metrics: viewMetrics, settings: viewSettings };

  // ---------- render, routing, search ----------
  function applySearch() {
    const q = S.q.trim().toLowerCase();
    document.querySelectorAll("#main [data-q]").forEach((el) => el.classList.toggle("hidden", !!q && !el.textContent.toLowerCase().includes(q)));
    // Open the sections that contain a match so results aren't hidden inside closed folds.
    if (q) document.querySelectorAll("#main details.fold").forEach((d) => { if (d.textContent.toLowerCase().includes(q)) d.open = true; });
  }
  // Mermaid blocks in docs (and generated flow diagrams) are drawn, with their source and a review bar.
  function drawDiagrams() {
    const count = new Map();
    const title = (document.querySelector("#main h1") || {}).textContent || "this page";
    document.querySelectorAll("#main pre.diagram-src").forEach((pre) => {
      const host = pre.closest("[data-sections]"), key = host ? host.dataset.sections : `#${S.tab}`;
      const n = (count.get(key) || 0) + 1; count.set(key, n);
      const src = pre.textContent;
      let svg = null, err = "";
      try { svg = window.WSDiagram ? window.WSDiagram.render(src) : null; } catch (e) { err = e.message; }
      const fig = document.createElement("figure");
      fig.className = "diagram";
      fig.innerHTML = (svg ? `<div class="dgwrap">${svg}</div>` : `<p class="empty" style="margin:0 0 8px">This diagram can't be drawn here${err ? `: ${esc(err)}` : ""}. Its source is below.</p>`) +
        `<details class="src"${svg ? "" : " open"}><summary>Source</summary><pre><code>${esc(src)}</code></pre></details>` +
        reviewBar("diagram", pre.dataset.reviewId || `${key}#diagram-${n}`, pre.dataset.reviewLabel || `diagram ${n} in ${title.trim()}`);
      pre.replaceWith(fig);
    });
  }
  function render(keepFocus) {
    app.innerHTML = header() + `<main id="main"${S.tab === "board" || S.tab === "trace" ? ' class="wide"' : ""}>${VIEWS[S.tab]()}</main>`;
    document.querySelectorAll("#main .prose[data-sections]").forEach((el) => sectionize(el, el.dataset.sections));
    drawDiagrams();
    if (S.tab === "trace") drawTrace();
    document.title = `${TABS.find((t) => t[0] === S.tab)[1]} · Workstation console · ${D.project}`;
    applySearch();
    document.body.classList.toggle("drawer-open", !!document.querySelector("#main .drawer"));
    if (keepFocus) { const q = document.getElementById("q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }
  function route() {
    const h = location.hash.slice(1);
    const [tab, ...rest] = h.split("/");
    const was = { tab: S.tab, arg: S.arg, sub: S.sub };
    S.tab = VIEWS[tab] ? tab : "now";
    const two = tab === "card" || tab === "board" || tab === "trace"; // #card/<id>/<section>, #board/<type>/<card in the drawer>, #trace/<flow>/<node>
    S.arg = rest.length ? decodeURIComponent(two ? rest[0] : rest.join("/")) : "";
    S.sub = two && rest[1] ? decodeURIComponent(rest[1]) : "";
    // Our own trail of visited views, so "Back" returns to where you came from inside the console.
    const here = `#${h}`;
    if (S.trail.length > 1 && S.trail[S.trail.length - 2] === here) S.trail.pop();
    else if (S.trail[S.trail.length - 1] !== here) S.trail.push(here);
    const y = window.scrollY;
    render();
    // Opening or closing the drawer keeps your place on the board, and focus goes where you'd expect.
    if (S.tab === "board" && was.tab === "board" && (S.arg || "all") === (was.arg || "all")) {
      window.scrollTo(0, y);
      if (S.sub) (document.querySelector(".drawer .x") || {}).focus?.();
      else if (was.sub) (document.querySelector(`[data-drawer="${CSS.escape(was.sub)}"]`) || {}).focus?.();
    } else if (S.tab === "trace" && was.tab === "trace") {
      window.scrollTo(0, y); // picking a node keeps your place on the map
      // Narrow screens show the details above the map: bring them into view.
      if (S.sub && matchMedia("(max-width:1180px)").matches) document.querySelector(".tside")?.scrollIntoView({ block: "start" });
    } else {
      window.scrollTo(0, 0);
      if (S.tab === "board" && S.sub) (document.querySelector(".drawer .x") || {}).focus?.();
    }
  }

  const toast = (t, bad = false) => { const el = document.getElementById("toast"); el.textContent = t; el.classList.toggle("bad", bad); el.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("show"), bad ? 7000 : 2200); };

  // ---------- live mode (served by serve.mjs) ----------
  async function act(type, payload = {}) {
    try {
      const r = await fetch("/api/action", { method: "POST", headers: { "Content-Type": "application/json", "X-Workstation": "1" }, body: JSON.stringify({ type, ...payload }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `${r.status} ${r.statusText}`);
      toast(j.note || "Done.");
      await refresh(true);
      return true;
    } catch (e) { toast(e.message, true); return false; }
  }
  const busy = () => [...document.querySelectorAll("#main textarea, #main input")].some((x) => x.value.trim()) || /^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName) && document.activeElement.id !== "q";
  async function refresh(force = false) {
    try {
      const r = await fetch("/data", { cache: "no-store" });
      if (!r.ok) return;
      const next = await r.json();
      // A new install changed the page's code: data alone would be drawn by the old code.
      const reload = next.uiHash && D.uiHash && next.uiHash !== D.uiHash;
      if (!reload) D = next;
      if (!force && busy()) { document.body.classList.add("stale"); return; }
      if (reload) { location.reload(); return; }
      document.body.classList.remove("stale");
      const y = window.scrollY; render(); window.scrollTo(0, y);
    } catch {}
  }
  if (LIVE && window.EventSource) {
    const es = new EventSource("/events");
    es.addEventListener("change", () => refresh());
    es.onerror = () => document.body.classList.add("offline");
    es.onopen = () => document.body.classList.remove("offline");
  }
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); }
    catch { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); } catch (e) {} ta.remove(); }
    toast("Copied. Paste it into the Claude session.");
  };

  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-opt],[data-copy],[data-answer],[data-changeplan],[data-act],[data-href],[data-approve-plan],[data-send],[data-merge],[data-withdraw],[data-debt-status],[data-review],[data-review-open],[data-review-send],[data-review-cancel]");
    if (!t) return;
    const d = t.dataset;
    if (d.href) { if (e.target.closest("a[href]") || window.getSelection().toString()) return; location.hash = d.href; return; }
    if (d.copy !== undefined) return copy(d.copy);
    if (d.answer) {
      const v = (document.querySelector(`textarea[data-dec="${CSS.escape(d.answer)}"]`) || {}).value || "";
      if (!v.trim()) return toast("Write your decision first.");
      if (LIVE) return act("answer-decision", { id: d.answer, answer: v.trim() });
      return copy(`Decision ${d.answer}: ${v.trim()}\nRecord it (resolve the DEC, write an ADR if it's a lasting decision) and continue.`);
    }
    if (d.changeplan) {
      const v = (document.querySelector(`textarea[data-change="${CSS.escape(d.changeplan)}"]`) || {}).value || "";
      if (!v.trim()) return toast("Write what should change first.");
      if (LIVE) return act("change-plan", { card: d.changeplan, note: v.trim() });
      return copy(`Change the plan for ${d.changeplan}: ${v.trim()}\nThen show me the updated plan for approval.`);
    }
    if (d.approvePlan) return act("approve-plan", { card: d.approvePlan });
    if (d.send !== undefined) return act("message", { text: d.send });
    if (d.merge) { if (d.discard !== undefined && !confirm(`Discard the knowledge on ${d.merge}? This can't be undone.`)) return; return act("merge-knowledge", { branch: d.merge, discard: d.discard !== undefined }); }
    if (d.withdraw) return act("cancel-inbox", { id: d.withdraw });
    if (d.debtStatus) return act("debt-status", { id: d.debt, status: d.debtStatus });
    if (d.review !== undefined || d.reviewOpen || d.reviewSend !== undefined || d.reviewCancel !== undefined) {
      const box = t.closest(".review"), rv = box.dataset, area = box.querySelector(".rvbox"), ta = area.querySelector("textarea");
      if (d.reviewOpen) { area.dataset.verdict = d.reviewOpen; ta.placeholder = d.reviewOpen === "changes" ? "What should change, and why?" : "Your comment"; area.classList.remove("hidden"); ta.focus(); return; }
      if (d.reviewCancel !== undefined) { area.classList.add("hidden"); ta.value = ""; return; }
      const verdict = d.review || area.dataset.verdict, note = d.review ? "" : ta.value.trim();
      if (verdict !== "approve" && !note) return toast(verdict === "changes" ? "Say what should change first." : "Write the comment first.");
      if (LIVE) return act("review", { kind: rv.rvKind, id: rv.rvId, label: rv.rvLabel, verdict, note });
      return copy(reviewMessage(verdict, rv.rvLabel, note));
    }
    if (d.opt) {
      const ta = document.querySelector(`textarea[data-dec="${CSS.escape(d.for)}"]`);
      if (ta) { if (!ta.value.trim() || /^[A-Z0-9]+, because /.test(ta.value)) ta.value = `${d.opt}, because `; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
      document.querySelectorAll(`[data-for="${CSS.escape(d.for)}"]`).forEach((b) => b.setAttribute("aria-pressed", String(b === t)));
      return;
    }
    switch (d.act) {
      case "reload": return location.reload();
      case "refresh": document.body.classList.remove("stale"); return refresh(true);
      case "reset-guard": return act("reset-guard");
      case "board-needs": S.board.needs = !S.board.needs; return render();
      case "trace-gaps": { S.traceGaps = !S.traceGaps; const y = window.scrollY; render(); return window.scrollTo(0, y); }
      case "close-drawer": location.hash = `#board/${enc(S.arg || "all")}`; return;
      case "drawer-send": {
        const v = ((document.getElementById("drawer-msg") || {}).value || "").trim();
        if (!v) return toast("Write a message first.");
        const text = `About ${d.card}: ${v}`;
        return LIVE ? act("message", { text }) : copy(text);
      }
      case "send-message": { const v = (document.getElementById("msg-session") || {}).value || ""; if (!v.trim()) return toast("Write a message first."); return act("message", { text: v.trim() }); }
      case "back": return S.trail.length > 1 ? history.back() : (location.hash = d.parent);
      case "expand": case "collapse":
        document.querySelectorAll("#main details.fold").forEach((x) => { x.open = d.act === "expand"; S.folds[x.dataset.key] = x.open; });
        return;
      case "toggle-change": { const box = document.querySelector(`[data-change-box="${CSS.escape(d.card)}"]`); if (box) { box.classList.toggle("hidden"); box.querySelector("textarea").focus(); } return; }
      case "card-change": {
        const go = () => { const ta = document.querySelector(`textarea[data-change="${CSS.escape(d.card)}"]`); if (ta) { ta.scrollIntoView({ block: "center" }); ta.focus(); } };
        if (S.sub === "plan" || (!S.sub && card(d.card).tasks.length)) return go();
        location.hash = `#card/${d.card}/plan`; return setTimeout(go, 0);
      }
    }
  });
  document.addEventListener("toggle", (e) => { if (e.target.matches && e.target.matches("details.fold")) S.folds[e.target.dataset.key] = e.target.open; }, true);
  document.addEventListener("keydown", (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.key === "/" && !typing) { e.preventDefault(); document.getElementById("q").focus(); }
    const dr = document.querySelector("#main .drawer");
    if (dr && e.key === "Escape") { e.preventDefault(); location.hash = `#board/${enc(S.arg || "all")}`; return; }
    if (dr && e.key === "Tab") {
      const f = [...dr.querySelectorAll("a[href],button,textarea,select,input")].filter((x) => !x.disabled && x.offsetParent !== null);
      if (f.length && !dr.contains(document.activeElement)) { e.preventDefault(); f[0].focus(); }
      else if (f.length && e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (f.length && !e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
    if (e.key === "Escape" && !typing && S.trail.length > 1) history.back();
    if (e.key === "Enter" && e.target.matches("tr[data-href]")) location.hash = e.target.dataset.href;
  });
  document.addEventListener("input", (e) => { if (e.target.id === "q") { S.q = e.target.value; applySearch(); } });
  document.addEventListener("change", (e) => {
    if (e.target.id === "card-pick") location.hash = `#card/${e.target.value}`;
    if (e.target.id === "board-source") { S.board.source = e.target.value; render(); }
  });
  window.addEventListener("hashchange", route);
  route();
})();
