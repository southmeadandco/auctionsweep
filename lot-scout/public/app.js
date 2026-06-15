// public/app.js
const $ = (id) => document.getElementById(id);
const money = (n) => (n == null || isNaN(n) ? "—" : "$" + Math.round(n).toLocaleString());
const SALE_RE = /a\/(\d+)-/;
let LOTS = [];
let sortKey = "lot", sortDir = 1;

// ---- persisted knobs ----
const KNOBS = ["bp", "minfee", "shipin", "sellfee", "target", "conc"];
function loadKnobs() {
  try {
    const s = JSON.parse(localStorage.getItem("lotscout_knobs") || "{}");
    KNOBS.forEach((k) => { if (s[k] != null) $(k).value = s[k]; });
  } catch {}
}
function saveKnobs() {
  const s = {}; KNOBS.forEach((k) => (s[k] = $(k).value));
  localStorage.setItem("lotscout_knobs", JSON.stringify(s));
}
KNOBS.forEach((k) => $(k) && $(k).addEventListener("change", () => { saveKnobs(); recompute(); render(); }));

function cfg() {
  return {
    bp: parseFloat($("bp").value) / 100 || 0,
    minfee: parseFloat($("minfee").value) || 0,
    shipin: parseFloat($("shipin").value) || 0,
    sellfee: parseFloat($("sellfee").value) / 100 || 0,
    target: parseFloat($("target").value) / 100 || 0,
    conc: Math.max(1, Math.min(6, parseInt($("conc").value) || 3)),
  };
}
function allIn(bid) { const c = cfg(); return bid + Math.max(bid * c.bp, c.minfee) + c.shipin; }
function maxBid(fmv) {
  const c = cfg();
  const net = fmv * (1 - c.sellfee);
  const ceiling = net / (1 + c.target);
  return Math.max(0, (ceiling - c.shipin) / (1 + c.bp));
}

// ---- enrich a raw {lot,title,est,bid,url} record ----
function enrich(r) {
  const title = (r.title || ("Lot " + r.lot)).replace(/\.$/, "").trim();
  let type = "single";
  if (/Complete Set|Near Set|Partial Set|Set Pair|Set \(/.test(title)) type = "set";
  else if (/Collection|\bLot\b|Pair|\(Total:|Graded Collection/.test(title)) type = "lot";
  if (/Wax Box|Unopened|Display Box/.test(title)) type = "sealed";
  const year = (title.match(/\b(19\d{2}|20\d{2})\b/) || [])[1] || "";
  const grader = (title.match(/PSA\/DNA|PSA|SGC|BGS|BVG|CGC|Beckett/i) || [""])[0].toUpperCase();
  const gm = title.match(/(Gem Mint|Pristine|Mint|NM-MT\+?|NM\/MT|NM|EX-MT|EX\/NM|EX|VG\/EX\+?|VG|Good|Poor|Authentic)\s*([0-9]+(?:\.5)?)?/i);
  const grade = gm ? (gm[1] + (gm[2] ? " " + gm[2] : "")).trim() : "";
  const est = r.est != null ? +r.est : null;
  const bid = +r.bid;
  return {
    lot: String(r.lot), title, year, grader, grade, type, est, bid,
    url: r.url || "#", allin: allIn(bid), ratio: est ? bid / est : null,
    fmv: null, fmvLow: null, fmvHigh: null, conf: null, comp: null, note: null,
    maxbid: null, margin: null, verdict: null, verdictRank: 9,
    scoring: false, scored: false, selected: false, error: null,
  };
}
function recompute() {
  LOTS.forEach((r) => {
    r.allin = allIn(r.bid);
    r.ratio = r.est ? r.bid / r.est : null;
    if (r.fmv != null) applyMargin(r);
  });
}
function applyMargin(r) {
  const c = cfg();
  r.maxbid = maxBid(r.fmv);
  r.margin = (r.fmv * (1 - c.sellfee) - r.allin) / r.allin;
  if (r.allin <= r.fmvLow && r.margin >= c.target) { r.verdict = "BUY"; r.verdictRank = 0; }
  else if (r.allin <= r.fmv) { r.verdict = "WATCH"; r.verdictRank = 1; }
  else if (r.allin <= r.fmvHigh) { r.verdict = "PASS"; r.verdictRank = 2; }
  else { r.verdict = "OVER"; r.verdictRank = 3; }
}

// ---- load ----
function loadFromText(t) {
  let arr;
  try { arr = JSON.parse(t); } catch { status("That isn't valid JSON — paste the array the collector copied."); return; }
  if (!Array.isArray(arr)) { status("Expected a JSON array of lots."); return; }
  LOTS = arr.filter((r) => r && r.lot != null && r.bid != null).map(enrich);
  sortKey = "lot"; sortDir = 1; render();
  status(`Loaded ${LOTS.length} lots. ◆ marks bids at/under floor — start there, then run live comps.`);
}
async function loadSample() {
  try {
    const res = await fetch("data/sample.json");
    const arr = await res.json();
    $("src").value = JSON.stringify(arr);
    loadFromText($("src").value);
  } catch { status("Couldn't load sample.json."); }
}

// ---- scoring (server-side, orchestrated client-side) ----
async function scoreLots(queue) {
  const c = cfg();
  const today = new Date().toISOString().slice(0, 10);
  let i = 0, done = 0, fail = 0;
  const total = queue.length;

  async function worker() {
    while (i < queue.length) {
      const r = queue[i++];
      r.scoring = true; r.error = null; render();
      status(`Pulling comps ${done + 1}/${total} · lot ${r.lot} — ${r.title.slice(0, 46)}…`);
      try {
        const res = await fetch("/api/score", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ lots: [{ lot: r.lot, title: r.title, grade: r.grade, grader: r.grader, type: r.type }], date: today }),
        });
        const data = await res.json();
        const o = (data.results || [])[0];
        if (!o || o.error) throw new Error(o ? o.error : "no result");
        r.fmv = o.fmv; r.fmvLow = o.low; r.fmvHigh = o.high; r.conf = o.confidence; r.comp = o.comp; r.note = o.note;
        applyMargin(r); r.scored = true;
      } catch (e) { r.error = String(e.message || e); fail++; }
      r.scoring = false; done++; render();
    }
  }
  await Promise.all(Array.from({ length: c.conc }, worker));
  sortKey = "verdictRank"; sortDir = 1; render();
  const buys = LOTS.filter((r) => r.verdict === "BUY").length;
  status(`Done. ${done} scored${fail ? `, ${fail} failed` : ""} · ${buys} flagged BUY. Sorted best-first.`);
}
async function runScoring() {
  let queue = LOTS.filter((r) => r.selected && !r.scored);
  if (!queue.length) queue = LOTS.filter((r) => r.est && r.bid <= r.est && !r.scored);
  if (!queue.length) { status("Nothing to score — select some lots, or use “Select under-floor”."); return; }
  $("scoreBtn").disabled = true;
  await scoreLots(queue);
  $("scoreBtn").disabled = false;
}

