// ==UserScript==
// @name         Lot Scout — Heritage collector
// @namespace    watfo.lotscout
// @version      1.0
// @description  Harvest every lot across a Heritage sports sale (your session, real Next button) into JSON for Lot Scout.
// @match        https://sports.ha.com/c/search/results.zx*
// @match        https://*.ha.com/c/search/results.zx*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

/*
  How it works
  ------------
  Runs on Heritage search/gallery result pages. Because it runs IN your logged-in
  browser, it sees the same lots and current bids you do, with no CORS or
  pagination guesswork. Click "Start sweep" and it harvests the current page,
  then follows the real "Next" link, accumulating lots in sessionStorage across
  page loads. On the last page it stops and lets you copy/download the full JSON,
  which you paste into the Lot Scout terminal.

  Be a good citizen: it waits ~1.6s between pages. This is for your own bidding
  research on sales you participate in — keep the cadence gentle.
*/

(function () {
  "use strict";

  const KEY = "lotscout_sweep";
  const DELAY_MS = 1600;

  // ---- parse lots from the current page's text + links ----
  function parsePage() {
    const text = document.body.innerText;
    const lots = [];
    const re = /Lot:\s*([0-9]{3,7})/g;
    let m;
    const marks = [];
    while ((m = re.exec(text))) marks.push({ lot: m[1], at: m.index });

    // map lot -> itm url from anchors
    const urlByLot = {};
    document.querySelectorAll('a[href*="/a/"]').forEach((a) => {
      const mm = a.href.match(/-(\d{3,7})\.s/);
      if (mm) urlByLot[mm[1]] = a.href.split("?")[0];
    });

    for (let i = 0; i < marks.length; i++) {
      const lot = marks[i].lot;
      const start = i > 0 ? marks[i - 1].at : 0;
      const fwd = text.slice(marks[i].at, marks[i].at + 400);
      const back = text.slice(start, marks[i].at);
      const est = (fwd.match(/Guide Value or Estimate:\s*\$([0-9,]+)/i) || [])[1];
      const bid = (fwd.match(/Current Bid:\s*\$([0-9,]+)/i) || [])[1];
      if (!bid) continue;
      // title = last non-empty line before "Auction"/"Lot:" in the back window
      const lines = back.split("\n").map((s) => s.trim()).filter(Boolean);
      let title = "";
      for (let j = lines.length - 1; j >= 0; j--) {
        if (/Auction\s+\d+|Lot:|Guide Value|Current Bid|Track Item|Bid Now/.test(lines[j])) continue;
        title = lines[j];
        break;
      }
      title = title.replace(/\.$/, "").trim() || ("Lot " + lot);
      lots.push({
        lot,
        title,
        est: est ? Number(est.replace(/,/g, "")) : null,
        bid: Number(bid.replace(/,/g, "")),
        url: urlByLot[lot] || location.href,
      });
    }
    return lots;
  }

  function findNext() {
    // prefer an explicit Next control
    const cands = [...document.querySelectorAll("a")];
    let next = cands.find((a) => /^\s*(next|next\s*page|›|»)\s*$/i.test(a.textContent) && a.href);
    if (next) return next.href;
    // fall back: a link whose page param is current+1
    const cur = (location.href.match(/[?&]page=([0-9]+)/) || [])[1];
    if (cur) {
      const want = String(Number(cur) + 1);
      next = cands.find((a) => new RegExp("[?&]page=" + want + "(~|&|$)").test(a.href));
      if (next) return next.href;
    }
    return null;
  }

  function load() { try { return JSON.parse(sessionStorage.getItem(KEY)) || null; } catch { return null; } }
  function save(s) { sessionStorage.setItem(KEY, JSON.stringify(s)); }

  // ---- floating control panel ----
  const panel = document.createElement("div");
  panel.style.cssText =
    "position:fixed;z-index:999999;right:14px;bottom:14px;width:230px;background:#161b24;color:#e7eaef;" +
    "border:1px solid #2a3140;border-radius:10px;font:12px/1.4 system-ui,sans-serif;padding:12px;box-shadow:0 6px 24px rgba(0,0,0,.4)";
  panel.innerHTML = `
    <div style="font-weight:700;letter-spacing:.3px;margin-bottom:8px">Lot Scout · collector</div>
    <div id="ls-stat" style="color:#8c97a7;margin-bottom:8px">idle</div>
    <button id="ls-start" style="width:100%;margin-bottom:6px;background:#c9a24a;border:0;color:#1a1408;font-weight:700;padding:7px;border-radius:7px;cursor:pointer">Start sweep</button>
    <button id="ls-stop"  style="width:100%;margin-bottom:6px;background:#1b212c;border:1px solid #2a3140;color:#e7eaef;padding:6px;border-radius:7px;cursor:pointer">Stop</button>
    <button id="ls-copy"  style="width:48%;background:#1b212c;border:1px solid #2a3140;color:#e7eaef;padding:6px;border-radius:7px;cursor:pointer">Copy</button>
    <button id="ls-dl"    style="width:48%;float:right;background:#1b212c;border:1px solid #2a3140;color:#e7eaef;padding:6px;border-radius:7px;cursor:pointer">Download</button>
    <button id="ls-reset" style="width:100%;margin-top:6px;background:transparent;border:0;color:#5f6a7a;padding:4px;cursor:pointer;font-size:11px">reset</button>`;
  document.body.appendChild(panel);
  const stat = panel.querySelector("#ls-stat");

  const saleNo = (location.href.match(/auction_name=(\d+)/) || [])[1] || "sale";

  function refresh() {
    const s = load();
    const n = s ? Object.keys(s.lots).length : 0;
    stat.textContent = `${n} lots${s && s.running ? " · sweeping…" : ""}`;
  }
  refresh();

  function harvestAndMaybeAdvance() {
    let s = load() || { sale: saleNo, lots: {}, running: false, visited: [] };
    parsePage().forEach((l) => { s.lots[l.lot] = l; });
    s.visited.push(location.href.replace(/&ic4=[^&]*/, ""));
    save(s);
    refresh();
    if (!s.running) return;
    const next = findNext();
    if (next && !s.visited.includes(next.replace(/&ic4=[^&]*/, ""))) {
      stat.textContent = `${Object.keys(s.lots).length} lots · next page…`;
      setTimeout(() => (location.href = next), DELAY_MS);
    } else {
      s.running = false; save(s);
      stat.textContent = `done · ${Object.keys(s.lots).length} lots — Copy or Download`;
    }
  }

  function asJSON() {
    const s = load();
    if (!s) return "[]";
    return JSON.stringify(Object.values(s.lots), null, 0);
  }

  panel.querySelector("#ls-start").onclick = () => {
    let s = load() || { sale: saleNo, lots: {}, visited: [] };
    s.running = true; save(s);
    harvestAndMaybeAdvance();
  };
  panel.querySelector("#ls-stop").onclick = () => {
    let s = load(); if (s) { s.running = false; save(s); refresh(); stat.textContent += " · stopped"; }
  };
  panel.querySelector("#ls-copy").onclick = async () => {
    await navigator.clipboard.writeText(asJSON());
    stat.textContent = "copied JSON to clipboard";
  };
  panel.querySelector("#ls-dl").onclick = () => {
    const blob = new Blob([asJSON()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `lotscout-${saleNo}.json`;
    a.click();
  };
  panel.querySelector("#ls-reset").onclick = () => { sessionStorage.removeItem(KEY); refresh(); stat.textContent = "reset"; };

  // if a sweep is in progress, this page load is part of it — continue automatically
  const cur = load();
  if (cur && cur.running) setTimeout(harvestAndMaybeAdvance, 600);
})();
