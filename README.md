# Lattice

A private work brain that runs entirely on your own machine. Lattice reads your
Gmail and Calendar (read-only), uses Claude to capture the real decisions,
commitments, and deadlines out of the noise, and lets you ask questions about
your own work in plain language. Your data never leaves your computer.

It works in three stages:

1. **Pull** your last 30 days of email and calendar into a local database.
2. **Capture** the meaningful items (a cheap model triages the noise, a stronger
   model extracts the real knowledge), each linked back to its source.
3. **Ask** questions in a chat window. An agent searches your captured knowledge,
   digs into the raw email when needed, answers with citations, and refuses when
   it genuinely doesn't know.

You bring your own Google account and your own Anthropic API key. Everything is
stored in a local file on your machine.

---

## Prerequisites

- **Node.js 18 or newer** (check with `node --version`).
- A **Google account** (the one whose mail/calendar you want to read).
- An **Anthropic API key** from https://console.anthropic.com.

---

## Setup

### 1. Get the code and install

```bash
git clone https://github.com/YOUR_USERNAME/lattice.git
cd lattice
npm install
```

### 2. Connect your Google account

You create your own private Google app so Lattice can read your data. Nobody
else ever sees it.

1. Go to https://console.cloud.google.com and sign in.
2. Top bar, create a **New Project** (name it anything, e.g. `lattice`). Select it.
3. **APIs & Services -> Library**: search **Gmail API**, open it, **Enable**.
   Then search **Google Calendar API**, open it, **Enable**. (Two separate enables.)
4. **APIs & Services -> OAuth consent screen**:
   - Choose **External**.
   - Fill in an app name, your email for support, and a developer contact email.
   - On **Scopes**, add these two (click "Add or remove scopes", paste each):
     - `https://www.googleapis.com/auth/gmail.readonly`
     - `https://www.googleapis.com/auth/calendar.readonly`
   - On **Test users**, click **Add users** and add your own Google address.
     (This is required: an app in testing only lets approved testers in.)
5. **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**:
   - Application type: **Desktop app** (this exact type matters).
   - Create, then **Download JSON**.
6. Rename that file to `credentials.json` and put it in the project folder.

**Common setup errors and fixes:**
- *Error 403 access_denied:* you aren't a test user yet. Add your email under
  OAuth consent screen -> Test users.
- *Error 400 invalid_request (flowName=GeneralOAuthFlow):* your OAuth client
  isn't a **Desktop** type, or the consent-screen scopes weren't saved. Recreate
  the client as Desktop app and confirm the two scopes are listed.
- *"Google hasn't verified this app":* expected for a private personal app. Click
  **Advanced -> Go to (app) (unsafe)**. It's your own app reading your own data.

### 3. Add your Anthropic key

Copy the example env file and paste your key in:

```bash
cp .env.example .env
# then edit .env and set ANTHROPIC_API_KEY=sk-ant-...
```

Optionally set `LATTICE_OWNER=YourName` in `.env` so answers are phrased for you.

---

## Use it

```bash
npm run pull          # sign in once, pull your last 30 days
npm run capture       # capture knowledge from your most recent 100 (a cheap test)
npm run brain         # see what was captured
npm run capture:all   # once you're happy, capture from everything
npm run ask           # open the chat window in your browser
```

`npm run pull` opens your browser for a one-time Google sign-in and saves a local
token, so you won't sign in again. Re-run `pull` any time to fetch what's new.

---

## Optional: build a desktop app

You can package Lattice as a real Mac app with its own window and dock icon:

```bash
npm run dist
```

The app appears under `dist/` (e.g. `dist/mac-arm64/Lattice.app`). Because it's
unsigned (a private app doesn't need a paid Apple developer account), the first
launch needs a right-click -> **Open** -> **Open**. After that, drag it to your
Applications folder.

The packaged app stores its data in `~/Library/Application Support/Lattice`. On
first launch it imports an existing brain from a `lattice-local` or `lattice`
folder in your home or Desktop if it finds one.

Note: building the app rebuilds the database engine for the app. If a terminal
command later complains about `NODE_MODULE_VERSION`, run `npm rebuild
better-sqlite3` to fix it for the terminal.

---

## Costs

Pulling and asking are cheap. Capturing runs your email through Claude: a cheap
model triages everything, a stronger model extracts from the survivors. For a
typical month of email this is on the order of a dollar or two on your own API
key. `capture` (test mode) shows you the quality first; `capture:all` confirms
before it runs.

## Privacy

- Google access is **read-only**. Lattice cannot send, change, or delete anything.
- Your email, calendar, captured knowledge, API key, and Google tokens are all
  stored in local files on your machine and are never uploaded anywhere.
- `.env`, `credentials.json`, `token.json`, and the database are excluded from git
  by `.gitignore`. Never commit them.

## How it's built

Node + SQLite, the official Google APIs client, and the Anthropic SDK. The ask
layer is a small agent with three tools (search captured knowledge, search raw
email/calendar, open one item) that answers in second person and cites its
sources. The optional desktop app is an Electron wrapper around the same engine.

## License

MIT. See [LICENSE](LICENSE).