// ---- render ----
const esc = (s) => (s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const vClass = (v) => (v === "BUY" ? "v-buy" : v === "WATCH" ? "v-watch" : v === "PASS" ? "v-pass" : "v-over");
const fmtPct = (x) => (x == null || isNaN(x) ? "—" : (x >= 0 ? "+" : "") + Math.round(x * 100) + "%");
function gauge(r) {
  if (r.fmv == null) return "";
  const hi = Math.max(r.fmvHigh || r.fmv, r.allin) * 1.08;
  const px = (v) => Math.max(0, Math.min(100, (v / hi) * 100));
  const lo = px(r.fmvLow || r.fmv * 0.85), hp = px(r.fmvHigh || r.fmv * 1.1), pt = px(r.fmv), cost = px(r.allin);
  return `<div class="gauge"><div class="track">
    <div class="band" style="left:${lo}%;width:${Math.max(1, hp - lo)}%"></div>
    <div class="point" style="left:${pt}%"></div><div class="cost" style="left:${cost}%"></div>
  </div><div class="lbl"><span>all-in ${money(r.allin)}</span><span>fmv ${money(r.fmv)}</span></div></div>`;
}
function render() {
  const f = $("filter").value;
  let rows = LOTS.slice();
  if (f === "single") rows = rows.filter((r) => r.type === "single");
  else if (f === "set") rows = rows.filter((r) => r.type === "set");
  else if (f === "lot") rows = rows.filter((r) => r.type === "lot" || r.type === "sealed");
  else if (f === "under") rows = rows.filter((r) => r.est && r.bid <= r.est);
  else if (f === "scored") rows = rows.filter((r) => r.scored);
  rows.sort((a, b) => {
    let A = a[sortKey], B = b[sortKey];
    if (A == null) A = sortDir > 0 ? Infinity : -Infinity;
    if (B == null) B = sortDir > 0 ? Infinity : -Infinity;
    return typeof A === "string" ? A.localeCompare(B) * sortDir : (A - B) * sortDir;
  });
  const tb = $("tbody");
  if (!rows.length) { tb.innerHTML = `<tr><td colspan="14" class="empty">No lots match this filter.</td></tr>`; updateCounts(); return; }
  tb.innerHTML = rows.map((r) => {
    const under = r.est && r.bid <= r.est;
    const v = r.scoring ? `<span class="spin"></span>`
      : r.verdict ? `<span class="${vClass(r.verdict)}">${r.verdict}</span>`
      : r.error ? `<span class="v-pass" title="${esc(r.error)}">err</span>` : `<span style="color:var(--faint)">—</span>`;
    const read = r.fmv != null
      ? gauge(r) + `<div class="reason">${esc(r.note || "")}${r.comp ? `<span class="comp">${esc(r.comp)}</span>` : ""}${r.conf ? `<span class="conf">confidence: ${esc(r.conf)}</span>` : ""}</div>`
      : r.error ? `<div class="reason">couldn't pull comps — check manually</div>` : "";
    return `<tr>
      <td><input type="checkbox" class="chk rowchk" data-lot="${r.lot}" ${r.selected ? "checked" : ""}></td>
      <td class="num"><a href="${r.url}" target="_blank" rel="noopener">${r.lot}</a></td>
      <td class="num" style="color:var(--muted)">${r.year || ""}</td>
      <td class="desc"><div class="t">${esc(r.title)} ${under ? '<span class="flag-under" title="bid at/under floor">◆</span>' : ""}</div>
        <div class="meta">${r.grader ? r.grader + " · " : ""}<span class="pill">${r.type}</span></div></td>
      <td style="color:var(--muted)">${esc(r.grade || "raw")}</td>
      <td class="num" style="color:var(--muted)">${money(r.est)}</td>
      <td class="num">${money(r.bid)}</td>
      <td class="num" style="color:var(--muted)">${money(r.allin)}</td>
      <td class="num" style="color:${under ? "var(--gold)" : "var(--muted)"}">${r.ratio ? r.ratio.toFixed(2) : "—"}</td>
      <td class="num">${r.fmv != null ? money(r.fmv) : "—"}</td>
      <td class="num" style="color:var(--gold)">${r.maxbid != null ? money(r.maxbid) : "—"}</td>
      <td class="num ${r.margin > 0 ? "v-buy" : r.margin != null ? "v-pass" : ""}">${r.margin != null ? fmtPct(r.margin) : "—"}</td>
      <td>${read}</td><td>${v}</td></tr>`;
  }).join("");
  tb.querySelectorAll(".rowchk").forEach((c) => c.addEventListener("change", (e) => {
    const r = LOTS.find((x) => x.lot === e.target.dataset.lot); if (r) { r.selected = e.target.checked; updateCounts(); }
  }));
  updateCounts();
}
function updateCounts() {
  $("count").textContent = LOTS.length ? `${LOTS.length} lots · ${LOTS.filter((r) => r.est && r.bid <= r.est).length} under floor` : "no lots";
  $("selCount").textContent = LOTS.filter((r) => r.selected).length + " selected";
}
function status(s) { $("status").textContent = s; }

// ---- export ----
function exportCSV() {
  const scored = LOTS.filter((r) => r.scored || r.selected);
  const src = scored.length ? scored : LOTS;
  const head = ["lot","year","title","grader","grade","type","est_floor","current_bid","all_in","est_fmv","fmv_low","fmv_high","max_bid","proj_margin_pct","verdict","confidence","comp","note","url"];
  const lines = [head.join(",")].concat(src.map((r) => [
    r.lot, r.year, `"${(r.title || "").replace(/"/g, '""')}"`, r.grader, r.grade, r.type,
    r.est, r.bid, Math.round(r.allin), r.fmv != null ? Math.round(r.fmv) : "",
    r.fmvLow != null ? Math.round(r.fmvLow) : "", r.fmvHigh != null ? Math.round(r.fmvHigh) : "",
    r.maxbid != null ? Math.round(r.maxbid) : "", r.margin != null ? Math.round(r.margin * 100) : "",
    r.verdict || "", r.conf || "", `"${(r.comp || "").replace(/"/g, '""')}"`, `"${(r.note || "").replace(/"/g, '""')}"`, r.url,
  ].join(","))).join("\n");
  navigator.clipboard.writeText(lines).then(() => status("Results copied as CSV — paste into Sheets."), () => status("Clipboard blocked by browser."));
}

// ---- wire up ----
$("parseBtn").onclick = () => { const t = $("src").value.trim(); if (!t) { status("Paste collector JSON, or click Load sample."); return; } loadFromText(t); };
$("loadSample").onclick = loadSample;
$("clearBtn").onclick = () => { $("src").value = ""; LOTS = []; render(); status(""); };
$("scoreBtn").onclick = runScoring;
$("exportBtn").onclick = exportCSV;
$("filter").onchange = render;
$("selUnder").onclick = () => { LOTS.forEach((r) => (r.selected = !!(r.est && r.bid <= r.est))); render(); };
$("selNone").onclick = () => { LOTS.forEach((r) => (r.selected = false)); render(); };
$("selAll").onchange = (e) => { LOTS.forEach((r) => (r.selected = e.target.checked)); render(); };
document.querySelectorAll("th[data-k]").forEach((th) => th.addEventListener("click", () => {
  const k = th.dataset.k; if (sortKey === k) sortDir *= -1; else { sortKey = k; sortDir = (k === "margin" || k === "ratio") ? -1 : 1; } render();
}));
loadKnobs();
status("Load the sample to see it work, or paste collector JSON.");
