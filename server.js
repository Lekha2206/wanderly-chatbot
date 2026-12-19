require("dotenv").config();
const express = require("express");
const path = require("path");

const app = express();
app.set("trust proxy", 1); // on Render, count each visitor separately (not the shared proxy IP)
const PORT = process.env.PORT || 3000;
const KEY = (process.env.GEMINI_API_KEY || "").trim();
const PRIMARY = process.env.GEMINI_MODEL || "gemini-3.6-flash";
const API = process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com/v1beta/";
const { chatSystem, STEP1_PROFILE, STEP2_ITINERARY, STEP3_REVIEW } = require("./prompts");
const configured = () => KEY && KEY !== "PASTE_YOUR_KEY_HERE";

// Allow the page to be opened with VS Code Live Server (port 5500/5501) while this backend runs on 3000
const LIVE = ["http://localhost:5500", "http://127.0.0.1:5500", "http://localhost:5501", "http://127.0.0.1:5501"];
const EXTRA = (process.env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
const originOk = o => !!o && (LIVE.includes(o) || EXTRA.includes(o) || /^https:\/\/[a-z0-9-]+\.github\.io$/i.test(o)); // GitHub Pages sites are allowed too
app.use((req, res, next) => {
  if (originOk(req.headers.origin)) {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
    res.setHeader("Access-Control-Allow-Headers", "content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") return res.sendStatus(204);
  }
  next();
});
app.use(express.json({ limit: "100kb" }));
app.use(express.static(path.join(__dirname, "public")));

// Simple rate limit: 30 requests per minute per IP (protects your free quota)
const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();
function limiter(req, res, next) {
  const ip = req.ip, n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  if (n > 30) return res.status(429).json({ error: "Too many requests. Please wait a minute." });
  next();
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function callModel(model, body, tries) {
  let r, data;
  for (let i = 0; i < tries; i++) {
    r = await fetch(`${API}models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": KEY },
      body
    });
    data = await r.json().catch(() => ({}));
    if (r.ok || (r.status !== 503 && r.status !== 429)) break;
    if (i < tries - 1) await sleep(1500 * (i + 1));
  }
  return { r, data };
}

async function fallbackModels() {
  try {
    const r = await fetch(`${API}models?pageSize=200`, { headers: { "x-goog-api-key": KEY } });
    const d = await r.json();
    return (d.models || [])
      .filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map(m => m.name.replace("models/", ""))
      .filter(n => /^gemini-.*(flash|lite)/.test(n) &&
        !/image|tts|live|audio|embed|robot|computer|thinking-exp|vision/.test(n) && n !== PRIMARY);
  } catch { return []; }
}

app.get("/api/health", (req, res) => res.json({ ok: true, configured: !!configured() }));

// Generic Gemini call with retry + automatic model fallback
async function generate(system, contents, opts = {}) {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: Object.assign({ maxOutputTokens: 2000 }, opts.json ? { responseMimeType: "application/json" } : {})
  });
  let model = PRIMARY;
  let { r, data } = await callModel(model, body, 2);
  if (!r.ok && [503, 429, 404].includes(r.status)) {
    for (const m of (await fallbackModels()).slice(0, 6)) {
      const t = await callModel(m, body, 1);
      if (t.r.ok) { r = t.r; data = t.data; model = m; break; }
    }
  }
  if (!r.ok) {
    const e = new Error((data.error && data.error.message) || "Request failed (" + r.status + ")");
    e.status = (r.status === 503 || r.status === 429) ? 503 : r.status;
    e.busy = e.status === 503;
    throw e;
  }
  const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
  if (!parts) { const e = new Error("The model returned no text (it may have been blocked). Try rephrasing."); e.status = 502; throw e; }
  return { text: parts.map(p => p.text || "").join("\n"), model };
}
const userTurn = t => [{ role: "user", parts: [{ text: t }] }];
const fail = (res, e) => res.status(e.status || 500).json({ error: e.message, busy: !!e.busy });

// Chat: role + rules + few-shot + traveller context
app.post("/api/chat", limiter, async (req, res) => {
  if (!configured()) return res.status(500).json({ error: "Server has no API key. Add GEMINI_API_KEY to the .env file and restart." });
  const msgs = Array.isArray(req.body.messages) ? req.body.messages.slice(-20) : [];
  if (!msgs.length) return res.status(400).json({ error: "No messages provided." });
  const contents = msgs.map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content).slice(0, 4000) }]
  }));
  try {
    const out = await generate(chatSystem(clean(req.body.context)), contents);
    res.json({ reply: out.text, model: out.model });
  } catch (e) { fail(res, e); }
});

function clean(p) {
  p = p && typeof p === "object" ? p : {};
  const s = (v, n) => String(v || "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
  return {
    destination: s(p.destination, 80),
    days: Math.min(30, Math.max(0, parseInt(p.days, 10) || 0)),
    month: s(p.month, 20),
    budget: s(p.budget, 20),
    travelers: s(p.travelers, 40),
    interests: (Array.isArray(p.interests) ? p.interests : []).slice(0, 8).map(i => s(i, 30)).filter(Boolean)
  };
}

// Plan my trip: 3-step prompt chain
app.post("/api/plan", limiter, async (req, res) => {
  if (!configured()) return res.status(500).json({ error: "Server has no API key. Add GEMINI_API_KEY to the .env file and restart." });
  const pref = clean(req.body.preferences);
  if (!pref.destination) return res.status(400).json({ error: "Please enter a destination." });
  try {
    const raw = "Raw traveller preferences: " + JSON.stringify(pref);
    // Step 1: extract + validate a structured profile
    const s1 = await generate(STEP1_PROFILE, userTurn(raw), { json: true });
    let profile;
    try { profile = JSON.parse(s1.text.replace(/```json|```/g, "").trim()); }
    catch { profile = pref; }
    const profileJson = JSON.stringify(profile, null, 2);
    // Step 2: draft itinerary from the profile
    const s2 = await generate(STEP2_ITINERARY(profileJson), userTurn("Create the itinerary now."));
    // Step 3: review the draft against a checklist and return the final version
    const s3 = await generate(STEP3_REVIEW(profileJson), userTurn("DRAFT ITINERARY:\n" + s2.text));
    res.json({ reply: s3.text, model: s3.model, chain: { profile } });
  } catch (e) { fail(res, e); }
});

app.listen(PORT, () => {
  console.log(`Wanderly running at http://localhost:${PORT}`);
  if (!configured()) console.log("WARNING: add your key to .env (GEMINI_API_KEY) and restart.");
});
