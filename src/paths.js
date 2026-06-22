// src/paths.js
// One place that decides where Lattice's files live.
// Default: this project folder (so the terminal tools and your existing
// lattice.db keep working with no migration). The desktop app overrides this
// by setting LATTICE_DATA_DIR to a stable location outside the app bundle.

const path = require("path");
const fs = require("fs");

function dataDir() {
  if (process.env.LATTICE_DATA_DIR) {
    try {
      fs.mkdirSync(process.env.LATTICE_DATA_DIR, { recursive: true });
    } catch {}
    return process.env.LATTICE_DATA_DIR;
  }
  return path.join(__dirname, ".."); // project root
}

const DIR = dataDir();

module.exports = {
  DIR,
  dbPath: path.join(DIR, "lattice.db"),
  envPath: path.join(DIR, ".env"),
  credPath: path.join(DIR, "credentials.json"),
  tokenPath: path.join(DIR, "token.json"),
};
