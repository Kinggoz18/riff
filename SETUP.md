# Set up Riff (for agents)

These steps are written for an AI agent (Claude Code, Codex, Cursor or similar) setting up Riff on the user's computer. Follow them in order. Each step says how to tell it worked. Stop and ask the user when a step says so; never guess a key, a path or a paid choice.

Riff is source-available and free for non-commercial use (see `LICENSE` and `COMMERCIAL.md`). If the user plans to use Riff for a business, tell them about `COMMERCIAL.md` before you go on.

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

Use `npm ci`, never `npm install`: it installs exactly what the lockfile says. It works when it ends without `ERR!` lines.

## 4. Try the demo (no keys, nothing paid)

```sh
npm run dev
```

It prints a local address, usually `http://localhost:3000`. Give it to the user. The demo uses a fake provider: it replays recorded results and never calls a paid service. In the first-run setup, the user enters `fake-token` for both provider keys and picks local disk.

Stop the dev server (Ctrl+C) before the next step.

## 5. Set up for real use

Ask the user first: this step downloads a face landmark model and a Chromium browser (a few hundred MB) and builds the app.

```sh
npm run setup
npm run doctor
```

- `npm run setup` ends with `Ready. Run: npm start`.
- `npm run doctor` checks Node, disk, the data folder, the encryption key and the media tools. Report anything it prints as a problem to the user, with the fix it suggests.

Then start the app:

```sh
npm start
```

It prints `Open http://127.0.0.1:<port>` and opens the browser. The port is the first free one from 3000 to 3010.

## 6. Provider keys and storage (the user does this)

The user pastes their own provider keys in Settings, Keys, and presses Test. **Never ask for keys in chat, never type keys for the user, and never put keys in a file.** Keys are saved encrypted on this computer.

For live video, the user also sets up an S3-compatible bucket in Settings, Storage, and presses Test.

## 7. Connect the user's AI app (MCP)

Riff's MCP server runs with `node scripts/mcp.mjs` over stdin and stdout; no port opens. Use the checkout's full path in place of `/path/to/riff`. Ask the user which app they use, then add one entry:

- **Claude Code:**

  ```sh
  claude mcp add --env RIFF_DATA_DIR=/path/to/riff/data --transport stdio riff -- node /path/to/riff/scripts/mcp.mjs
  ```

- **Codex:**

  ```sh
  codex mcp add riff --env RIFF_DATA_DIR=/path/to/riff/data -- node /path/to/riff/scripts/mcp.mjs
  ```

- **Claude Desktop, Cursor and other apps with an `mcpServers` file:** add this block to the app's MCP file (Claude Desktop: `claude_desktop_config.json`; Cursor: `.cursor/mcp.json` or `~/.cursor/mcp.json`). VS Code uses the same block with `"type": "stdio"` added, under `servers` in `.vscode/mcp.json`.

  ```json
  {
    "mcpServers": {
      "riff": {
        "command": "node",
        "args": ["/path/to/riff/scripts/mcp.mjs"],
        "env": { "RIFF_DATA_DIR": "/path/to/riff/data" }
      }
    }
  }
  ```

The app's Settings, Extensions, Connect apps shows the same entry with the real paths filled in.

To check the connection, call the `estimate` tool from the user's AI app. Reading the library and prices always works. Starting paid jobs (`create_job`) stays off until the user turns it on in Settings, Advanced. Never turn it on for them. Every paid job needs `maxUsd` and an idempotency key.

## Done

Tell the user:

- the address Riff runs at and how to start it again (`npm start` from the checkout);
- that the demo (`npm run dev`) never spends money and live runs show a price before each paid step;
- that Planner, Riff's own guided Recast modes and scene blocking are still Work in progress (the README lists them);
- where their files are: the `data` folder in the checkout, unless `RIFF_DATA_DIR` says otherwise.

## If something fails

- `npm ci` fails: check the Node version (step 1) and run it again. Do not delete `package-lock.json` or switch to `npm install`.
- `npm run setup` cannot download the face model: check the internet connection and run it again.
- Port in use: `npm start` picks the next free port from 3000 to 3010. If all are busy, ask the user to close something on those ports.
- Anything else: run `npm run doctor` and show the user what it says.
