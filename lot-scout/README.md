# Lot Scout

An auction opportunity scanner for Heritage sports-card sales. It reads a whole sale,
flags lots trading below market, and tells you the most you can bid on each and still
clear your target margin after the buyer's premium and your resale costs.

Built for a dealer's workflow: the scraping happens in **your** logged-in browser, the
AI/price-comp work happens **server-side** with your API key hidden, and the terminal
that ranks everything is a static site.

```
┌─ collector.user.js ─┐     ┌─ public/ (static terminal) ─┐     ┌─ netlify/functions/score.js ─┐
│ runs in your browser│ →   │ load lots, screen, rank,    │ →  │ Claude + web search,          │
│ sweeps the sale →   │JSON │ orchestrate scoring, export │POST│ returns FMV comps per lot     │
│ JSON                │     │                             │    │ (ANTHROPIC_API_KEY env var)   │
└─────────────────────┘     └─────────────────────────────┘    └───────────────────────────────┘
```

## Why this split

Heritage paginates by session/cookie, so a server-side "fetch page 1..N" sweep silently
re-fetches the same page. A userscript running on the HA domain has your session and
same-origin rights, so it just follows the real **Next** button through the whole sale —
reliable, no CORS, no bot hammering their servers. The price comps need web search and an
API key, which belong server-side. The terminal is static so it deploys anywhere.

## Repo layout

```
public/
  index.html        terminal UI
  app.js            load lots, local screen, scoring orchestration, ranking, CSV
  styles.css
  data/sample.json  demo sale so the terminal works before you wire up the collector
netlify/functions/
  score.js          POST /api/score → Claude (web search) → FMV comps; key stays here
collector.user.js   Tampermonkey script: sweeps a Heritage sale into JSON
netlify.toml  package.json  .env.example  .gitignore
```

## Setup

### 1. Repo + deploy
```bash
git init && git add . && git commit -m "Lot Scout"
# push to GitHub, then in Netlify: "Add new site → Import from GitHub" and pick the repo.
```
Netlify auto-detects `netlify.toml` (publish `public/`, functions in `netlify/functions/`).

### 2. API key (server-side only)
In **Netlify → Site settings → Environment variables**, add:
```
ANTHROPIC_API_KEY = sk-ant-...
```
Never commit the key. Locally, copy `.env.example` → `.env` and run `netlify dev`.

### 3. Collector userscript
Install Tampermonkey (or Violentmonkey), then add `collector.user.js` as a new script.
It runs on `sports.ha.com` search/gallery pages.

## Using it

1. Open the Heritage sale in **Gallery** view, logged in.
2. The collector panel appears bottom-right → **Start sweep**. It harvests each page and
   follows Next automatically (~1.6s between pages). When it finishes, hit **Copy**.
3. In the terminal, paste the JSON → **Load lots**.
4. Set your numbers (premium, shipping, resale fee, target margin — saved on your device).
5. **Select under-floor** (or tick specific lots) → **Find opportunity buys**.
6. Sort by Verdict/Margin, then **Copy results (CSV)** for Sheets.

The ◆ flag is the free local screen (bid ≤ Heritage's estimate floor). The real read is
the comp pass: **Est. FMV** is the going sold price, **Max bid** is your ceiling for the
target margin, **Read** shows the gauge (your all-in vs the market band) and the comp it
found, and **Verdict** is BUY / WATCH / PASS / OVER.

## Costs

Each comp check is one Claude call with web search — a few cents of tokens plus
Anthropic's web-search fee (about $10 per 1,000 searches). Score a filtered shortlist,
not all 10,000 lots. The function caps at 3 lots per request and the terminal runs a few
in parallel, so a 50-lot shortlist is a couple of minutes and well under a dollar.

## Notes & limits

- **Sanity-check FMV against the lot photos before bidding.** Centering, qualifiers, and
  condition notes move real money; a title string can't see them. Treat every number as a
  starting point, not gospel.
- **Buyer's premium** defaults to Heritage Sports' 20% (min $14/lot). Confirm the current
  rate in the sale's Terms & Conditions and adjust the knob if it changes.
- **Terms of service:** the collector runs in your own authenticated session for your own
  bidding research. Keep the cadence gentle (the built-in delay does this) and don't
  republish Heritage's data. If they change their page markup, the collector's lot-parsing
  or Next-link detection may need a small selector tweak — that's the nature of scraping a
  third-party site you don't control.
- **Model:** set `LOT_SCOUT_MODEL` to override the default (`claude-sonnet-4-6`).

## Adapting to other auction houses

The terminal and scorer are generic — they just need an array of `{lot, title, est, bid, url}`.
Point a new collector at any auction site (or feed lots from any source) and the comp/rank
pipeline works the same.
