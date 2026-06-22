// src/agent.js
// The agent behind the ask. Claude gets three tools over your local brain and
// decides what to pull: captured knowledge first, raw email/calendar when it
// needs detail or coverage.
//
// v4 upgrades:
//  - conversation memory: prior turns are passed in so follow-ups have context
//  - anti-guessing: refuses / asks instead of pivoting to the wrong item
//  - model-chosen citations: only the sources it actually used become chips

require("dotenv").config({ path: require("./paths").envPath });
const Anthropic = require("@anthropic-ai/sdk");
const { db } = require("./db");

const MODEL = "claude-sonnet-4-6"; // swap here if your account uses another string
const OWNER = process.env.LATTICE_OWNER || "the owner";

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ---- helpers ----
function tokens(q) {
  return String(q || "")
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 6);
}

function parseRaw(r) {
  try {
    return JSON.parse(r.raw || "{}");
  } catch {
    return {};
  }
}

function linkFor(r) {
  if (r.source === "calendar") {
    const raw = parseRaw(r);
    if (raw.htmlLink) return raw.htmlLink;
    return "https://calendar.google.com/calendar/u/0/r/search?q=" + encodeURIComponent(r.title || "");
  }
  return "https://mail.google.com/mail/u/0/#search/" + encodeURIComponent('subject:"' + (r.title || "") + '"');
}

// sources is a Map keyed by signal id
function addSource(sources, sig) {
  if (!sig || sig.id == null) return;
  if (sources.has(sig.id)) return;
  sources.set(sig.id, {
    id: sig.id,
    source: sig.source,
    title: sig.title || "(no subject)",
    author: sig.author || "",
    ts: sig.ts || null,
    link: linkFor(sig),
  });
}

function signalById(id) {
  return db.prepare("SELECT id, source, external_id, author, title, ts, raw FROM signals WHERE id=?").get(id);
}
function signalByExternal(source, external_id) {
  return db
    .prepare("SELECT id, source, external_id, author, title, ts, raw FROM signals WHERE source=? AND external_id=?")
    .get(source, external_id);
}

// ---- tools ----
function searchKnowledge(input, sources) {
  const limit = Math.min(input.limit || 15, 40);
  const tk = tokens(input.query);
  const where = [];
  const params = [];
  if (tk.length) {
    where.push("(" + tk.map(() => "(LOWER(statement) LIKE ? OR LOWER(who) LIKE ?)").join(" OR ") + ")");
    tk.forEach((t) => params.push(`%${t}%`, `%${t}%`));
  }
  if (input.category) {
    where.push("category = ?");
    params.push(input.category);
  }
  const sql =
    "SELECT signal_id, category, statement, who, when_text, confidence, source, external_id, ts FROM knowledge " +
    (where.length ? "WHERE " + where.join(" AND ") : "") +
    " ORDER BY ts DESC LIMIT ?";
  params.push(limit);
  const rows = db.prepare(sql).all(...params);
  return rows.map((r) => {
    const sig = r.signal_id ? signalById(r.signal_id) : signalByExternal(r.source, r.external_id);
    if (sig) addSource(sources, sig);
    return {
      id: sig ? sig.id : r.signal_id, // signal id, for citing
      category: r.category,
      statement: r.statement,
      who: r.who,
      when: r.when_text,
      confidence: r.confidence,
    };
  });
}

function searchEmails(input, sources) {
  const limit = Math.min(input.limit || 15, 40);
  const tk = tokens(input.query);
  const where = [];
  const params = [];
  if (tk.length) {
    where.push("(" + tk.map(() => "(LOWER(title) LIKE ? OR LOWER(body) LIKE ? OR LOWER(author) LIKE ?)").join(" OR ") + ")");
    tk.forEach((t) => params.push(`%${t}%`, `%${t}%`, `%${t}%`));
  }
  if (input.from) {
    where.push("LOWER(author) LIKE ?");
    params.push(`%${String(input.from).toLowerCase()}%`);
  }
  if (input.source) {
    where.push("source = ?");
    params.push(input.source);
  }
  if (input.after) {
    const t = Date.parse(input.after);
    if (!isNaN(t)) { where.push("ts >= ?"); params.push(t); }
  }
  if (input.before) {
    const t = Date.parse(input.before);
    if (!isNaN(t)) { where.push("ts <= ?"); params.push(t); }
  }
  const sql =
    "SELECT id, source, author, title, body, ts, external_id, raw FROM signals " +
    (where.length ? "WHERE " + where.join(" AND ") : "") +
    " ORDER BY ts DESC LIMIT ?";
  params.push(limit);
  const rows = db.prepare(sql).all(...params);
  return rows.map((r) => {
    addSource(sources, r);
    return {
      id: r.id,
      source: r.source,
      author: r.author,
      title: r.title,
      when: r.ts ? new Date(r.ts).toISOString() : null,
      snippet: (r.body || "").replace(/\s+/g, " ").trim().slice(0, 400),
    };
  });
}

function getEmail(input, sources) {
  const r = db
    .prepare("SELECT id, source, author, participants, title, body, ts, external_id, raw FROM signals WHERE id=?")
    .get(input.id);
  if (!r) return { error: "No item with that id." };
  addSource(sources, r);
  return {
    id: r.id,
    source: r.source,
    author: r.author,
    participants: r.participants,
    title: r.title,
    when: r.ts ? new Date(r.ts).toISOString() : null,
    body: (r.body || "").slice(0, 8000),
  };
}

