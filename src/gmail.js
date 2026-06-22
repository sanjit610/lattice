// src/gmail.js
// Pulls your last N days of email and stores each one as a signal.

const { google } = require("googleapis");

function header(headers, name) {
  const h = (headers || []).find(
    (x) => x.name && x.name.toLowerCase() === name.toLowerCase()
  );
  return h ? h.value : "";
}

// Walk the MIME tree for the best text we can get (plain text preferred).
function decodeBody(payload) {
  function walk(part, wantHtml) {
    if (!part) return "";
    const want = wantHtml ? "text/html" : "text/plain";
    if (part.mimeType === want && part.body && part.body.data) {
      return Buffer.from(part.body.data, "base64").toString("utf8");
    }
    if (part.parts) {
      for (const p of part.parts) {
        const t = walk(p, wantHtml);
        if (t) return t;
      }
    }
    return "";
  }
  let text = walk(payload, false);
  if (!text) {
    const html = walk(payload, true);
    text = html
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return text;
}

async function chunkedForEach(items, size, fn) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

async function pullGmail(auth, insertSignal, days = 30) {
  const gmail = google.gmail({ version: "v1", auth });

  // 1) Collect message ids for the window.
  const ids = [];
  let pageToken;
  do {
    const resp = await gmail.users.messages.list({
      userId: "me",
      q: `newer_than:${days}d`,
      maxResults: 500,
      pageToken,
    });
    (resp.data.messages || []).forEach((m) => ids.push(m.id));
    pageToken = resp.data.nextPageToken;
  } while (pageToken);

  console.log(`Gmail: found ${ids.length} messages in the last ${days} days. Fetching...`);

  // 2) Fetch each message and store it.
  let inserted = 0;
  let done = 0;
  await chunkedForEach(ids, 8, async (id) => {
    try {
      const msg = await gmail.users.messages.get({
        userId: "me",
        id,
        format: "full",
      });
      const p = msg.data.payload || {};
      const headers = p.headers || [];
      const to = header(headers, "To");
      const cc = header(headers, "Cc");
      const participants = [to, cc]
        .filter(Boolean)
        .join(",")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const body = decodeBody(p) || msg.data.snippet || "";
      inserted += insertSignal({
        source: "gmail",
        external_id: id,
        thread_id: msg.data.threadId,
        author: header(headers, "From"),
        participants,
        ts: msg.data.internalDate ? Number(msg.data.internalDate) : null,
        title: header(headers, "Subject"),
        body: body.slice(0, 20000),
        raw: { snippet: msg.data.snippet, to, cc, labelIds: msg.data.labelIds },
      });
    } catch (e) {
      // Skip a single bad message rather than failing the whole run.
    }
    done += 1;
    if (done % 50 === 0) console.log(`  ...${done}/${ids.length}`);
  });

  console.log(`Gmail: stored ${inserted} new messages.`);
  return inserted;
}

module.exports = { pullGmail };
