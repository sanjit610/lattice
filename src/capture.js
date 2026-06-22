// src/capture.js
// Turns raw signals into knowledge.
//   Pass 1 (triage):    cheap Haiku throws out newsletters/receipts/noise.
//   Pass 2 (extract):   Sonnet reads survivors, pulls out the real decision/commitment.
//
// Run:  npm run capture       (test mode: most recent 100)
//       npm run capture:all   (everything, asks to confirm first)

require("dotenv").config({ path: require("./paths").envPath });
const Anthropic = require("@anthropic-ai/sdk");
const { db } = require("./db");

// Model strings live here so they're easy to swap if one ever 404s.
const TRIAGE_MODEL = "claude-haiku-4-5-20251001";
const EXTRACT_MODEL = "claude-sonnet-4-6";
const TRIAGE_BATCH = 8;
const OWNER = process.env.LATTICE_OWNER || "the owner";

const key = process.env.ANTHROPIC_API_KEY;
if (!key) {
  console.error(
    'No ANTHROPIC_API_KEY found. Create a file named ".env" in this folder containing:\n  ANTHROPIC_API_KEY=sk-ant-...'
  );
  process.exit(1);
}
const anthropic = new Anthropic({ apiKey: key });

function extractJSON(text, kind) {
  const cleaned = String(text || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {}
  const open = kind === "array" ? "[" : "{";
  const close = kind === "array" ? "]" : "}";
  const a = cleaned.indexOf(open);
  const b = cleaned.lastIndexOf(close);
  if (a >= 0 && b > a) return JSON.parse(cleaned.slice(a, b + 1));
  throw new Error("Could not parse JSON from model output");
}

function snippet(s, n) {
  return (s || "").replace(/\s+/g, " ").trim().slice(0, n);
}

async function triageBatch(rows) {
  const list = rows
    .map(
      (r, i) =>
        `[${i}] (${r.source}) Subject: ${snippet(r.title, 140)} | From: ${snippet(r.author, 80)} | Snippet: ${snippet(r.body, 300)}`
    )
    .join("\n");
  const system = `You triage ${OWNER}'s work inbox for a personal "company brain."
For each item, keep=true if it plausibly contains a real work decision, a commitment made by or to ${OWNER}, a deadline ${OWNER} must hit, or a meaningful fact about a project, deal, job, or work relationship.
keep=false for newsletters, marketing, promotions, receipts, order/shipping notices, verification or login codes, social-media notifications, calendar spam, and automated no-reply blasts.
Return ONLY a JSON array, one object per item, no prose: [{"i":0,"keep":true,"reason":"two to four words"}]`;
  const msg = await anthropic.messages.create({
    model: TRIAGE_MODEL,
    max_tokens: 1024,
    system,
    messages: [{ role: "user", content: "Items:\n" + list }],
  });
  const text = (msg.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return extractJSON(text, "array");
}

async function extractOne(r) {
  const system = `You extract one durable knowledge item for ${OWNER}'s personal work brain from a single message.
Categories: commitment_made (${OWNER} promised something), commitment_received (someone promised ${OWNER}), decision (a choice was made), deadline (a date ${OWNER} must hit), fact (a durable status or fact about a project, deal, job, or person worth remembering). If nothing durable is present, use category "none".
Do not invent anything not in the message. Prefer "none" over guessing.
Return ONLY JSON: {"category":"...","statement":"one clear plain-English sentence","who":"other party or null","when":"date/deadline text or null","confidence":"high|medium|low","reason":"short clause"}`;
  const body = `Source: ${r.source}
From: ${r.author}
Date: ${r.ts ? new Date(r.ts).toISOString() : ""}
Subject: ${r.title}
Body:
${snippet(r.body, 6000)}`;
  const msg = await anthropic.messages.create({
    model: EXTRACT_MODEL,
    max_tokens: 600,
    system,
    messages: [{ role: "user", content: body }],
  });
  const text = (msg.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return extractJSON(text, "object");
}

function confirm(q) {
  return new Promise((res) => {
    const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => {
      rl.close();
      res(a.trim().toLowerCase() === "yes");
    });
  });
}

(async () => {
  const args = process.argv.slice(2);
  const all = args.includes("--all");
  let limit = 100;
  const lim = args.find((a) => a.startsWith("--limit="));
  if (lim) limit = parseInt(lim.split("=")[1], 10) || 100;

  const rows = all
    ? db.prepare("SELECT * FROM signals WHERE processed = 0 ORDER BY ts DESC").all()
    : db.prepare("SELECT * FROM signals WHERE processed = 0 ORDER BY ts DESC LIMIT ?").all(limit);

  if (rows.length === 0) {
    console.log("Nothing new to process. Everything pulled so far has already been captured.");
    process.exit(0);
  }

  const triageCalls = Math.ceil(rows.length / TRIAGE_BATCH);
  console.log("\nLattice capture");
  console.log(`  signals to process: ${rows.length}`);
  console.log(`  triage pass: ~${triageCalls} ${TRIAGE_MODEL} calls (cheap)`);
  console.log(`  extraction: ${EXTRACT_MODEL} on whatever survives triage`);

  if (all) {
    const ok = await confirm(
      `\nThis uses your API key on all ${rows.length} signals. Rough cost: a dollar or two. Type "yes" to continue: `
    );
    if (!ok) {
      console.log("Cancelled. Nothing spent.");
      process.exit(0);
    }
  } else {
    console.log(`  (test mode: most recent ${rows.length}. Use "npm run capture:all" for everything.)`);
  }

  // ---- Pass 1: triage ----
  const markTriage = db.prepare("UPDATE signals SET processed=1, triage_keep=?, triage_reason=? WHERE id=?");
  let kept = 0;
  console.log("\nTriaging...");
  for (let i = 0; i < rows.length; i += TRIAGE_BATCH) {
    const batch = rows.slice(i, i + TRIAGE_BATCH);
    let verdicts;
    try {
      verdicts = await triageBatch(batch);
    } catch (e) {
      console.error(`\n\nTriage call failed: ${e.message}`);
      console.error(
        "If this is a model or auth error: check ANTHROPIC_API_KEY in .env, and the model strings at the top of src/capture.js. Nothing further will run, so nothing more is spent."
      );
      process.exit(1);
    }
    const byIdx = {};
    (verdicts || []).forEach((v) => {
      byIdx[v.i] = v;
    });
    const tx = db.transaction(() => {
      batch.forEach((r, j) => {
        const v = byIdx[j] || { keep: false, reason: "unparsed" };
        const k = v.keep ? 1 : 0;
        kept += k;
        markTriage.run(k, String(v.reason || ""), r.id);
      });
    });
    tx();
    process.stdout.write(`  ...${Math.min(i + TRIAGE_BATCH, rows.length)}/${rows.length} (${kept} kept)\r`);
  }
  console.log(`\nTriage done. ${kept} signals look like real knowledge.`);

  // ---- Pass 2: extraction (resumable: anything kept but not yet captured) ----
  const toExtract = db
    .prepare(
      "SELECT * FROM signals WHERE triage_keep=1 AND id NOT IN (SELECT signal_id FROM knowledge WHERE signal_id IS NOT NULL)"
    )
    .all();
  const insK = db.prepare(`
    INSERT OR IGNORE INTO knowledge
      (signal_id, source, external_id, category, statement, who, when_text, confidence, ts)
    VALUES
      (@signal_id, @source, @external_id, @category, @statement, @who, @when_text, @confidence, @ts)
  `);

  let made = 0;
  let done = 0;
  console.log(`\nExtracting knowledge from ${toExtract.length} signals...`);
  for (const r of toExtract) {
    let out;
    try {
      out = await extractOne(r);
    } catch (e) {
      done++;
      continue; // skip a single bad message, keep going
    }
    if (out && out.category && out.category !== "none" && out.statement) {
      insK.run({
        signal_id: r.id,
        source: r.source,
        external_id: r.external_id,
        category: out.category,
        statement: out.statement,
        who: out.who || null,
        when_text: out.when || null,
        confidence: out.confidence || "medium",
        ts: r.ts || null,
      });
      made++;
    }
    done++;
    if (done % 10 === 0) process.stdout.write(`  ...${done}/${toExtract.length} (${made} captured)\r`);
  }

  console.log(`\n\nDone. Captured ${made} new knowledge items into your brain.`);
  console.log("See them with:  npm run brain\n");
  process.exit(0);
})();
