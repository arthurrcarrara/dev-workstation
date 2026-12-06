/* Workstation console: a small offline renderer for the mermaid diagrams found in knowledge docs.
   Supports sequenceDiagram (participants, actors, messages, notes, alt/opt/loop/par blocks) and
   flowchart/graph (TD, TB, LR, RL, BT; common node shapes; labeled and dotted/thick edges).
   Anything else falls back to showing the source. Output is an SVG string using the page's CSS colors. */
(() => {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const CW = 7.1; // approximate width of one character at 13px
  const tw = (s) => String(s).length * CW;
  const unq = (s) => String(s || "").trim().replace(/^"(.*)"$/, "$1").replace(/<br\s*\/?>/gi, "\n");
  const wrap = (s, max = 26) => {
    const out = [];
    for (const para of String(s).split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        if (line && (line + " " + word).length > max) { out.push(line); line = word; } else line = line ? `${line} ${word}` : word;
      }
      out.push(line);
    }
    return out;
  };
  const textLines = (lines, x, y, lh = 16, attrs = "") => lines.map((l, i) => `<text x="${x}" y="${y + i * lh}" ${attrs}>${esc(l)}</text>`).join("");
  const defs = (id) => `<defs><marker id="${id}-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--fg2)"/></marker><marker id="${id}-o" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M1 1L9 5L1 9" fill="none" stroke="var(--fg2)" stroke-width="1.5"/></marker><marker id="${id}-x" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M1 1L9 9M9 1L1 9" stroke="var(--fg2)" stroke-width="1.6"/></marker></defs>`;
  let seq = 0;

  // ---------- sequence diagrams ----------
  function sequence(src) {
    const id = `sq${++seq}`;
    const parts = [], byId = {}, rows = [];
    const part = (pid, label, kind = "participant") => {
      pid = pid.trim();
      if (!byId[pid]) { byId[pid] = { id: pid, label: unq(label || pid), kind }; parts.push(byId[pid]); }
      else if (label) byId[pid].label = unq(label);
      return byId[pid];
    };
    let auto = false, n = 0;
    for (let raw of src.split("\n").slice(1)) {
      const l = raw.replace(/%%.*$/, "").trim();
      if (!l) continue;
      let m;
      if (/^autonumber\b/.test(l)) { auto = true; continue; }
      if ((m = l.match(/^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/))) { part(m[2], m[3], m[1]); continue; }
      if ((m = l.match(/^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i))) {
        const who = m[2].split(",").map((x) => part(x).id);
        rows.push({ t: "note", pos: m[1].toLowerCase(), who, text: unq(m[3]) }); continue;
      }
      if ((m = l.match(/^(alt|opt|loop|par|critical|break|rect)\b\s*(.*)$/))) { rows.push({ t: "open", kind: m[1], text: unq(m[2]) }); continue; }
      if ((m = l.match(/^(else|and|option)\b\s*(.*)$/))) { rows.push({ t: "else", text: unq(m[2]) }); continue; }
      if (/^end\b/.test(l)) { rows.push({ t: "end" }); continue; }
      if (/^(activate|deactivate|title|box|links?|create|destroy)\b/.test(l)) continue;
      if ((m = l.match(/^([^-<>()x+:]+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)\s*([^:]+?)\s*:\s*(.*)$/))) {
        const a = part(m[1]).id, b = part(m[4]).id;
        rows.push({ t: "msg", a, b, arrow: m[2], text: (auto ? `${++n}. ` : "") + unq(m[5]) });
        continue;
      }
      throw new Error(`Line not understood: ${l}`);
    }
    if (!parts.length) throw new Error("No participants.");
    // columns: wide enough for labels and for the messages between neighbours
    const colW = parts.map((p) => Math.max(120, tw(p.label) + 32));
    const gap = parts.map(() => 40);
    for (const r of rows) {
      if (r.t !== "msg") continue;
      const i = parts.findIndex((p) => p.id === r.a), j = parts.findIndex((p) => p.id === r.b);
      const lo = Math.min(i, j), hi = Math.max(i, j), need = tw(r.text) + 40;
      if (lo === hi) { gap[lo] = Math.max(gap[lo], need / 2 + 30); continue; }
      let have = 0; for (let k = lo; k < hi; k++) have += colW[k] / 2 + gap[k] + colW[k + 1] / 2;
      if (have < need) { const extra = (need - have) / (hi - lo); for (let k = lo; k < hi; k++) gap[k] += extra; }
    }
    const cx = []; let x = 20;
    parts.forEach((p, i) => { cx.push(x + colW[i] / 2); x += colW[i] + gap[i]; });
    const width = x - gap[gap.length - 1] + 20;
    const head = 44, hasActor = parts.some((p) => p.kind === "actor"), top = hasActor ? 58 : head;
    let y = 20 + top + 34;
    let body = ""; const stack = [];
    const lifeTop = 20 + top;
    for (const r of rows) {
      if (r.t === "msg") {
        const i = parts.findIndex((p) => p.id === r.a), j = parts.findIndex((p) => p.id === r.b);
        const dashed = r.arrow.startsWith("--"), end = r.arrow.endsWith("x") ? "x" : r.arrow.endsWith(")") ? "o" : r.arrow.includes(">>") ? "a" : "o";
        const dash = dashed ? ' stroke-dasharray="5 4"' : "";
        if (i === j) {
          const x0 = cx[i];
          body += `<text x="${x0 + 10}" y="${y - 6}" class="dl">${esc(r.text)}</text><path d="M${x0} ${y} h36 v18 h-34" fill="none" stroke="var(--fg2)" stroke-width="1.4"${dash} marker-end="url(#${id}-${end})"/>`;
          y += 46;
        } else {
          const x1 = cx[i], x2 = cx[j] + (j > i ? -2 : 2);
          body += `<text x="${(x1 + cx[j]) / 2}" y="${y - 7}" text-anchor="middle" class="dl">${esc(r.text)}</text><line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="var(--fg2)" stroke-width="1.4"${dash} marker-end="url(#${id}-${end})"/>`;
          y += 40;
        }
      } else if (r.t === "note") {
        const idx = r.who.map((w) => parts.findIndex((p) => p.id === w));
        const lines = wrap(r.text, 34), h = lines.length * 16 + 14;
        let nx, nw = Math.max(...lines.map(tw)) + 20;
        if (r.pos === "over") { const a = Math.min(...idx), b = Math.max(...idx); nw = Math.max(nw, cx[b] - cx[a] + 40); nx = (cx[a] + cx[b]) / 2 - nw / 2; }
        else nx = r.pos === "right of" ? cx[idx[0]] + 12 : cx[idx[0]] - 12 - nw;
        body += `<rect x="${nx}" y="${y - 14}" width="${nw}" height="${h}" rx="4" fill="var(--warn-bg)" stroke="var(--line2)"/>${textLines(lines, nx + 10, y + 3, 16, 'class="dn"')}`;
        y += h + 14;
      } else if (r.t === "open") {
        stack.push({ kind: r.kind, text: r.text, y0: y - 18, elses: [] });
        y += 26;
      } else if (r.t === "else" && stack.length) {
        stack[stack.length - 1].elses.push({ y: y - 10, text: r.text });
        y += 26;
      } else if (r.t === "end" && stack.length) {
        const b = stack.pop(), depth = stack.length, x0 = 8 + depth * 6, x1 = width - 8 - depth * 6;
        const tag = `${b.kind}`;
        body = `<rect x="${x0}" y="${b.y0}" width="${x1 - x0}" height="${y - b.y0 - 4}" rx="6" fill="none" stroke="var(--line2)"/><path d="M${x0} ${b.y0 + 18} h${tw(tag) + 14} l6 -6 v-12" fill="var(--code)" stroke="var(--line2)"/><text x="${x0 + 7}" y="${b.y0 + 13}" class="dk">${esc(tag)}</text><text x="${x0 + tw(tag) + 30}" y="${b.y0 + 13}" class="dl">${esc(b.text ? `[${b.text}]` : "")}</text>` +
          b.elses.map((e) => `<line x1="${x0}" y1="${e.y}" x2="${x1}" y2="${e.y}" stroke="var(--line2)" stroke-dasharray="4 4"/><text x="${x0 + 10}" y="${e.y + 14}" class="dl">${esc(e.text ? `[${e.text}]` : "else")}</text>`).join("") + body;
        y += 14;
      }
    }
    const bottom = y + 4;
    const box = (p, i, isTop) => {
      const w = colW[i] - 10, x0 = cx[i] - w / 2, tY = isTop ? 20 + (top - head) : bottom;
      if (p.kind === "actor") {
        const yy = isTop ? 20 : bottom;
        return `<g><circle cx="${cx[i]}" cy="${yy + 8}" r="6" fill="none" stroke="var(--fg2)" stroke-width="1.4"/><path d="M${cx[i]} ${yy + 14}v12M${cx[i] - 9} ${yy + 18}h18M${cx[i]} ${yy + 26}l-7 9M${cx[i]} ${yy + 26}l7 9" stroke="var(--fg2)" stroke-width="1.4" fill="none"/><text x="${cx[i]}" y="${yy + 52}" text-anchor="middle" class="dp">${esc(p.label)}</text></g>`;
      }
      return `<rect x="${x0}" y="${tY}" width="${w}" height="${head - 6}" rx="8" fill="var(--surface)" stroke="var(--fg2)" stroke-width="1.2"/><text x="${cx[i]}" y="${tY + head / 2 + 2}" text-anchor="middle" class="dp">${esc(p.label)}</text>`;
    };
    const lifelines = parts.map((_, i) => `<line x1="${cx[i]}" y1="${lifeTop}" x2="${cx[i]}" y2="${bottom}" stroke="var(--line2)" stroke-dasharray="3 4"/>`).join("");
    const height = bottom + (hasActor ? 62 : head + 8);
    return svg(id, width, height, lifelines + body + parts.map((p, i) => box(p, i, true) + box(p, i, false)).join(""));
  }

  // ---------- flowcharts ----------
  const SHAPES = [
    [/^\(\[(.*)\]\)$/, "stadium"], [/^\[\((.*)\)\]$/, "cyl"], [/^\(\((.*)\)\)$/, "circle"], [/^\[\[(.*)\]\]$/, "sub"],
    [/^\{\{(.*)\}\}$/, "hex"], [/^\[\/(.*)\/\]$/, "para"], [/^\[\\(.*)\\\]$/, "para"], [/^\[(.*)\]$/, "rect"], [/^\((.*)\)$/, "round"], [/^\{(.*)\}$/, "diamond"], [/^>(.*)\]$/, "flag"],
  ];
  function flowchart(src) {
    const id = `fc${++seq}`;
    const first = src.split("\n")[0].trim();
    const dir = (first.match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)/i) || [, "TD"])[1].toUpperCase();
    const nodes = {}, order = [], edges = [];
    const node = (tok) => {
      tok = tok.trim().replace(/:::\w+$/, "");
      const m = tok.match(/^([\w.$-]+)\s*(.*)$/);
      if (!m) throw new Error(`Node not understood: ${tok}`);
      const [, nid, rest] = m;
      let label = null, shape = null;
      if (rest) for (const [re, sh] of SHAPES) { const x = rest.match(re); if (x) { label = unq(x[1]); shape = sh; break; } }
      if (rest && label === null) throw new Error(`Node not understood: ${tok}`);
      if (!nodes[nid]) { nodes[nid] = { id: nid, label: label ?? nid, shape: shape || "rect" }; order.push(nid); }
      else if (label !== null) Object.assign(nodes[nid], { label, shape });
      return nid;
    };
    const EDGE = /\s*(<?-->|<?---|<?-\.->|<?-\.-|<?==>|<?===|--\s*[^-]+?\s*-->|==\s*[^=]+?\s*==>|-\.\s*[^.]+?\s*\.->)\s*(?:\|([^|]*)\|)?\s*/;
    // Split on `sep` only outside [labels], (shapes), {decisions} and "quotes": a label may hold ; or &.
    const splitTop = (str, sep) => {
      const out = []; let depth = 0, q = false, cur = "";
      for (const ch of str) {
        if (ch === '"') q = !q;
        else if (!q && "[({".includes(ch)) depth++;
        else if (!q && "])}".includes(ch)) depth = Math.max(0, depth - 1);
        if (ch === sep && !q && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
      }
      return [...out, cur];
    };
    const stmts = src.split("\n").slice(1).flatMap((l) => splitTop(l.replace(/%%.*$/, ""), ";")).map((s) => s.trim()).filter(Boolean);
    for (const s of stmts) {
      if (/^(subgraph|end|classDef|class|style|linkStyle|click|direction)\b/.test(s)) continue;
      // split "A --> B --> C" while keeping bracketed labels intact
      const pieces = []; let rest = s;
      while (rest) {
        let depth = 0, k = 0, found = null;
        for (; k < rest.length; k++) {
          const ch = rest[k];
          if ("[({".includes(ch)) depth++;
          else if ("])}".includes(ch)) depth--;
          else if (ch === '"') { const q = rest.indexOf('"', k + 1); if (q > k) k = q; }
          if (depth === 0) { const m = rest.slice(k).match(new RegExp("^" + EDGE.source)); if (m && k > 0) { found = { at: k, m }; break; } }
        }
        if (!found) { pieces.push({ node: rest }); break; }
        pieces.push({ node: rest.slice(0, found.at) }, { edge: found.m[1], label: found.m[2] });
        rest = rest.slice(found.at + found.m[0].length);
      }
      const ids = [];
      for (const p of pieces) if (p.node !== undefined) ids.push(splitTop(p.node, "&").map(node));
      let e = 0;
      for (const p of pieces) if (p.edge) {
        const inline = p.edge.match(/^(?:--|==|-\.)\s*(.+?)\s*(?:-->|==>|\.->)$/);
        const style = p.edge.includes("=") ? "thick" : p.edge.includes(".") ? "dot" : "line";
        const arrow = />$/.test(p.edge.replace(/\s/g, ""));
        for (const a of ids[e]) for (const b of ids[e + 1]) edges.push({ a, b, label: unq(p.label || (inline ? inline[1] : "")), style, arrow, back: p.edge.startsWith("<") });
        e++;
      }
    }
    if (!order.length) throw new Error("No nodes.");
    // size nodes
    for (const n of Object.values(nodes)) {
      n.lines = wrap(n.label, n.shape === "diamond" ? 18 : 24);
      const w = Math.max(...n.lines.map(tw)) + 28, h = n.lines.length * 16 + 20;
      n.w = n.shape === "diamond" ? Math.max(w * 1.45, 90) : n.shape === "circle" ? Math.max(w, h) + 6 : Math.max(w, 70);
      n.h = n.shape === "diamond" ? Math.max(h * 1.6, 56) : n.shape === "circle" ? n.w : h;
    }
    // layers by longest path, ignoring back edges found by DFS
    const out = {}; order.forEach((n) => (out[n] = []));
    const fwd = [];
    const seen = {}, onStack = {};
    const dfs = (v) => { seen[v] = onStack[v] = true; for (const ed of edges.filter((x) => x.a === v)) { if (onStack[ed.b]) ed.cycle = true; else if (!seen[ed.b]) dfs(ed.b); } onStack[v] = false; };
    order.forEach((v) => seen[v] || dfs(v));
    for (const ed of edges) if (!ed.cycle && ed.a !== ed.b) { out[ed.a].push(ed.b); fwd.push(ed); }
    const layer = {}; order.forEach((v) => (layer[v] = 0));
    for (let changed = true, guard = 0; changed && guard < order.length + 2; guard++) {
      changed = false;
      for (const ed of fwd) if (layer[ed.b] < layer[ed.a] + 1) { layer[ed.b] = layer[ed.a] + 1; changed = true; }
    }
    const L = []; order.forEach((v) => (L[layer[v]] ||= []).push(v));
    for (let pass = 0; pass < 4; pass++) for (let i = 1; i < L.length; i++) {
      const pos = {}; (L[i - 1] || []).forEach((v, k) => (pos[v] = k));
      const bary = (v) => { const ins = fwd.filter((x) => x.b === v && pos[x.a] !== undefined).map((x) => pos[x.a]); return ins.length ? ins.reduce((a, b) => a + b) / ins.length : 1e9; };
      L[i] = (L[i] || []).map((v, k) => [v, bary(v), k]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
    }
    // place
    const horiz = dir === "LR" || dir === "RL", rev = dir === "RL" || dir === "BT";
    const GAP_MAIN = 70, GAP_CROSS = 36;
    const mainSize = (n) => (horiz ? n.w : n.h), crossSize = (n) => (horiz ? n.h : n.w);
    const layerMain = L.map((vs) => Math.max(...(vs || []).map((v) => mainSize(nodes[v]))));
    const crossTotals = L.map((vs) => (vs || []).reduce((s, v) => s + crossSize(nodes[v]), 0) + GAP_CROSS * ((vs || []).length - 1));
    const crossMax = Math.max(...crossTotals);
    let m = 20;
    L.forEach((vs, i) => {
      let c = 20 + (crossMax - crossTotals[i]) / 2;
      for (const v of vs || []) {
        const n = nodes[v];
        const mc = m + layerMain[i] / 2, cc = c + crossSize(n) / 2;
        n.x = horiz ? mc : cc; n.y = horiz ? cc : mc;
        c += crossSize(n) + GAP_CROSS;
      }
      m += layerMain[i] + GAP_MAIN;
    });
    let W = (horiz ? m - GAP_MAIN : crossMax) + 40, H = (horiz ? crossMax : m - GAP_MAIN) + 40;
    if (rev) for (const n of Object.values(nodes)) { if (horiz) n.x = W - n.x; else n.y = H - n.y; }
    // edges
    const border = (n, tx, ty) => {
      const dx = tx - n.x, dy = ty - n.y;
      if (!dx && !dy) return [n.x, n.y];
      if (n.shape === "diamond") { const t = 1 / (Math.abs(dx) / (n.w / 2) + Math.abs(dy) / (n.h / 2)); return [n.x + dx * t, n.y + dy * t]; }
      if (n.shape === "circle") { const r = n.w / 2, d = Math.hypot(dx, dy); return [n.x + (dx / d) * r, n.y + (dy / d) * r]; }
      const t = Math.min(n.w / 2 / Math.abs(dx || 1e-9), n.h / 2 / Math.abs(dy || 1e-9));
      return [n.x + dx * t, n.y + dy * t];
    };
    let edgeSvg = "", labels = "";
    for (const ed of edges) {
      const a = nodes[ed.a], b = nodes[ed.b];
      const dash = ed.style === "dot" ? ' stroke-dasharray="5 4"' : "", sw = ed.style === "thick" ? 2.6 : 1.4;
      const mk = ed.arrow ? ` marker-end="url(#${id}-a)"` : "", mks = ed.back ? ` marker-start="url(#${id}-a)"` : "";
      let d, lx, ly;
      if (ed.a === ed.b) {
        d = `M${a.x + a.w / 2} ${a.y - 6} c40 -30 40 42 0 12`; lx = a.x + a.w / 2 + 34; ly = a.y;
      } else if (ed.cycle) {
        const off = (horiz ? 1 : 1) * 60;
        const [x1, y1] = horiz ? [a.x, a.y + a.h / 2] : [a.x + a.w / 2, a.y];
        const [x2, y2] = horiz ? [b.x, b.y + b.h / 2] : [b.x + b.w / 2, b.y];
        d = horiz ? `M${x1} ${y1} C${x1} ${y1 + off}, ${x2} ${y2 + off}, ${x2} ${y2 + 2}` : `M${x1} ${y1} C${x1 + off} ${y1}, ${x2 + off} ${y2}, ${x2 + 2} ${y2}`;
        lx = (x1 + x2) / 2 + (horiz ? 0 : off * 0.75); ly = (y1 + y2) / 2 + (horiz ? off * 0.75 : 0);
        if (horiz) H = Math.max(H, Math.max(y1, y2) + off + 20); else W = Math.max(W, Math.max(x1, x2) + off + 20);
      } else {
        const [x1, y1] = border(a, b.x, b.y), [x2, y2] = border(b, a.x, a.y);
        d = `M${x1} ${y1} L${x2} ${y2}`; lx = (x1 + x2) / 2; ly = (y1 + y2) / 2;
      }
      edgeSvg += `<path d="${d}" fill="none" stroke="var(--fg2)" stroke-width="${sw}"${dash}${mk}${mks}/>`;
      if (ed.label) { const lw = tw(ed.label) + 12; labels += `<rect x="${lx - lw / 2}" y="${ly - 10}" width="${lw}" height="20" rx="4" fill="var(--bg)"/><text x="${lx}" y="${ly + 4}" text-anchor="middle" class="dl">${esc(ed.label)}</text>`; }
    }
    const shape = (n) => {
      const x0 = n.x - n.w / 2, y0 = n.y - n.h / 2, st = 'fill="var(--surface)" stroke="var(--fg2)" stroke-width="1.3"';
      switch (n.shape) {
        case "diamond": return `<path d="M${n.x} ${y0} L${x0 + n.w} ${n.y} L${n.x} ${y0 + n.h} L${x0} ${n.y}z" ${st} fill="var(--warn-bg)"/>`;
        case "circle": return `<circle cx="${n.x}" cy="${n.y}" r="${n.w / 2}" ${st}/>`;
        case "stadium": return `<rect x="${x0}" y="${y0}" width="${n.w}" height="${n.h}" rx="${n.h / 2}" ${st}/>`;
        case "round": return `<rect x="${x0}" y="${y0}" width="${n.w}" height="${n.h}" rx="12" ${st}/>`;
        case "cyl": return `<path d="M${x0} ${y0 + 6} v${n.h - 12} a${n.w / 2} 6 0 0 0 ${n.w} 0 v-${n.h - 12} a${n.w / 2} 6 0 0 0 -${n.w} 0 a${n.w / 2} 6 0 0 0 ${n.w} 0" ${st}/>`;
        case "sub": return `<rect x="${x0}" y="${y0}" width="${n.w}" height="${n.h}" rx="3" ${st}/><path d="M${x0 + 7} ${y0}v${n.h}M${x0 + n.w - 7} ${y0}v${n.h}" stroke="var(--fg2)"/>`;
        case "hex": return `<path d="M${x0 + 10} ${y0} h${n.w - 20} l10 ${n.h / 2} l-10 ${n.h / 2} h-${n.w - 20} l-10 -${n.h / 2}z" ${st}/>`;
        case "para": return `<path d="M${x0 + 10} ${y0} h${n.w} l-10 ${n.h} h-${n.w}z" ${st}/>`;
        default: return `<rect x="${x0}" y="${y0}" width="${n.w}" height="${n.h}" rx="6" ${st}/>`;
      }
    };
    const nodeSvg = Object.values(nodes).map((n) => shape(n) + textLines(n.lines, n.x, n.y - ((n.lines.length - 1) * 16) / 2 + 5 + (n.shape === "cyl" ? 4 : 0), 16, 'text-anchor="middle" class="dp"')).join("");
    return svg(id, W, H, edgeSvg + labels + nodeSvg);
  }

  function svg(id, w, h, body) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(w)} ${Math.ceil(h)}" width="${Math.ceil(w)}" style="max-width:100%;height:auto" role="img" class="dg">${defs(id)}<style>.dg text{font:13px var(--sans);fill:var(--fg)}.dg .dl{fill:var(--fg2);font-size:12px}.dg .dn{font-size:12px}.dg .dk{font-weight:700;font-size:11px;fill:var(--fg2)}.dg .dp{font-weight:600}</style>${body}</svg>`;
  }

  window.WSDiagram = {
    render(src) {
      const first = src.trim().split("\n")[0].trim();
      if (/^sequenceDiagram\b/.test(first)) return sequence(src.trim());
      if (/^(flowchart|graph)\b/i.test(first)) return flowchart(src.trim());
      throw new Error(`Only sequence diagrams and flowcharts are drawn here (this one starts with "${first}").`);
    },
  };
})();
