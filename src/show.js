// src/show.js
// A quick look at what your brain has captured. Run: npm run brain

const { db } = require("./db");

const rows = db.prepare("SELECT * FROM knowledge ORDER BY ts DESC").all();

if (rows.length === 0) {
  console.log('\nYour brain has no captured knowledge yet. Run "npm run capture" first.\n');
  process.exit(0);
}

const labels = {
  commitment_made: "Commitments you made",
  commitment_received: "Commitments others made to you",
  decision: "Decisions",
  deadline: "Deadlines",
  fact: "Facts worth remembering",
};

const byCat = {};
for (const r of rows) {
  (byCat[r.category] = byCat[r.category] || []).push(r);
}

console.log(`\nLATTICE BRAIN  -  ${rows.length} knowledge items\n`);

const order = Object.keys(labels).concat(
  Object.keys(byCat).filter((c) => !labels[c])
);

for (const cat of order) {
  const items = byCat[cat];
  if (!items || !items.length) continue;
  console.log(`== ${labels[cat] || cat} (${items.length}) ==`);
  for (const it of items) {
    const who = it.who ? ` (${it.who})` : "";
    const when = it.when_text ? ` [due/at: ${it.when_text}]` : "";
    console.log(`  - ${it.statement}${who}${when}  <${it.confidence}>`);
  }
  console.log("");
}

process.exit(0);
