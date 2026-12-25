"use strict";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const num = v => Number(v || 0).toLocaleString("en-US");
const plural = (n, w) => `${num(n)} ${w}${Number(n) === 1 ? "" : "s"}`;
const div = (a, b) => b ? a / b : 0;
const ZONE = "America/Chicago", DAY = 864e5;
const API = window.SUMAR1TAN_SUPABASE_URL, KEY = window.SUMAR1TAN_SUPABASE_ANON_KEY;
const demo = new URLSearchParams(location.search).has("demo");
const sb = !demo && API && KEY && window.supabase ? supabase.createClient(API, KEY) : null;

/* ---------- names ---------- */
const TABS = {overview: "Overview", live: "Live", traffic: "Traffic", pages: "Pages", audience: "Audience", retention: "Retention", goals: "Goals", speed: "Speed and errors", visits: "Visits", app: "Volunteer app", settings: "Settings"};
const NO_RANGE = ["live", "retention", "app", "settings"];
const PAGES = {home: "Home", opportunities: "Opportunities", organizations: "Nonprofits", clubs: "Schools and clubs", portals: "Nonprofit portal"};
const GOALS = {app_click: "Opened the volunteer app", share: "Shared the site", org_application: "Nonprofit applied", shift_published: "Published a shift"};
const DIMS = {channel: "Channel", source: "Source", campaign: "Campaign", referrer: "Referring site", landing: "First page", exit: "Last page", page: "Viewed page", device: "Device", browser: "Browser", os: "System", screen: "Screen", lang: "Language", tz: "Time zone", country: "Country", site: "Site", type: "Visitor", goal: "Goal"};
const intl = (type, v) => { try { return new Intl.DisplayNames(["en"], {type}).of(v) || v; } catch (e) { return v; } };
const pageName = p => PAGES[p] || (p ? p[0].toUpperCase() + p.slice(1).replace(/[-_]/g, " ") : "Unknown");
function nameOf(dim, v) {
  if (["landing", "exit", "page"].includes(dim)) return pageName(v);
  if (dim === "country") return intl("region", v);
  if (dim === "lang") return intl("language", v);
  if (dim === "tz") return v.replace(/_/g, " ").replace(/^.*\//, "");
  if (dim === "goal") return GOALS[v] || v;
  return v;
}

/* ---------- state, kept in the address so a refresh or a bookmark brings it back ---------- */
const RANGES = {today: "Today", yesterday: "Yesterday", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days", "365": "Last 12 months", custom: "Custom dates"};
const state = {tab: "overview", range: "30", from: "", to: "", unit: "", metric: "visitors", filters: {}};
const sorts = {};
let report = null, live = null, retention = null, app = null, samples = null, req = 0, tables = {};
const iso = d => d.toISOString().slice(0, 10);
const today = () => new Date().toLocaleDateString("en-CA", {timeZone: ZONE});
const plus = (day, n) => iso(new Date(Date.parse(day + "T00:00Z") + n * DAY));
function dates() {
  const t = today();
  if (state.range === "today") return [t, t];
  if (state.range === "yesterday") return [plus(t, -1), plus(t, -1)];
  if (state.range === "custom" && state.from && state.to) return state.from <= state.to ? [state.from, state.to] : [state.to, state.from];
  return [plus(t, 1 - (+state.range || 30)), t];
}
const span = () => { const [a, b] = dates(); return Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1; };
const units = () => { const n = span(); return n === 1 ? ["hour"] : n <= 14 ? ["day", "hour"] : n <= 92 ? ["day", "week"] : ["week", "day"]; };
const unit = () => units().includes(state.unit) ? state.unit : units()[0];
function save() {
  const q = new URLSearchParams({tab: state.tab, range: state.range});
  if (state.range === "custom") { q.set("from", state.from); q.set("to", state.to); }
  if (state.unit) q.set("unit", state.unit);
  for (const k in state.filters) q.set("f." + k, state.filters[k]);
  history.replaceState(null, "", location.pathname + location.search + "#" + q);
}
(function restore() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (TABS[q.get("tab")]) state.tab = q.get("tab");
  if (RANGES[q.get("range")]) state.range = q.get("range");
  for (const k of ["from", "to"]) if (/^\d{4}-\d\d-\d\d$/.test(q.get(k) || "")) state[k] = q.get(k);
  state.unit = q.get("unit") || "";
  q.forEach((v, k) => { if (k.startsWith("f.") && DIMS[k.slice(2)]) state.filters[k.slice(2)] = v; });
})();

/* ---------- formatting ---------- */
const secs = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`; };
const pct = v => `${v && v < .1 ? (v * 100).toFixed(1) : Math.round(v * 100)}%`;
const one = v => v.toFixed(1);
const load = ms => ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
function delta(cur, prev, lower) {
  if (!report || !report.has_prev || prev == null) return "";
  if (!prev) return cur ? '<span class="delta mute">Up from 0</span>' : '<span class="delta mute">No change</span>';
  const d = Math.round((cur - prev) / prev * 100);
  if (!d) return '<span class="delta mute">No change</span>';
  return `<span class="delta ${d > 0 !== !!lower ? "up" : "down"}">${d > 0 ? "▲" : "▼"} ${num(Math.abs(d))}%</span>`;
}
const hour = h => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
function when(t, long) {
  const d = new Date(t + ":00Z"), o = {timeZone: "UTC", month: "short", day: "numeric"};
  if (report.unit === "hour" && report.from === report.to) return hour(d.getUTCHours());
  if (long && report.unit === "hour") return `${d.toLocaleDateString("en-US", o)}, ${hour(d.getUTCHours())}`;
  if (long && report.unit === "day") o.weekday = "short";
  return (long && report.unit === "week" ? "Week of " : "") + d.toLocaleDateString("en-US", o);
}
const clock = t => new Date(t).toLocaleString("en-US", {timeZone: ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
function ago(t) {
  const s = Math.max(0, (Date.now() - new Date(t)) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
}
const did = (e, p, d) => ({page_view: () => `Viewed ${pageName(p)}`, share: () => "Shared the site", app_click: () => d ? `Clicked to sign up for "${d}"` : "Opened the volunteer app", org_application: () => "Applied as a nonprofit",
  shift_published: () => "Published a shift", click: () => `Clicked "${d}"`, rage: () => `Clicked "${d}" over and over`, outbound: () => `Left for ${d}`, filter: () => `Filtered by ${d}`, search: () => `Searched: ${d.toLowerCase()}`, error: () => `Hit an error: ${d}`}[e] || (() => e))();

/* ---------- the numbers behind each headline metric ---------- */
// Series arrays are [visitors, visits, views, stayed, engaged_ms, converted, new].
const METRICS = {
  visitors: {l: "Visitors", k: x => x.visitors, s: a => a[0], f: num},
  visits: {l: "Visits", k: x => x.visits, s: a => a[1], f: num},
  views: {l: "Page views", k: x => x.views, s: a => a[2], f: num},
  fresh: {l: "New visitors", k: x => x.new, s: a => a[6], f: num},
  depth: {l: "Pages per visit", k: x => div(x.views, x.visits), s: a => div(a[2], a[1]), f: one},
  time: {l: "Average time", k: x => div(x.engaged_ms, x.visits), s: a => div(a[4], a[1]), f: secs, time: 1},
  bounce: {l: "Bounce rate", k: x => x.visits ? 1 - x.stayed / x.visits : 0, s: a => a[1] ? 1 - a[3] / a[1] : 0, f: pct, pct: 1, lower: 1},
  conv: {l: "Conversion rate", k: x => div(x.converted, x.visits), s: a => div(a[5], a[1]), f: pct, pct: 1}
};
const ZERO = {visitors: 0, new: 0, visits: 0, views: 0, stayed: 0, engaged_ms: 0, converted: 0, goals: 0};
const cur = () => report.now || ZERO, prev = () => report.before || ZERO;

/* ---------- building blocks ---------- */
const card = (title, body, sub, right) => `<section class="card"><div class="head"><h2>${title}</h2>${right || ""}</div>${sub ? `<p class="mute">${sub}</p>` : ""}${body}</section>`;
const none = t => `<p class="mute" style="margin-top:12px">${t}</p>`;
const tile = (l, v, x) => `<div class="card"><span class="mute">${l}</span><b>${v}</b>${x || ""}</div>`;
const pick = (dim, raw, text) => dim ? `<button class="pick" data-dim="${dim}" data-val="${esc(raw)}" title="Show only this">${esc(text)}</button>` : esc(text);
const filterable = (dim, r) => dim && !(dim === "source" && r.name === "Direct or unknown") ? dim : "";

/* Full table: sortable, with a CSV button. cols: [label, value(row), format(value,row), {hs: hide on phones, raw}] */
function table(id, title, sub, rows, cols, o = {}) {
  tables[id] = {title, rows, cols, dim: o.dim, first: o.first || "Name"};
  if (!rows.length) return card(title, none(o.empty || "Nothing in this period yet."), sub);
  const s = sorts[id] || {c: 0, d: -1}, val = cols[s.c][1];
  const list = [...rows].sort((a, b) => (val(a) - val(b)) * s.d), max = Math.max(1e-9, ...rows.map(cols[0][1]));
  return card(title, `<table><tr><th>${o.first || "Name"}</th>${cols.map((c, i) => `<th class="${c[3] && c[3].hs ? "hs" : ""}" ${s.c === i ? `aria-sort="${s.d < 0 ? "descending" : "ascending"}"` : ""}><button data-sort="${id}" data-col="${i}">${c[0]}${s.c === i ? (s.d < 0 ? " ↓" : " ↑") : ""}</button></th>`).join("")}</tr>${
    list.map(r => `<tr><td>${pick(filterable(o.dim, r), r.name, o.dim ? nameOf(o.dim, r.name) : r.name)}<i class="meter" style="width:${cols[0][1](r) / max * 100}%"></i></td>${cols.map(c => `<td class="${c[3] && c[3].hs ? "hs" : ""}">${c[2](c[1](r), r)}</td>`).join("")}</tr>`).join("")}</table>`, sub, `<button class="csv" data-csv="${id}">CSV</button>`);
}
const change = lower => ["Change", r => div((r.visits ?? r.views ?? r.n) - r.prev, r.prev || 1), (v, r) => delta(r.visits ?? r.views ?? r.n, r.prev, lower).replace("No change", "0%").replace("Up from 0", "New") || '<span class="mute">–</span>'];
function dimTable(dim, title, sub, empty) {
  const cols = [["Visits", r => r.visits, num], ["Visitors", r => r.visitors, num, {hs: 1}], ["Bounce", r => div(r.bounced, r.visits), pct, {hs: 1}], ["Time", r => div(r.engaged_ms, r.visits), secs, {hs: 1}], ["Converted", r => div(r.converted, r.visits), pct]];
  if (report.has_prev) cols.push(change());
  return table("d-" + dim, title, sub, report.dims[dim] || [], cols, {dim, first: DIMS[dim], empty});
}
/* Short list: name, count, share, bar */
function list(rows, o = {}) {
  if (!rows || !rows.length) return none(o.empty || "Nothing in this period yet.");
  const v = r => r.visits ?? r.n ?? r.views, max = Math.max(1, ...rows.map(v)), total = o.total === 0 ? 0 : o.total || rows.reduce((a, r) => a + v(r), 0);
  return rows.slice(0, o.max || 6).map(r => `<div class="item"><div><span>${pick(filterable(o.dim, r), r.name, o.dim ? nameOf(o.dim, r.name) : r.name)}</span><span class="nw"><b>${num(v(r))}</b>${total ? ` <span class="mute">${pct(v(r) / total)}</span>` : ""}</span></div><i class="meter" style="width:${v(r) / max * 100}%"></i></div>`).join("");
}
const more = tab => `<button class="csv" data-tab="${tab}">See more</button>`;
const buckets = (labels, values, word) => { const t = values.reduce((a, b) => a + b, 0); return t ? list(labels.map((name, i) => ({name, n: values[i]})), {total: t, max: 9}) : none(`No ${word} in this period yet.`); };
const heat = v => v ? `background:color-mix(in oklab,var(--a) ${Math.round(14 + v * 86)}%,var(--card))` : "";

/* Line chart with previous period, hover, touch and arrow keys */
function scale(max, kind) {
  if (kind === "pct") { const top = [.1, .25, .5, 1].find(t => t >= max) || 1; return {step: top / (top === .1 ? 2 : top === .25 ? 5 : 4), top}; }
  if (kind === "time") { const s = [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600].map(x => x * 1e3).find(x => x * 4 >= max) || 7.2e6; return {step: s, top: s * Math.max(1, Math.ceil(max / s))}; }
  const raw = Math.max(max, 4) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw && Number.isInteger(k)) || Math.ceil(raw);
  return {step, top: step * Math.ceil(Math.max(max, 4) / step)};
}
function chart(id, o) { // o: {cur:[], prev:[], slots, axis(i), tip(i), fmt, kind, label}
  const box = $(id); if (!box) return;
  const W = Math.max(280, box.clientWidth), H = W < 500 ? 210 : 260, fmtTick = o.kind ? v => v ? o.fmt(v) : "0" : num, L = o.kind === "time" ? 58 : 44, R = 12, T = 12, B = 26, slots = o.slots;
  const {step, top} = scale(Math.max(0, ...o.cur, ...o.prev), o.kind);
  const x = i => L + i * (W - L - R) / Math.max(1, slots - 1), y = v => T + (H - T - B) * (1 - v / top), pts = a => a.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" aria-hidden="true">`;
  for (let v = 0; v <= top * 1.001; v += step) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fmtTick(v)}</text>`;
  const n = Math.min(slots, W < 500 ? 4 : 7);
  for (let k = 0; k < n; k++) { const i = Math.round(k * (slots - 1) / Math.max(1, n - 1)); s += `<text x="${x(i)}" y="${H - 6}" text-anchor="${n === 1 || k === 0 ? "start" : k === n - 1 ? "end" : "middle"}">${o.axis(i)}</text>`; }
  if (o.prev.length) s += `<polyline points="${pts(o.prev)}" fill="none" stroke="var(--prev)" stroke-width="2" stroke-dasharray="5 4"/>`;
  const e = o.cur.length - 1;
  s += `<polygon points="${x(0)},${y(0)} ${pts(o.cur)} ${x(e)},${y(0)}" fill="var(--wash)"/><polyline points="${pts(o.cur)}" fill="none" stroke="var(--a)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  s += `<line class="x" y1="${T}" y2="${H - B}" stroke="var(--mute)" visibility="hidden"/><circle r="5" fill="var(--a)" stroke="var(--card)" stroke-width="2"/></svg><div class="tip" role="status" hidden></div>`;
  box.innerHTML = s; box.tabIndex = 0; box.setAttribute("role", "group"); box.setAttribute("aria-label", `${o.label} chart. Use the left and right arrow keys to read each point.`);
  const line = box.querySelector(".x"), dot = box.querySelector("circle"), tip = box.querySelector(".tip");
  const put = i => { const on = i <= e; dot.setAttribute("visibility", on ? "visible" : "hidden"); if (on) { dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(o.cur[i])); } };
  let at = e; put(e);
  const show = i => {
    at = Math.max(0, Math.min(slots - 1, i)); put(at);
    line.setAttribute("x1", x(at)); line.setAttribute("x2", x(at)); line.setAttribute("visibility", "visible");
    tip.hidden = false; tip.innerHTML = o.tip(at);
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, x(at) + (x(at) > W / 2 ? -tip.offsetWidth - 12 : 12))) + "px";
  };
  const hide = () => { tip.hidden = true; line.setAttribute("visibility", "hidden"); put(e); };
  box.onpointermove = box.onpointerdown = ev => { const r = box.getBoundingClientRect(); show(Math.round((ev.clientX - r.left - L) / (W - L - R) * (slots - 1))); };
  box.onpointerleave = ev => { if (ev.pointerType === "mouse") hide(); };
  box.onblur = hide;
  box.onkeydown = ev => { if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") { ev.preventDefault(); show(at + (ev.key === "ArrowLeft" ? -1 : 1)); } };
}
function columns(id, values, label, axis) {
  const box = $(id); if (!box) return;
  const W = Math.max(260, box.clientWidth), H = 130, B = 22, T = 14, max = Math.max(1, ...values), w = W / values.length;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(values.map((v, i) => label(i, v)).join(", "))}">${values.map((v, i) => {
    const h = v / max * (H - B - T), bw = Math.min(24, w - 2), x0 = i * w + (w - bw) / 2, r = Math.min(4, h, bw / 2), y1 = H - B, y0 = y1 - h;
    return `<g data-i="${i}">${v ? `<path fill="var(--a)" d="M${x0},${y1}V${y0 + r}Q${x0},${y0} ${x0 + r},${y0}H${x0 + bw - r}Q${x0 + bw},${y0} ${x0 + bw},${y0 + r}V${y1}Z"/>` : ""}<rect x="${i * w}" width="${w}" height="${H - B}" fill="transparent"/></g>`;
  }).join("")}<line x2="${W}" y1="${H - B + .5}" y2="${H - B + .5}" stroke="var(--line)"/>${axis.map(([i, t], k) => `<text x="${k === axis.length - 1 ? W : k ? i * w + w / 2 : 0}" y="${H - 5}" text-anchor="${k === axis.length - 1 ? "end" : k ? "middle" : "start"}">${t}</text>`).join("")}</svg><div class="tip" role="status" hidden></div>`;
  const tip = box.querySelector(".tip");
  box.onpointermove = box.onpointerdown = e => { const g = e.target.closest("g"); if (!g) return; const i = +g.dataset.i; tip.hidden = false; tip.textContent = label(i, values[i]); tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, i * w - tip.offsetWidth / 2)) + "px"; };
  box.onpointerleave = () => { tip.hidden = true; };
}

/* ---------- plain-language findings ---------- */
function insights() {
  const n = cur(), p = prev(), out = [], d = report.dims, conv = div(n.converted, n.visits);
  if (n.visits < 20) return [n.visits ? `Only ${plural(n.visits, "visit")} in this period. That's too few to call anything a pattern, so treat every percentage here as a rough hint until you have at least 20.` : "No visits in this period, so there's nothing to analyze yet."];
  if (report.has_prev && p.visitors >= 10) {
    const c = Math.round((n.visitors - p.visitors) / p.visitors * 100);
    if (Math.abs(c) >= 10) {
      const moved = (d.source || []).filter(r => Math.sign(r.visits - r.prev) === Math.sign(c)).sort((a, b) => Math.abs(b.visits - b.prev) - Math.abs(a.visits - a.prev))[0];
      out.push(`Visitors are <b>${c > 0 ? "up" : "down"} ${Math.abs(c)}%</b>${moved ? `. The biggest change came from ${esc(moved.name)} (${num(moved.prev)} to ${num(moved.visits)} visits)` : ""}.`);
    } else out.push(`Visitors are about level with the previous period (${num(p.visitors)} to ${num(n.visitors)}).`);
  }
  const f = report.funnel;
  if (f[0]) { const a = f[1] / f[0], b = div(f[2], f[1]); out.push(a <= b || !f[1] ? `The biggest leak is early: <b>${pct(1 - a)}</b> of visits never reach Opportunities.` : `The biggest leak is at sign-up: <b>${pct(1 - b)}</b> of visits that see Opportunities never click through to the app.`); }
  const best = (d.source || []).filter(r => r.visits >= 20 && conv && r.converted / r.visits >= conv * 1.3).sort((a, b) => b.converted / b.visits - a.converted / a.visits)[0];
  if (best) out.push(`<b>${esc(best.name)}</b> brings your best visitors: ${pct(best.converted / best.visits)} complete a goal, against ${pct(conv)} overall.`);
  const dev = Object.fromEntries((d.device || []).map(r => [r.name, r])), ph = dev.Phone, co = dev.Computer;
  if (ph && co && ph.visits >= 20 && co.visits >= 20) { const g = ph.bounced / ph.visits - co.bounced / co.visits; if (Math.abs(g) >= .1) out.push(`${g > 0 ? "Phone" : "Computer"} visitors leave more: <b>${pct(g > 0 ? ph.bounced / ph.visits : co.bounced / co.visits)}</b> bounce, against ${pct(g > 0 ? co.bounced / co.visits : ph.bounced / ph.visits)} on ${g > 0 ? "computers" : "phones"}.`); }
  const lcp = report.speed.lcp;
  if (lcp && lcp.n >= 10 && lcp.p75 > 2500) out.push(`The site is slow to appear: main content takes up to <b>${load(lcp.p75)}</b> for three out of four visits. Under 2.5s is considered good.`);
  if (n.visits >= 50 && report.heat.length) { const h = [...report.heat].sort((a, b) => b[2] - a[2])[0]; out.push(`Your busiest time is <b>${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][h[0]]} around ${hour(h[1])}</b>. That's the best time to post.`); }
  const lost = ((report.details.search || []).find(r => r.name === "Found nothing") || {n: 0}).n, all = (report.details.search || []).reduce((a, r) => a + r.n, 0);
  if (all >= 10 && lost / all >= .25) out.push(`<b>${pct(lost / all)}</b> of searches find nothing. People want opportunities you don't list.`);
  return out;
}

