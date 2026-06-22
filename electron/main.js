// electron/main.js
// Wraps Lattice as a real desktop app. Starts the local server in-process and
// shows it in a native window (no browser, no URL bar).

const { app, BrowserWindow, dialog } = require("electron");
const path = require("path");
const os = require("os");
const fs = require("fs");

// The desktop app keeps its data in one stable place, outside the app bundle.
const DATA_DIR = path.join(os.homedir(), "Library", "Application Support", "Lattice");
process.env.LATTICE_DATA_DIR = DATA_DIR;

const PORT = 4321;
let win;

// On first launch, bring over the brain you already built in the terminal
// project (so the app isn't empty). Only runs if the app has no data yet.
function seedFromProjectIfEmpty() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(path.join(DATA_DIR, "lattice.db"))) return; // already seeded
    const candidates = [
      path.join(os.homedir(), "Desktop", "lattice-local"),
      path.join(os.homedir(), "lattice-local"),
    ];
    const files = ["lattice.db", ".env", "credentials.json", "token.json"];
    for (const srcDir of candidates) {
      if (!fs.existsSync(path.join(srcDir, "lattice.db"))) continue;
      for (const f of files) {
        const from = path.join(srcDir, f);
        const to = path.join(DATA_DIR, f);
        try {
          if (fs.existsSync(from) && !fs.existsSync(to)) fs.copyFileSync(from, to);
        } catch {}
      }
      break;
    }
  } catch {}
}

async function createWindow() {
  seedFromProjectIfEmpty();

  const { startServer } = require("../src/server");
  await startServer(PORT);

  win = new BrowserWindow({
    width: 1000,
    height: 780,
    minWidth: 720,
    minHeight: 560,
    title: "Lattice",
    backgroundColor: "#0b0b12",
    titleBarStyle: "hiddenInset",
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });

  win.loadURL(`http://localhost:${PORT}`);
  if (process.env.LATTICE_DEBUG) win.webContents.openDevTools({ mode: "detach" });
}

app.whenReady().then(() => {
  createWindow().catch((e) => {
    dialog.showErrorBox("Lattice could not start", String(e && e.message ? e.message : e));
    app.quit();
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