const TOOLS = [
  {
    name: "search_knowledge",
    description:
      "Search already-captured knowledge items (decisions, commitments made/received, deadlines, facts) extracted from the owner's email and calendar. Try this first for most questions.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "keywords, e.g. 'Harper interview'" },
        category: { type: "string", enum: ["commitment_made", "commitment_received", "decision", "deadline", "fact"] },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
  },
  {
    name: "search_emails",
    description:
      "Full-text search the raw emails and calendar events. Use when knowledge items don't cover it, or for exact wording, detail, a specific sender, or a date range.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string" },
        from: { type: "string", description: "sender contains this" },
        after: { type: "string", description: "ISO date, on/after" },
        before: { type: "string", description: "ISO date, on/before" },
        source: { type: "string", enum: ["gmail", "calendar"] },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "get_email",
    description: "Get the full text of one email or event by its id (from a prior result) when you need the complete content, e.g. to check attendees.",
    input_schema: { type: "object", properties: { id: { type: "integer" } }, required: ["id"] },
  },
];

function runTool(name, input, sources) {
  if (name === "search_knowledge") return searchKnowledge(input || {}, sources);
  if (name === "search_emails") return searchEmails(input || {}, sources);
  if (name === "get_email") return getEmail(input || {}, sources);
  return { error: "unknown tool" };
}

function systemPrompt() {
  const today = new Date();
  return `You are Lattice, ${OWNER}'s private work brain. You answer ${OWNER}'s questions about ${OWNER}'s own work using ONLY what you retrieve from ${OWNER}'s email and calendar via the tools.

Today is ${today.toDateString()} (${today.toISOString()}). Interpret "this week", "today", "upcoming", "recently" relative to this.

CONVERSATION MEMORY
You can see the conversation so far. Follow-up questions almost always refer to what was JUST discussed. If the previous turn was about the Harper interview and ${OWNER} then asks "who is on the call?", that means the Harper call, not a different meeting. Resolve "the call", "the meeting", "them", "that", "it" from the immediately preceding turns BEFORE you search. Do not silently switch to a different subject than the one in play.

HOW TO WORK
- Always search before answering. search_knowledge first; search_emails for detail, exact wording, a sender, or a date range; get_email for the full text of one item (e.g. to read an invite's attendees). Run more than one search when useful.
- Speak directly to ${OWNER} in second person.
- Ground every statement in retrieved data. Never use outside knowledge. NEVER GUESS or fill gaps with a plausible-sounding answer.

WHEN YOU DON'T HAVE IT (important)
- If the retrieved data does not actually contain the answer, say so plainly. Example: if an invite shows only the organizer and no attendee list, say "the invite only lists Pratik as the organizer; it doesn't show who else is attending." Do NOT substitute a different meeting or person to seem helpful. Pivoting to the wrong item is worse than admitting the gap.
- If the question is genuinely ambiguous and the conversation doesn't resolve which thing is meant, ask ONE short clarifying question instead of guessing.

STYLE
- Lead with the answer. Be concise and natural, a sentence or two is often enough. Don't over-format, and don't dump long lists unless asked for one.

CITATIONS (required, machine-read)
- End your reply with a final line listing the numeric ids of the specific items you actually relied on, exactly like:
[[sources: 12, 45]]
- Include only ids that directly support what you said. If you used none, write [[sources:]]. This line is removed before the user sees it, so never reference it in your prose.`;
}

function splitSources(text) {
  const m = String(text || "").match(/\[\[\s*sources?\s*:\s*([0-9,\s]*)\]\]/i);
  let ids = [];
  let clean = String(text || "");
  if (m) {
    ids = m[1].split(",").map((s) => parseInt(s.trim(), 10)).filter((n) => !isNaN(n));
    clean = clean.replace(m[0], "").trim();
  }
  // defensive: strip any stray leftover marker fragments
  clean = clean.replace(/\[\[\s*sources?[^\]]*\]\]/gi, "").trim();
  return { clean, ids };
}

async function askAgent(question, history = []) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return { answer: "No ANTHROPIC_API_KEY found. Add it and restart.", sources: [] };
  }
  const sources = new Map();

  const prior = (history || [])
    .slice(-12)
    .map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: String(h.text || "") }))
    .filter((m) => m.content);

  const messages = [...prior, { role: "user", content: question }];
  let answer = "";

  for (let step = 0; step < 6; step++) {
    const resp = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 1500,
      system: systemPrompt(),
      tools: TOOLS,
      messages,
    });
    messages.push({ role: "assistant", content: resp.content });

    if (resp.stop_reason === "tool_use") {
      const results = [];
      for (const block of resp.content) {
        if (block.type === "tool_use") {
          let out;
          try {
            out = runTool(block.name, block.input, sources);
          } catch (e) {
            out = { error: e.message };
          }
          results.push({ type: "tool_result", tool_use_id: block.id, content: JSON.stringify(out).slice(0, 12000) });
        }
      }
      messages.push({ role: "user", content: results });
      continue;
    }

    answer = (resp.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    break;
  }

  const { clean, ids } = splitSources(answer);

  // Prefer the model's chosen citations; fall back to recent retrieved items.
  let chips;
  if (ids.length) {
    chips = ids.map((id) => sources.get(id)).filter(Boolean);
  } else {
    chips = [...sources.values()].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 4);
  }

  return {
    answer: clean || "I couldn't quite work that out. Try rephrasing.",
    sources: chips.slice(0, 6),
  };
}

module.exports = { askAgent };
