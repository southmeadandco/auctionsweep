// netlify/functions/score.js
// Server-side comp scorer. Receives a small batch of lots, asks Claude (with web
// search) for a fair-market resale read on each, returns structured comps.
// The API key lives only here, in the ANTHROPIC_API_KEY env var — never on the client.

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = process.env.LOT_SCOUT_MODEL || "claude-sonnet-4-6";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function systemPrompt(today) {
  return `You are a sports-card trading-desk analyst pricing lots for a dealer's buy decisions.
Use web search to find RECENT (last ~12 months, most weight on last 90 days) actual SOLD prices for the EXACT card/set/lot, matched to the EXACT grade and grading company.
Strong comp sources: eBay sold/completed, Heritage prices realized, Fanatics Collect sales history, PSA APR, 130point, Card Ladder, Goldin.
Rules:
- A PSA 10 is not a PSA 9 is not an SGC 9. Match the slab grade precisely; grade drives value more than anything.
- "fmv" is the realistic resale price the dealer could expect to NET at sale (the going sold price), not asking prices and not the auction estimate.
- For sets, partial sets, near sets and raw group lots: value the aggregate conservatively, widen the band, lower confidence.
- Autographs/relics: factor the authenticator and any serial numbering.
- If you genuinely cannot find comps, set confidence "low" and give your best bracket.
Today is ${today}.
Respond with ONLY a JSON object, no prose, no markdown fences:
{"fmv":<number USD>,"low":<number>,"high":<number>,"confidence":"high|medium|low","comp":"<short phrase citing the strongest evidence, e.g. '4 eBay solds Apr-Jun $440-505'>","note":"<one-sentence read>"}`;
}

async function scoreOne(lot, today) {
  const user = `Lot ${lot.lot}: ${lot.title}
Grade: ${lot.grade || "raw/ungraded"} ${lot.grader || ""}
Type: ${lot.type || "single"}
What is its current fair-market resale value?`;

  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1024,
      system: systemPrompt(today),
      messages: [{ role: "user", content: user }],
      tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 4 }],
    }),
  });

  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`anthropic ${res.status}: ${t.slice(0, 200)}`);
  }
  const data = await res.json();
  const text = (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");

  let s = text.replace(/```json|```/g, "").trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) s = s.slice(a, b + 1);
  const p = JSON.parse(s);
  return {
    lot: lot.lot,
    fmv: Number(p.fmv),
    low: Number(p.low) || Number(p.fmv) * 0.85,
    high: Number(p.high) || Number(p.fmv) * 1.15,
    confidence: p.confidence || "low",
    comp: p.comp || "",
    note: p.note || "",
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: CORS, body: "" };
  if (event.httpMethod !== "POST")
    return { statusCode: 405, headers: CORS, body: JSON.stringify({ error: "POST only" }) };
  if (!process.env.ANTHROPIC_API_KEY)
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: "ANTHROPIC_API_KEY not set" }) };

  let body;
  try { body = JSON.parse(event.body || "{}"); }
  catch { return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "bad json" }) }; }

  const lots = Array.isArray(body.lots) ? body.lots.slice(0, 3) : []; // cap per call to stay under timeout
  const today = body.date || new Date().toISOString().slice(0, 10);
  if (!lots.length)
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: "no lots" }) };

  const results = [];
  for (const lot of lots) {
    try { results.push(await scoreOne(lot, today)); }
    catch (e) { results.push({ lot: lot.lot, error: String(e.message || e) }); }
  }
  return { statusCode: 200, headers: CORS, body: JSON.stringify({ results }) };
};
