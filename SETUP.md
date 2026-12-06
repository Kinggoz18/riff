# Set up Riff (for agents)

These steps are written for an AI agent (Claude Code, Codex, Cursor or similar) setting up Riff on the user's computer. Follow them in order. Each step says how to tell it worked. Stop and ask the user when a step says so; never guess a key, a path or a paid choice.

Riff is source-available and free for non-commercial use (see `LICENSE` and `COMMERCIAL.md`). If the user plans to use Riff for a business, tell them about `COMMERCIAL.md` before you go on.

Two commands below keep running until they are stopped: `npm run dev` and `npm start`. Start them in the background, read the address they print, and go on. Every other command ends by itself.

## 1. Check the tools

Run:

```sh
node --version
npm --version
git --version
```

- Node must be **22.13 or newer**. If it is older or missing, stop and ask the user to install Node 22.13 or newer (for example from nodejs.org, or with fnm, brew or winget). Do not install it without asking.
- npm comes with Node. Git must be present.
- Riff needs about 2 GB of free disk space.

## 2. Get the code

If the user is already inside a Riff checkout (it has `SETUP.md` and `packages/core`), skip this step. Otherwise ask where to put it, then:

```sh
git clone https://github.com/Kinggoz18/riff.git riff
cd riff
```

Every command below runs from the checkout's root folder.

## 3. Install

```sh
npm ci
```

Use `npm ci`, never `npm install`: it installs exactly what the lockfile says. It takes a minute or two and works when it ends with `found 0 vulnerabilities` and no `ERR!` lines.

## 4. Try the demo (no keys, nothing paid)

Start it in the background:

```sh
npm run dev
```

Once it is ready it prints a `Local:` line with the address, usually `http://localhost:3000`. Give that address to the user. The demo uses a fake provider: it replays recorded results and never calls a paid service. In the first-run setup in the browser, the user types `fake-token` in both key fields (API key, then Fal key under Optional Fal key), keeps files on this computer, and presses Done. The demo needs both: its models are split between the two providers.

Stop the dev server (end the process you started) before the next step.

## 5. Set up for real use

Ask the user first: this step downloads a face landmark model and a Chromium browser (a few hundred MB) and builds the app. It takes several minutes, so allow it at least 15 minutes before you call it stuck.

```sh
npm run setup
```

It ends with `Ready. Run: npm start`. Then start the app in the background:

```sh
npm start
```

It prints `Open http://127.0.0.1:<port>` and opens the browser. The port is the first free one from 3000 to 3010.

## 6. Provider keys and storage (the user does this)

The user pastes their own provider keys in Settings, Keys, and presses Test. If they tried the demo, their real keys replace its `fake-token` ones. **Never ask for keys in chat, never type keys for the user, and never put keys in a file.** Keys are saved encrypted on this computer.

For live video, the user also sets up an S3-compatible bucket in Settings, Storage, and presses Test.

When the user says the keys are saved, run:

```sh
npm run doctor
```

It checks Node, disk, the data folder, the encryption key, the media tools, the MCP server, the face model, the pinned models and the bucket, and ends with `OK`. The model check reads each provider's model list with the saved key; it makes nothing and costs nothing. Report each `Problem:` or `Warning:` line to the user, with the `Fix:` line under it. Before keys are saved it stops at `No API key is saved.`, which is expected.

## 7. Connect the user's AI app (MCP)

Riff's MCP server runs over stdin and stdout; no port opens. The app the user picks starts it when it needs it.

First check that it starts:

```sh
node scripts/mcp.mjs --check
```

It prints `Riff's MCP server works.` and the tool names. Then ask the user which app they use, and print that app's entry, with this checkout's own paths already filled in:

```sh
node scripts/mcp.mjs --print claude-code
```

The app names are `claude-code`, `claude-desktop`, `cursor`, `codex` and `vscode`. Run `node scripts/mcp.mjs --print` with no name to see all of them. The first line (on stderr) says where the entry goes; the rest is the entry itself. Use it as printed: it names node by its full path, because apps opened from the Dock or the Start menu do not get the terminal's PATH.

- **Claude Code** and **Codex:** the entry is a command. Run it. Check with `claude mcp list` or `codex mcp list`: `riff` is listed. A Claude Code or Codex session that is already open sees the new tools after it restarts.
- **Claude Desktop**, **Cursor** and **VS Code:** the entry is JSON for one file. Add the `riff` entry under `mcpServers` in that file and keep every other server in it; create the file if it does not exist.
  - Claude Desktop: `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, `%APPDATA%\Claude\claude_desktop_config.json` on Windows. Ask the user to quit Claude Desktop and open it again.
  - Cursor: `~/.cursor/mcp.json`. The printed `Add to Cursor` link does the same in one click if the user opens it.
  - VS Code: `~/.copilot/mcp-config.json`, the Copilot user file.

The app's Settings, Extensions, Connect apps shows the same entries, with a Copy button for each app.

To check the connection, ask the user to call the `estimate` tool from their AI app. Reading the library and prices always works. Starting paid jobs (`create_job`) stays off until the user turns it on in Settings, Advanced. Never turn it on for them. Every paid job needs `maxUsd` and an idempotency key. Jobs started from another app render while Riff is running (`npm start`).

## Done

Tell the user:

- the address Riff runs at and how to start it again (`npm start` from the checkout);
- that the demo (`npm run dev`) never spends money and live runs show a price before each paid step;
- that Planner, Riff's own guided Recast modes and scene blocking are still under development (the README lists them);
- where their files are: the `data` folder in the checkout, unless `RIFF_DATA_DIR` says otherwise;
- which AI app is connected, and that paid jobs from it stay off until they turn them on.

## If something fails

- `npm ci` fails: check the Node version (step 1) and run it again. Do not delete `package-lock.json` or switch to `npm install`.
- `npm run setup` cannot download the face model: check the internet connection and run it again.
- Port in use: `npm start` picks the next free port from 3000 to 3010. If all are busy, ask the user to close something on those ports.
- The AI app says the Riff server failed to start: run `node scripts/mcp.mjs --check` and show the user what it prints. If the app shows a log, the server's messages are there; it never prints anything but protocol on stdout.
- Anything else: run `npm run doctor` and show the user what it says.
