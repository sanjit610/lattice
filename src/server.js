// src/server.js
// Serves the Lattice window and the /api/ask endpoint.
// - Terminal:  node src/server.js  (npm run ask) -> starts + opens your browser
// - Desktop app: Electron calls startServer() and shows its own window

require("dotenv").config({ path: require("./paths").envPath });
const http = require("http");
const fs = require("fs");
const path = require("path");
const { askAgent } = require("./agent");

const HTML = fs.readFileSync(path.join(__dirname, "..", "public", "app.html"), "utf8");

function handler(req, res) {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(HTML);
  }

  if (req.method === "POST" && req.url === "/api/ask") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      try {
        const { question, history } = JSON.parse(body || "{}");
        if (!question || !question.trim()) {
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "Ask me something first." }));
        }
        const out = await askAgent(question.trim(), Array.isArray(history) ? history : []);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(out));
      } catch (e) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message || "Something went wrong." }));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
}

function startServer(port = 4321) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on("error", reject);
    server.listen(port, () => resolve(server));
  });
}

// Direct run (terminal): start and open the browser.
if (require.main === module) {
  const PORT = 4321;
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log("\nHeads up: no ANTHROPIC_API_KEY found. The window opens but asking fails until you add it.\n");
  }
  startServer(PORT)
    .then(() => {
      const url = `http://localhost:${PORT}`;
      console.log(`\nLattice is running at ${url}`);
      console.log("Opening your browser... (press Control + C in here to stop it)\n");
      require("child_process").exec(`open "${url}"`);
    })
    .catch((e) => {
      console.error("Could not start:", e.message);
      process.exit(1);
    });
}

module.exports = { startServer, handler };
