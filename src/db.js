// src/db.js
// The local brain. A single SQLite file (lattice.db) in this folder.
// Nothing here ever leaves your Mac.

const Database = require("better-sqlite3");
const { dbPath } = require("./paths");

const db = new Database(dbPath);

// Raw signals pulled from your sources (rung 1).
db.exec(`
CREATE TABLE IF NOT EXISTS signals (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source       TEXT NOT NULL,
  external_id  TEXT NOT NULL,
  thread_id    TEXT,
  author       TEXT,
  participants TEXT,
  ts           INTEGER,
  title        TEXT,
  body         TEXT,
  raw          TEXT,
  created_at   INTEGER DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
  UNIQUE(source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_signals_ts ON signals(ts);
CREATE INDEX IF NOT EXISTS idx_signals_source ON signals(source);
`);

// Migration: add capture columns to signals if they aren't there yet
// (so an existing lattice.db from rung 1 upgrades cleanly, data intact).
function ensureColumn(table, col, decl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${decl}`);
}
ensureColumn("signals", "processed", "INTEGER DEFAULT 0");
ensureColumn("signals", "triage_keep", "INTEGER");
ensureColumn("signals", "triage_reason", "TEXT");

// Captured knowledge (rung 2). One durable item per source signal.
db.exec(`
CREATE TABLE IF NOT EXISTS knowledge (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  signal_id   INTEGER UNIQUE,
  source      TEXT,
  external_id TEXT,
  category    TEXT,                  -- commitment_made | commitment_received | decision | deadline | fact
  statement   TEXT,                  -- one plain-English sentence
  who         TEXT,
  when_text   TEXT,
  confidence  TEXT,                  -- high | medium | low
  status      TEXT DEFAULT 'candidate',  -- candidate | confirmed
  shareable   INTEGER DEFAULT 0,     -- privacy flag, default private (for the future external version)
  ts          INTEGER,
  created_at  INTEGER DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
);
CREATE INDEX IF NOT EXISTS idx_knowledge_cat ON knowledge(category);
`);

const insertStmt = db.prepare(`
INSERT OR IGNORE INTO signals
  (source, external_id, thread_id, author, participants, ts, title, body, raw)
VALUES
  (@source, @external_id, @thread_id, @author, @participants, @ts, @title, @body, @raw)
`);

function insertSignal(s) {
  const info = insertStmt.run({
    source: s.source,
    external_id: s.external_id,
    thread_id: s.thread_id || null,
    author: s.author || null,
    participants: JSON.stringify(s.participants || []),
    ts: s.ts || null,
    title: s.title || null,
    body: s.body || null,
    raw: JSON.stringify(s.raw || {}),
  });
  return info.changes;
}

function counts() {
  const total = db.prepare("SELECT COUNT(*) AS c FROM signals").get().c;
  const bySource = db.prepare("SELECT source, COUNT(*) AS c FROM signals GROUP BY source").all();
  return { total, bySource };
}

module.exports = { db, insertSignal, counts };
