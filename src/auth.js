// src/auth.js
// Handles the one-time Google sign-in. Opens your browser, you approve,
// and the token is saved locally to token.json so you never sign in again.

const fs = require("fs");
const path = require("path");
const http = require("http");
const { exec } = require("child_process");
const { google } = require("googleapis");
const { credPath: CRED_PATH, tokenPath: TOKEN_PATH } = require("./paths");

const PORT = 4380;
const REDIRECT = `http://localhost:${PORT}`;

// Read-only access. Lattice can read your mail and calendar, never change them.
const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
];

function loadClient() {
  if (!fs.existsSync(CRED_PATH)) {
    throw new Error(
      "credentials.json not found in the project folder. Copy it here first (see README step 1)."
    );
  }
  const raw = JSON.parse(fs.readFileSync(CRED_PATH, "utf8"));
  const conf = raw.installed || raw.web;
  if (!conf || !conf.client_id) {
    throw new Error(
      "credentials.json does not look like an OAuth Desktop client. Re-download it from Google."
    );
  }
  return new google.auth.OAuth2(conf.client_id, conf.client_secret, REDIRECT);
}

async function authorize() {
  const oAuth2Client = loadClient();

  // Already signed in before? Reuse the saved token.
  if (fs.existsSync(TOKEN_PATH)) {
    const token = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
    oAuth2Client.setCredentials(token);
    oAuth2Client.on("tokens", (t) => {
      const merged = { ...token, ...t };
      fs.writeFileSync(TOKEN_PATH, JSON.stringify(merged, null, 2));
    });
    return oAuth2Client;
  }

  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: SCOPES,
  });

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url, REDIRECT);
        const err = url.searchParams.get("error");
        const got = url.searchParams.get("code");
        if (err) {
          res.end("Authorization failed: " + err + ". You can close this tab.");
          server.close();
          return reject(new Error(err));
        }
        if (got) {
          res.end(
            "Lattice is connected. You can close this tab and return to the terminal."
          );
          server.close();
          return resolve(got);
        }
        res.end("Waiting for Google...");
      } catch (e) {
        res.end("Error.");
      }
    });
    server.listen(PORT, () => {
      console.log("\nOpening your browser to authorize Lattice...");
      console.log("If it does not open, paste this URL into your browser:\n");
      console.log(authUrl + "\n");
      exec(`open "${authUrl}"`);
    });
  });

  const { tokens } = await oAuth2Client.getToken(code);
  oAuth2Client.setCredentials(tokens);
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
  console.log("Authorized. Token saved locally to token.json.\n");
  return oAuth2Client;
}

module.exports = { authorize };
