// src/pull.js
// The one command you run: `npm run pull`.
// Signs you in (first time only), then pulls Gmail + Calendar into lattice.db.

const { authorize } = require("./auth");
const { insertSignal, counts } = require("./db");
const { pullGmail } = require("./gmail");
const { pullCalendar } = require("./calendar");

(async () => {
  try {
    console.log("Lattice local brain - pulling your last 30 days.\n");
    const auth = await authorize();

    await pullGmail(auth, insertSignal, 30);
    await pullCalendar(auth, insertSignal, 30);

    const c = counts();
    console.log("\nDone. Your local brain now holds:");
    c.bySource.forEach((r) => console.log(`  ${r.source}: ${r.c}`));
    console.log(`  total signals: ${c.total}`);
    console.log("\nStored in lattice.db in this folder. Nothing left your Mac.");
    process.exit(0);
  } catch (e) {
    console.error("\nSomething went wrong:", e.message);
    console.error(
      "If this is an auth error, delete token.json and run `npm run pull` again."
    );
    process.exit(1);
  }
})();