/* ---------- tabs ---------- */
const compared = () => report.has_prev ? "" : report.first_visit ? `Comparisons start once there's a full earlier period to compare with. Tracking began ${clock(report.first_visit)}.` : "";
const VIEWS = {
  overview() {
    const n = cur(), p = prev(), m = METRICS[state.metric];
    return `<section class="card"><div class="kpis" role="group" aria-label="Choose what the chart shows">${Object.entries(METRICS).map(([k, x]) => `<button data-metric="${k}" aria-pressed="${k === state.metric}"><span class="mute">${x.l}</span><b>${x.f(x.k(n))}</b>${delta(x.k(n), x.k(p), x.lower)}</button>`).join("")}</div>
      <div class="head"><h2>${m.l} by ${report.unit}</h2><button class="csv" data-csv="series">CSV</button></div>
      <div class="legend mute"><span><i></i>${state.range === "custom" ? "Selected dates" : RANGES[state.range]}</span>${report.has_prev ? `<span><i class="p"></i>Period before</span>` : ""}</div><div class="plot" id="main"></div>
      <details><summary>Show as a table</summary><div class="scroll"><table class="plain"><tr><th>When</th>${Object.values(METRICS).map(x => `<th>${x.l}</th>`).join("")}</tr>${report.series.slice(0, report.filled).reverse().map(r => `<tr><td>${when(r.t, true)}</td>${Object.values(METRICS).map(x => `<td>${x.f(x.s(r.c))}</td>`).join("")}</tr>`).join("")}</table></div></details>
      ${compared() ? `<p class="mute">${compared()}</p>` : ""}</section>
      ${card("What stands out", `<ul class="notes">${insights().map(t => `<li>${t}</li>`).join("")}</ul>`)}
      <div class="two">${card("Where visits come from", list(report.dims.channel, {dim: "channel"}), "", more("traffic"))}
      ${card("Top pages", list(report.pages, {dim: "page"}), "Page views", more("pages"))}
      ${card("Goals", list(report.goals.map(g => ({name: g.name, n: g.n})).filter(g => g.n), {dim: "goal", total: 0, empty: "No goals completed in this period yet."}), "How many times each happened", more("goals"))}
      ${card("Devices", list(report.dims.device, {dim: "device"}), "Visits", more("audience"))}</div>`;
  },
  live() {
    if (!live) return card("Live", none("Loading..."));
    const t = live.today, d = live.dims;
    return `<div class="two"><section class="card"><p class="mute">On the site right now</p><div class="big">${num(live.active)}</div><p class="mute">Seen in the last 5 minutes. Updates every 15 seconds.</p></section>
      <div class="tiles" style="align-content:start">${tile("Visitors today", num(t.visitors))}${tile("Visits today", num(t.visits))}${tile("Page views today", num(t.views))}${tile("Goals today", num(t.goals))}</div></div>
      ${card("People on the site, minute by minute", '<div class="plot" id="minutes" style="margin-top:8px"></div>', "Last 30 minutes")}
      <div class="two"><div class="stack">${card("What they're looking at", list(d.page && d.page.map(r => ({...r, name: pageName(r.name)})), {empty: "Nobody on the site right now."}))}${card("Where they came from", list(d.source, {empty: "Nobody on the site right now."}))}${card("Countries", list(d.country && d.country.map(r => ({...r, name: nameOf("country", r.name)})), {empty: "Nobody on the site right now."}))}</div>
      ${card("Latest activity", live.feed.length ? `<ul class="feed">${live.feed.map(r => `<li><span>${esc(did(r.e, r.p, r.d))}<br><span class="mute">${esc([r.new ? "New visitor" : "Returning visitor", r.device, r.source && "from " + r.source, r.country && nameOf("country", r.country)].filter(Boolean).join(", "))}</span></span><time>${ago(r.at)}</time></li>`).join("")}</ul>` : none("Nothing recorded yet."))}</div>`;
  },
  traffic() {
    return `${dimTable("channel", "Channels", "Tap any row to see only those visits across every report.")}${dimTable("source", "Sources", "The specific site or app. \"Shared link\" means your Share button. \"Direct or unknown\" means typed in, bookmarked, or the app they came from didn't say.")}
      <div class="two">${dimTable("landing", "First page they see", "")}${dimTable("campaign", "Campaigns", "Visits from links you tagged below", "No tagged links used yet. Make one below.")}</div>
      ${dimTable("referrer", "Referring sites", "Exact web addresses that sent people here", "No other sites have sent visitors in this period.")}
      ${card("Make a trackable link", `<div class="fields"><label class="field"><span>Where you'll post it</span><select id="lSrc"><option>Instagram<option>TikTok<option>Snapchat<option>Email<option>Flyer or poster<option>School newsletter<option>Google Classroom<option>Discord</select></label>
        <label class="field"><span>Name for this push</span><input id="lCam" placeholder="spring drive" maxlength="40"></label><div class="field"><span>&nbsp;</span><button class="btn main" id="mkLink" style="width:100%">Copy link</button></div></div><code id="lOut" hidden></code>`, "Without tags, visits from flyers, texts and most apps all show up as \"Direct or unknown\". Use a different link for each place so you can see which one worked.")}`;
  },
  pages() {
    const cols = [["Views", r => r.views, num], ["Visitors", r => r.visitors, num, {hs: 1}], ["Time", r => r.avg_ms, secs, {hs: 1}], ["Scrolled", r => r.scroll / 100, pct, {hs: 1}], ["Started here", r => r.entrances, num, {hs: 1}], ["Left from", r => div(r.exits, r.views), pct]];
    if (report.has_prev) cols.push(change());
    const D = report.details, step = p => esc(pageName(p));
    return `${table("pages", "Pages", "\"Time\" counts only when the tab is open and in use. \"Scrolled\" is how far down people get on average. \"Left from\" is how often it was the last page.", report.pages, cols, {dim: "page", first: "Page"})}
      <div class="two">${card("Common paths", report.paths.length ? list(report.paths.map(r => ({name: JSON.parse(r.path).map(pageName).join(" → "), n: r.n})), {total: cur().visits, max: 8}) : none("No visits in this period yet."), "The first pages people go through, in order")}
      ${card("Where they go next", report.moves.length ? list(report.moves.map(r => ({name: `${pageName(r.from)} → ${pageName(r.to)}`, n: r.n})), {total: 0, max: 8}) : none("Nobody has moved between pages in this period yet."), "Page-to-page moves")}
      ${card("Pages per visit", buckets(["1 page", "2 pages", "3 to 5 pages", "6 or more"], report.depth || [0, 0, 0, 0], "visits"))}
      ${card("Time per visit", buckets(["Under 10 seconds", "10 to 59 seconds", "1 to 3 minutes", "Over 3 minutes"], report.length || [0, 0, 0, 0], "visits"))}</div>
      ${table("clicks", "Buttons people press", "", D.click || [], [["Clicks", r => r.n, num], ["Visits", r => r.visits, num]].concat(report.has_prev ? [change()] : []), {first: "Button", empty: "No button clicks in this period yet."})}
      <div class="two">${card("Categories people pick", list(D.filter, {empty: "Nobody has filtered opportunities in this period yet."}), "From the filter on Opportunities")}
      ${card("Searches", list(D.search, {empty: "Nobody has searched in this period yet."}), "Whether searches find anything. What people type is never recorded.")}
      ${card("Frustrated clicks", list(D.rage, {total: 0, empty: "None. Nobody is hammering on a button that doesn't respond."}), "Buttons clicked 4 or more times in a row")}
      ${card("Links out", list(D.outbound, {total: 0, empty: "Nobody has left through a link in this period."}), "Other sites people leave for")}</div>`;
  },
  audience() {
    const d = report.dims, t = Object.fromEntries((d.type || []).map(r => [r.name, r])), grid = {}, max = Math.max(1, ...report.heat.map(h => h[2]));
    report.heat.forEach(h => { grid[h[0] + "-" + h[1]] = h[2]; });
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], many = (d.site || []).length > 1;
    return `${table("d-type", "New and returning visitors", "", d.type || [], [["Visits", r => r.visits, num], ["Pages per visit", r => div(r.views, r.visits), one, {hs: 1}], ["Time", r => div(r.engaged_ms, r.visits), secs], ["Bounce", r => div(r.bounced, r.visits), pct, {hs: 1}], ["Converted", r => div(r.converted, r.visits), pct]].concat(report.has_prev ? [change()] : []), {dim: "type", first: "Visitor"})}
      ${card("When people visit", `<div class="heat" role="img" aria-label="Visits by day and hour. The full numbers are in the CSV.">${names.map((nm, i) => `<span>${nm}</span>${Array.from({length: 24}, (_, h) => { const v = grid[i + "-" + h] || 0; return `<i style="${heat(v / max)}" title="${nm} ${hour(h)}: ${plural(v, "visit")}" data-tip="${nm} ${hour(h)}: ${plural(v, "visit")}"></i>`; }).join("")}`).join("")}<span></span>${Array.from({length: 24}, (_, h) => `<span>${h % 6 ? "" : hour(h)}</span>`).join("")}</div><p class="mute" id="heatTip" style="margin-top:8px">Stronger color means more visits. Tap a square for the count.</p>`, "US Central time", '<button class="csv" data-csv="heat">CSV</button>')}
      <div class="two">${card("Countries", list(d.country, {dim: "country", max: 10, empty: "No country recorded in this period yet."}))}${card("Time zones", list(d.tz, {dim: "tz", max: 10}), "A rough guide to region")}</div>
      ${dimTable("device", "Devices", "")}
      <div class="two">${card("Browsers", list(d.browser, {dim: "browser", max: 10}), "\"In-app\" means they opened the link inside that app")}${card("Systems", list(d.os, {dim: "os", max: 10}))}
      ${card("Screen sizes", list(d.screen, {dim: "screen"}))}${card("Languages", list(d.lang, {dim: "lang", max: 8}))}
      ${card("Visits per person", buckets(["1 visit", "2 visits", "3 to 5 visits", "6 or more"], report.frequency || [0, 0, 0, 0], "visitors"), "Within the selected dates")}${many ? card("Sites", list(d.site, {dim: "site"})) : ""}</div>`;
  },
  retention() {
    const r = retention; if (!r) return card("Retention", none("Loading..."));
    const weeks = Math.max(1, ...r.cohorts.map(c => c.cells.length));
    return `<div class="tiles">${tile("Active today", num(r.dau))}${tile("Active this week", num(r.wau), '<span class="mute">Last 7 days</span>')}${tile("Active this month", num(r.mau), '<span class="mute">Last 30 days</span>')}${tile("Ever came back", r.all ? pct(r.returned / r.all) : "0%", `<span class="mute">${num(r.returned)} of ${plural(r.all, "visitor")}, on another day</span>`)}</div>
      ${card("Weekly active visitors", '<div class="plot" id="wau" style="margin-top:8px"></div>', "Different people seen in the 7 days up to each date")}
      ${card("Do people come back?", r.cohorts.length ? `<div style="overflow-x:auto"><table class="cohort"><tr><th>First visit</th><th>People</th>${Array.from({length: weeks - 1}, (_, k) => `<th>Week ${k + 1}</th>`).join("")}</tr>${r.cohorts.map(c => `<tr><td>${new Date(c.week + "T00:00Z").toLocaleDateString("en-US", {timeZone: "UTC", month: "short", day: "numeric"})}</td><td>${num(c.cells[0])}</td>${c.cells.slice(1).map(v => { const q = div(v, c.cells[0]); return `<td><span style="background:color-mix(in oklab,var(--a) ${Math.round(q * 60)}%,var(--card))" title="${plural(v, "person").replace("persons", "people")}">${pct(q)}</span></td>`; }).join("")}</tr>`).join("")}</table></div>` : none("No visitors yet."), "Each row is everyone who first visited that week. Each column is the share who returned that many weeks later. Someone who clears their browser or switches devices counts as new, so real return rates are a bit higher.")}`;
  },
  goals() {
    const n = cur(), f = report.funnel, steps = [["Visited the site", f[0]], ["Viewed opportunities", f[1]], ["Clicked through to the app", f[2]]];
    return `<div class="tiles">${tile("Conversion rate", pct(div(n.converted, n.visits)), delta(div(n.converted, n.visits), div(prev().converted, prev().visits)))}${tile("Visits with a goal", num(n.converted), delta(n.converted, prev().converted))}${tile("Goals completed", num(n.goals), delta(n.goals, prev().goals))}</div>
      ${card("From visit to volunteer", f[0] ? steps.map(([l, v], i) => `<div class="item"><div><span>${l}</span><span class="nw"><b>${num(v)}</b> <span class="mute">${pct(v / f[0])}</span></span></div><i class="meter" style="width:${v / f[0] * 100}%"></i>${i < 2 ? `<p class="mute" style="margin-top:4px">${num(v - steps[i + 1][1])} stopped here (${pct(div(v - steps[i + 1][1], v))})</p>` : ""}</div>`).join("") : none("No visits in this period yet."), "Where people drop off")}
      ${table("goals", "Goals", "", report.goals.map(g => ({...g})), [["Times", r => r.n, num], ["Visits", r => r.visits, num, {hs: 1}], ["Rate", r => div(r.visits, n.visits), pct]].concat(report.has_prev ? [["Change", r => div(r.n - r.prev, r.prev || 1), (v, r) => delta(r.n, r.prev).replace("No change", "0%").replace("Up from 0", "New") || "–"]] : []), {dim: "goal", first: "Goal"})}
      ${table("goalsrc", "Which sources lead to goals", "", (report.dims.source || []).filter(r => r.visits), [["Converted", r => r.converted, num], ["Visits", r => r.visits, num], ["Rate", r => div(r.converted, r.visits), pct]], {dim: "source", first: "Source"})}
      ${table("opps", "Opportunities people try to sign up for", "", report.details.app_click || [], [["Clicks", r => r.n, num], ["Visits", r => r.visits, num]].concat(report.has_prev ? [change()] : []), {first: "Opportunity", empty: "No sign-up clicks in this period yet."})}`;
  },
  speed() {
    const S = report.speed, info = {lcp: ["Main content appears", "The biggest thing on screen has loaded", 2500, 4000], inp: ["Responds to taps", "Slowest reaction to a tap or key press", 200, 500], cls: ["Layout jumps", "How much things move while loading", 100, 250], fcp: ["First thing appears", "Something other than a blank page", 1800, 3000], ttfb: ["Server responds", "The first byte arrives", 800, 1800], load: ["Fully loaded", "Everything has finished", 3000, 6000]};
    const show = (k, v) => v == null ? "–" : k === "cls" ? (v / 1000).toFixed(2) : load(v), rate = (k, v) => v <= info[k][2] ? ["good", "✓ Good"] : v <= info[k][3] ? ["ok", "● Needs work"] : ["poor", "▲ Poor"];
    const errs = report.details.error || [];
    return `${Object.keys(S).length ? `<div class="two">${Object.keys(info).filter(k => S[k]).map(k => { const s = S[k], [c, l] = rate(k, s.p75), ok = s.n - s.good - s.poor; return card(info[k][0], `<div style="display:flex;gap:12px;align-items:baseline;margin-top:6px"><b style="font-size:26px">${show(k, s.p75)}</b><span class="rate ${c}">${l}</span></div><div class="seg" role="img" aria-label="${num(s.good)} good, ${num(ok)} needs work, ${num(s.poor)} poor">${[[s.good, "--a"], [ok, "--mid"], [s.poor, "--down"]].map(([v, col]) => v ? `<i style="flex:${v};background:var(${col})"></i>` : "").join("")}</div><p class="mute">${pct(s.good / s.n)} good, ${pct(ok / s.n)} needs work, ${pct(s.poor / s.n)} poor</p><p class="mute">Phones ${show(k, s.phone)}, computers ${show(k, s.computer)}, from ${plural(s.n, "visit")}</p>`, info[k][1]); }).join("")}</div><p class="mute">Each number is the 75th percentile: three out of four visits were at least this fast. The limits for "good" follow Google's Core Web Vitals, except "Fully loaded", where 3 seconds is just a rule of thumb. Safari doesn't report all of these.</p>` : card("Speed", none("No speed measurements in this period yet."))}
      ${table("errors", "Errors visitors hit", "", errs, [["Times", r => r.n, num], ["Visits", r => r.visits, num], ["Last seen", r => Date.parse(r.last), (v, r) => ago(r.last)]], {first: "Error", empty: "No errors in this period."})}`;
  },
  visits() {
    return card("Latest visits", report.log.length ? report.log.map(v => `<div class="visit"><details><summary><span><b>${v.new ? "New visitor" : "Returning visitor"}</b>${v.goals ? `<span class="tag">${plural(v.goals, "goal")}</span>` : ""}<br><span class="mute">${esc([v.source ? "From " + v.source : "Direct or unknown", v.device, v.browser, v.country && nameOf("country", v.country)].filter(Boolean).join(", "))}</span></span><span class="nw" style="text-align:right">${clock(v.at)}<br><span class="mute">${plural(v.views, "page")}, ${secs(v.engaged_ms)}</span></span></summary>
      <ol class="steps">${v.steps.map(s => `<li><time>${s[0] < 1 ? "Start" : "+" + secs(s[0] * 1000)}</time><span>${esc(did(s[1], s[2], s[3]))}${s[1] === "page_view" && s[4] ? ` <span class="mute">${secs(s[4])}</span>` : ""}</span></li>`).join("")}</ol>${demo ? "" : `<p style="margin-bottom:12px"><button class="linkish mute" data-hide="${esc(v.visitor)}">Don't count this visitor</button></p>`}</details></div>`).join("") : none("No visits in this period yet."), `The ${report.log.length === 40 ? "40 most recent visits" : "visits"} that match your dates and filters. Tap one to see what they did. Visitors are random IDs, so you can't tell who someone is.${report.hidden ? ` ${plural(report.hidden, "visit")} from browsers you chose not to count ${report.hidden === 1 ? "is" : "are"} left out.` : ""}`);
  },
  app() {
    const a = app; if (!a) return card("Volunteer app", none(app === null ? "Loading..." : "No volunteer app data found."));
    return `<div class="tiles">${tile("Accounts", num(a.accounts), `<span class="mute">${num(a.new30)} new in 30 days</span>`)}${tile("Signed in, 7 days", num(a.active7))}${tile("Signed in, 30 days", num(a.active30))}${tile("Approved hours", num(a.hours))}${tile("Listings", num(a.listings))}${tile("Nonprofits joined", num(a.nonprofits))}${tile("Open shifts", num(a.shifts))}</div>
      ${card("New accounts by week", '<div class="plot" id="signups" style="margin-top:8px"></div>', "Last 12 weeks")}${card("Listings by category", list(a.categories, {max: 20}))}
      <p class="mute">Straight from the app's database. Demo organizations and example.com test accounts are left out. This counts accounts and content; page visits inside the app need the tracking code from Settings.</p>`;
  },
  settings() {
    let mine = false; try { mine = localStorage.getItem("s1t_ignore") === "1"; } catch (e) {}
    const base = location.origin + location.pathname.replace(/[^/]*$/, "");
    return `${demo ? "" : card("Your own visits", `<label class="check"><input type="checkbox" id="ignore" ${mine ? "checked" : ""}> Don't count visits from this browser</label><p class="mute">Also leaves out the ones it already made. Do this on every phone and computer you use. Nothing is deleted, and unticking brings them back.</p>`)}
      ${card("Track another site", `<code id="snippet">${esc(`<script src="${base}sumar1tan-config.js"></script>\n<script src="${base}sumar1tan-track.js" data-auto></script>`)}</code><div class="acts"><button class="btn" id="copySnippet">Copy code</button></div>`, "Paste these two lines before </body> on any other Sumar1tan site, such as the volunteer app. Its visits then show up here, with a Sites filter to separate them.".replace("</body>", "&lt;/body&gt;"))}
      ${card("What the numbers mean", `<ul class="notes"><li><b>Visitor:</b> one browser. A phone and a laptop count as two, and clearing the browser starts over.</li><li><b>Visit:</b> one sitting. It ends after 30 minutes of doing nothing.</li><li><b>Bounce:</b> a visit with one page, under 10 seconds, and no goal.</li><li><b>Average time:</b> only counts while the tab is open and someone is using it.</li><li><b>Conversion:</b> a visit where someone opened the volunteer app, shared the site, applied as a nonprofit or published a shift.</li><li><b>Change:</b> compared with the same length of time just before.</li></ul>`)}
      ${card("What gets recorded", `<ul class="notes"><li>A random ID per browser, pages viewed, time, scroll depth, button clicks, speed and errors.</li><li>Country, device, browser, language, screen size and time zone.</li><li>Never recorded: names, emails, IP addresses, or what people type.</li></ul><p class="mute" style="margin-top:10px">Someone using a tracking blocker isn't counted at all, so real traffic is a bit higher than this.</p>`)}
      ${demo ? "" : `<div class="acts"><button class="btn" id="out">Sign out</button></div>`}`;
  }
};
function after() {
  if (state.tab === "overview") {
    const m = METRICS[state.metric], a = report.series, c = a.slice(0, report.filled).map(r => m.s(r.c)), p = report.has_prev ? a.map(r => m.s(r.p)) : [];
    chart("main", {cur: c, prev: p, slots: report.slots, fmt: m.f, kind: m.pct ? "pct" : m.time ? "time" : "", label: m.l, axis: i => when(a[i].t),
      tip: i => `${when(a[i].t, true)}${i < c.length ? `<br><b>${m.f(c[i])}</b> ${m.l.toLowerCase()}` : ""}${p.length ? `<br><span class="mute">${m.f(p[i])} on ${when(a[i].pt, false)}</span>`.replace(/ on (\d+ [AP]M)/, " the day before") : ""}`});
  }
  if (state.tab === "live" && live) columns("minutes", live.minutes, (i, v) => `${29 - i ? 29 - i + " min ago" : "Now"}: ${plural(v, "visitor")}`, [[0, "30 min ago"], [15, "15"], [29, "Now"]]);
  if (state.tab === "retention" && retention) { const a = retention.active, nice = i => new Date(a[i][0] + "T00:00Z").toLocaleDateString("en-US", {timeZone: "UTC", month: "short", day: "numeric"});
    chart("wau", {cur: a.map(r => r[2]), prev: [], slots: a.length, fmt: num, label: "Weekly active visitors", axis: nice, tip: i => `${nice(i)}<br><b>${num(a[i][2])}</b> in 7 days<br><span class="mute">${num(a[i][1])} that day, ${num(a[i][3])} in 30 days</span>`}); }
  if (state.tab === "app" && app) { const nice = i => new Date(app.signups[i][0] + "T00:00Z").toLocaleDateString("en-US", {timeZone: "UTC", month: "short", day: "numeric"}); columns("signups", app.signups.map(r => r[1]), (i, v) => `Week of ${nice(i)}: ${v}`, [[0, nice(0)], [6, nice(6)], [11, nice(11)]]); }
}
function controls() {
  $("tabs").innerHTML = Object.entries(TABS).map(([k, l]) => `<button data-tab="${k}" ${k === state.tab ? 'aria-current="page"' : ""}>${l}</button>`).join("");
  const on = $("tabs").querySelector("[aria-current]"), nav = $("tabs"); nav.scrollLeft = on.offsetLeft - nav.clientWidth / 2 + on.offsetWidth / 2;
  const c = $("controls"); c.hidden = NO_RANGE.includes(state.tab); if (c.hidden) return;
  const u = units(), [a, b] = dates();
  c.innerHTML = `<select id="range" aria-label="Dates">${Object.entries(RANGES).filter(([k]) => !demo || k !== "custom").map(([k, l]) => `<option value="${k}" ${k === state.range ? "selected" : ""}>${l}</option>`).join("")}</select>
    ${state.range === "custom" ? `<input type="date" id="from" aria-label="From" value="${a}" max="${today()}"><input type="date" id="to" aria-label="To" value="${b}" max="${today()}">` : ""}
    ${u.length > 1 && state.tab === "overview" && !demo ? `<select id="unit" aria-label="Group by">${u.map(k => `<option value="${k}" ${k === unit() ? "selected" : ""}>By ${k}</option>`).join("")}</select>` : ""}
    ${Object.entries(state.filters).map(([k, v]) => `<button class="chip" data-clear="${k}" aria-label="Remove filter ${DIMS[k]}: ${esc(nameOf(k, v))}">${DIMS[k]}: ${esc(nameOf(k, v))} ✕</button>`).join("")}`;
}
function paint() {
  tables = {}; $("app").hidden = false; $("login").hidden = true;
  controls(); $("view").innerHTML = report || NO_RANGE.includes(state.tab) ? VIEWS[state.tab]() : card("Loading", none("Getting your numbers...")); after();
  $("live").hidden = !live; if (live) { $("live").className = "live" + (live.active ? " on" : ""); $("liveText").textContent = `${num(live.active)} active now`; }
}

/* ---------- loading ---------- */
function note(html) { $("note").hidden = !html; $("note").innerHTML = html || ""; }
function shiftDates(o, days, ms) { // sample data only: slide it so it ends today
  if (Array.isArray(o)) return o.map(x => shiftDates(x, days, ms));
  if (o && typeof o === "object") return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shiftDates(v, days, ms)]));
  if (typeof o !== "string") return o;
  if (/^\d{4}-\d\d-\d\d$/.test(o)) return plus(o, days);
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(o)) return plus(o.slice(0, 10), days) + o.slice(10);
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(o)) return new Date(Date.parse(o) + ms).toISOString();
  return o;
}
async function rpc(name, args) {
  const {data, error} = await sb.rpc("analytics_" + name, args);
  if (error) throw error;
  return data;
}
async function refresh(what = "all") {
  if (demo) {
    note('<b>Sample data.</b> Every number here is made up to show what the reports look like. <button id="leave">See your real numbers</button>');
    if (!samples) { samples = await (await fetch("dashboard-sample.json?v=3")).json(); samples = shiftDates(samples, Math.round((Date.parse(today()) - Date.parse(samples.day)) / DAY), Date.now() - Date.parse(samples.made)); }
    report = samples.reports[state.range] || samples.reports["30"]; live = samples.live; retention = samples.retention; app = samples.app; return paint();
  }
  if (!sb) return note(API && KEY ? "Couldn't load the Supabase library. Check your connection and reload." : "Not connected. Add the project URL and publishable key to <b>sumar1tan-config.js</b>.");
  const mine = ++req, {data: {session}} = await sb.auth.getSession();
  if (!session) { note(""); $("login").hidden = false; $("app").hidden = $("live").hidden = true; return; }
  if (what === "all") $("view").classList.add("busy");
  try {
    const [a, b] = dates(), jobs = [rpc("live").then(d => { live = d; })];
    if (what === "all" && !NO_RANGE.includes(state.tab)) jobs.push(rpc("report", {p_from: a, p_to: b, p_unit: unit(), p_filters: state.filters}).then(d => { if (mine === req) report = d; }));
    if (what === "all" && state.tab === "retention") jobs.push(rpc("retention").then(d => { retention = d; }));
    if (what === "all" && state.tab === "app") jobs.push(rpc("app").then(d => { app = d || false; }));
    await Promise.all(jobs);
    if (mine !== req) return;
    note(report && !report.first_visit ? 'Connected, but no visits recorded yet. <a href="Sumar1tan-Website.html" target="_blank">Open your site</a>, then come back.' : "");
    // Don't redraw a page someone is reading just because the live count moved.
    if (what === "all" || state.tab === "live") paint(); else { $("live").className = "live" + (live.active ? " on" : ""); $("liveText").textContent = `${num(live.active)} active now`; }
  } catch (error) {
    if (mine !== req) return;
    const m = error.message || "";
    if (m.includes("NOT_ADMIN")) { $("app").hidden = true; note(`<b>${esc(session.user.email)}</b> isn't a Sumar1tan admin. <button id="sw">Sign in with another account</button>`); }
    else note(`Couldn't load the numbers: ${esc(m || "no connection")}.${report ? " Showing the last ones that loaded." : ""}`);
  } finally { $("view").classList.remove("busy"); }
}
const go = () => { save(); refresh(); };

/* ---------- actions ---------- */
function download(name, rows) {
  const cell = v => /[",\n]/.test(v = String(v ?? "")) ? `"${v.replace(/"/g, '""')}"` : /^[=+\-@]/.test(v) && isNaN(v) ? "'" + v : v;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(",")).join("\n")], {type: "text/csv"}));
  a.download = `sumar1tan ${name} ${dates().join(" to ")}.csv`.toLowerCase().replace(/ /g, "-"); a.click();
}
function csv(id) {
  if (id === "series") return download("daily numbers", [["when", ...Object.values(METRICS).map(m => m.l)], ...report.series.slice(0, report.filled).map(r => [r.t.replace("T", " "), ...Object.values(METRICS).map(m => +m.s(r.c).toFixed(4))])]);
  if (id === "heat") return download("visits by hour", [["day", "hour", "visits"], ...report.heat.map(h => [["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][h[0]], hour(h[1]), h[2]])]);
  const t = tables[id]; download(t.title, [[t.first, ...t.cols.map(c => c[0])], ...t.rows.map(r => [t.dim ? nameOf(t.dim, r.name) : r.name, ...t.cols.map(c => +c[1](r).toFixed(4))])]);
}
async function copy(text, el, ok) { try { await navigator.clipboard.writeText(text); el.textContent = ok; setTimeout(() => { el.textContent = el.dataset.t; }, 2000); } catch (e) { el.textContent = "Couldn't copy. Select it by hand."; } }
document.addEventListener("click", async e => {
  const b = e.target.closest("button"), d = b && b.dataset;
  const sq = e.target.closest("[data-tip]"); if (sq) $("heatTip").textContent = sq.dataset.tip;
  if (!b) return;
  if (d.tab) { state.tab = d.tab; scrollTo(0, 0); if (!demo && !NO_RANGE.includes(d.tab) && report) paint(); return go(); }
  if (d.metric) { state.metric = d.metric; return paint(); }
  if (d.sort) { const s = sorts[d.sort] || {c: 0, d: -1}; sorts[d.sort] = {c: +d.col, d: s.c === +d.col ? -s.d : -1}; return paint(); }
  if (d.csv) return csv(d.csv);
  if (d.clear) { delete state.filters[d.clear]; return go(); }
  if (d.dim) { if (demo) return note('Filters only work on your real numbers. <button id="leave">See your real numbers</button>'); state.filters[d.dim] = d.val; return go(); }
  if (d.hide) { b.disabled = true; await rpc("exclude", {p_visitor: d.hide, p_on: true}); return refresh(); }
  if (b.id === "leave") location.href = location.pathname;
  if (b.id === "sw" || b.id === "out") { await sb.auth.signOut(); location.reload(); }
  if (b.id === "copySnippet") { b.dataset.t = "Copy code"; copy($("snippet").textContent, b, "Copied"); }
  if (b.id === "mkLink") {
    const name = $("lCam").value.trim(), where = $("lSrc").value; if (!name) return $("lCam").focus();
    const med = where === "Email" || where === "School newsletter" ? "email" : where === "Flyer or poster" ? "flyer" : where === "Google Classroom" ? "school" : "social";
    const link = location.origin + location.pathname.replace(/[^/]*$/, "") + "Sumar1tan-Website.html?" + new URLSearchParams({utm_source: where, utm_medium: med, utm_campaign: name});
    $("lOut").hidden = false; $("lOut").textContent = link; b.dataset.t = "Copy link"; copy(link, b, "Copied");
  }
});
document.addEventListener("change", async e => {
  const t = e.target;
  if (t.id === "range") { if (t.value === "custom") [state.from, state.to] = dates(); state.range = t.value; state.unit = ""; go(); }
  if (t.id === "unit") { state.unit = t.value; go(); }
  if (t.id === "from" || t.id === "to") { if (t.value) { state[t.id] = t.value; go(); } }
  if (t.id === "ignore") {
    let id; try { localStorage.setItem("s1t_ignore", t.checked ? "1" : "0"); id = localStorage.getItem("s1t_vid"); } catch (x) {}
    if (id) await rpc("exclude", {p_visitor: id, p_on: t.checked});
  }
});
document.addEventListener("pointerover", e => { const s = e.target.closest && e.target.closest("[data-tip]"); if (s && $("heatTip")) $("heatTip").textContent = s.dataset.tip; });
$("login").onsubmit = async e => {
  e.preventDefault(); $("err").textContent = "";
  const {error} = await sb.auth.signInWithPassword({email: $("email").value.trim(), password: $("pw").value});
  if (error) $("err").textContent = error.message === "Invalid login credentials" ? "Wrong email or password." : error.message; else { $("pw").value = ""; refresh(); }
};
let rz, wide = innerWidth; addEventListener("resize", () => { if (innerWidth === wide) return; wide = innerWidth; clearTimeout(rz); rz = setTimeout(() => { if (!$("app").hidden) after(); }, 150); });
refresh();
// Coming back to the tab after a while brings the numbers up to date.
let left = 0; document.addEventListener("visibilitychange", () => { if (document.hidden) left = Date.now(); else if (!demo && left && Date.now() - left > 60000 && !$("app").hidden) refresh(); });
if (!demo) { setInterval(() => { if (!document.hidden && !$("app").hidden) refresh("live"); }, 15000); }
