# Riff

Riff is an AI video studio that runs on your computer. Write a shot, make stills and clips, reuse your characters, recast a video, then trim and export a cut. You connect your own model providers and pay them directly. Your files stay on your disk, or in an S3-compatible bucket you choose.

[Website](https://riffstudioai.com) · [Get the free app](https://riffstudioai.com/free-app) · [Guide](https://riffstudioai.com/guide) · [AI video MCP server](https://riffstudioai.com/tools/video-mcp-server) · [Riff Online](https://riffstudioai.com/online)

![Home, with one prompt box and the starting formats](apps/web/public/guide/home.webp)
![Editor, with the timeline and its tools](apps/web/public/guide/editor.webp)

## License in plain English

Riff is **source-available and free for non-commercial use**. It uses the [PolyForm Noncommercial License 1.0.0](LICENSE). It is not an open-source license.

- **Free:** personal projects, study, research, hobby work, and use by charities, schools, public research bodies and government.
- **Needs a license:** any commercial use, such as using Riff in a business, for paid client work, or inside a product or service you sell. See [COMMERCIAL.md](COMMERCIAL.md), or use [Riff Online](https://riffstudioai.com/online).
- **You may** read, change and share the code under the same terms. Keep the license and the `Required Notice` line with any copy.

The [LICENSE](LICENSE) file is the legal text. This summary does not replace it.

## Set up with your agent

Paste this into Claude Code, Codex or Cursor:

> Set up Riff from https://github.com/Kinggoz18/riff following SETUP.md

[SETUP.md](SETUP.md) has steps an agent can follow without guessing. [llms.txt](llms.txt) is a short map of the repo for language models.

## Requirements

- macOS, Windows or Linux, with about 4 GB of free disk space and a browser.
- Internet access for the first install. Media tools are bundled.
- For live model calls: a provider key and a reachable bucket. The demo needs neither.
- To install by hand: Node.js 22.13 or newer with npm, and Git.

## Install

<!-- install:start -->
macOS and Linux (Terminal):

```sh
curl -fsSL https://riffstudioai.com/install.sh | sh
```

Windows (PowerShell):

```powershell
irm https://riffstudioai.com/install.ps1 | iex
```
<!-- install:end -->

The installer puts Riff in `~/.riff` (`%LOCALAPPDATA%\Riff` on Windows) and adds the `riff` command. It uses your Node.js if it is 22.13 or newer, and otherwise downloads Node.js 22 into that folder, with no admin rights. It downloads the latest release from GitHub, checks its SHA-256 checksum, then installs and builds it, which takes several minutes. It sends nothing about you or your computer anywhere. You can read [install.sh](install.sh) and [install.ps1](install.ps1) first.

- `riff` starts Riff and opens it in your browser.
- `riff demo` starts the local demo, which replays recorded takes: no keys, nothing paid.
- `riff update` installs the latest release. Your projects and files stay in `~/.riff/data`.
- `riff uninstall` removes Riff, and asks before it deletes your projects. Download caches that npm and ffmpeg-static share with other Node.js tools stay where they are (`~/.npm`, and `ffmpeg-static-nodejs` in your user cache folder); delete them if nothing else uses them.

## Install by hand and run the local demo

To change Riff's code, or to run it from a Git checkout:

<!-- install-by-hand:start -->
```sh
git clone https://github.com/Kinggoz18/riff.git riff
cd riff
npm ci
npm run dev
```
<!-- install-by-hand:end -->

Open the local address the app prints. In the first-run setup, type `fake-token` in both key fields (API key, then Fal key under Optional Fal key), keep files on this computer, and press Done. The demo replays recorded text, image and video results and makes no paid calls. The costs it shows exercise the ledger and spend nothing. `npm run dev`, unit tests and browser tests always use the fake provider, even when a real key is saved.

The install blocks above come from `docs/install.mjs`. After changing that file, run `node scripts/readme-install.mjs`.

## Add provider keys

Paste keys in Settings, Keys, and test each connection there. Keys are saved encrypted on this computer. The Test button reads the model list and schemas without making any media.

For live calls from a checkout, run `npm run setup`, then `npm start`. Setup downloads the face landmark model and builds the app. The installer has done both, so there `riff` is all you run. Set up and test an S3-compatible bucket in Settings, Storage. Automatic reshoots and retries stay off unless you turn them on. Every paid step shows its price first.

## Tools

- **Home:** one prompt box, starting formats and your recent projects.
- **Create:** video and images, with cast, references, camera moves and style packs.
- **Planner:** a brief or a script becomes shots, pictures, draft clips and one joined cut, with formats, a voice track, sound effects and music.
- **Editor:** a timeline of clips and photos with trim, text you drag into place (three fonts, four styles), photo and clip overlays you move and resize on the picture, sound, generative edits, Remove background, Compare and export; a photo exports as a video or as a picture (PNG, JPEG or WebP, at its own size or a feed or story size).
- **Recast:** keeps a clip's motion and swaps who or what is in it. The one-step H3 Recast is a normal mode.
- **Assets:** everything you upload and make, and the cast members you reuse.
- **History:** every take, its model and its cost. Settings, Budget sets call and retry caps.
- **Explore:** works made in Riff, with the prompt and settings behind each, and a page for every tool and feature.

Open `/guide` in the app for each tool, and for how a model is picked and which limits follow from it.

### Under development

These tools ship in the free app and work, but they are still being built. Results and settings may change between versions. The app itself shows no mark for this.

- **Riff's own guided Recast:** Transfer, Swap, Restyle and Motion guide, the route that builds a motion guide, masks and a scene description piece by piece.
- **Scene blocking:** the 3D layout in Editor, Fix.

Bug reports for these tools are welcome.

## Connect Riff to your AI app (MCP)

Your AI app can write the script, and Riff films it. Tell it the film you want: it writes the scenes, hands them to the Planner, shows you the plan and what each step costs, and makes the pictures, the clips and the joined cut when you say so. The film is in your Planner the whole time, so you can change anything there too. It can also make single pictures and clips, and change the ones you have.

Riff has a local MCP server. Your AI app starts it with `node scripts/mcp.mjs` and talks to it over stdin and stdout. No port opens. Reading your library, films and prices is always allowed. Starting paid jobs is off until you turn it on in Settings, Advanced; each paid job then needs a `maxUsd` limit and an idempotency key. Jobs started from another app render while Riff is running.

The quickest way: open Settings, Extensions, Connect apps, pick your app and copy its entry. The paths are already yours. From a terminal, `riff mcp` prints the same entries for an install made by the installer, and in a checkout the launcher does:

```sh
node scripts/mcp.mjs --check
node scripts/mcp.mjs --print claude-code
```

`--check` starts the server once and lists its tools. `--print` takes `claude-code`, `claude-desktop`, `cursor`, `codex`, `vscode` or `antigravity`, or nothing for all of them.

Below, replace `/path/to/riff` with the full path of your checkout and `/path/to/node` with the full path of node (`node -p process.execPath` prints it). Apps opened from the Dock or the Start menu do not get your terminal's PATH, so a bare `node` may not be found.

**Claude Code**

```sh
claude mcp add --scope user \
  --env RIFF_DATA_DIR=/path/to/riff/data \
  --transport stdio riff \
  -- /path/to/node /path/to/riff/scripts/mcp.mjs
```

`--scope user` makes Riff available in every project. Check with `claude mcp list`.

**Claude Desktop**

In Settings, Developer, choose Edit Config. That opens `claude_desktop_config.json` (`~/Library/Application Support/Claude/` on macOS, `%APPDATA%\Claude\` on Windows). Add `riff` under `mcpServers`, save, then quit and reopen Claude.

```json
{
  "mcpServers": {
    "riff": {
      "command": "/path/to/node",
      "args": ["/path/to/riff/scripts/mcp.mjs"],
      "env": { "RIFF_DATA_DIR": "/path/to/riff/data" }
    }
  }
}
```

**Cursor**

Add this to `~/.cursor/mcp.json` for every project, or `.cursor/mcp.json` for one. Connect apps also has an Add to Cursor button that does it in one click.

```json
{
  "mcpServers": {
    "riff": {
      "type": "stdio",
      "command": "/path/to/node",
      "args": ["/path/to/riff/scripts/mcp.mjs"],
      "env": { "RIFF_DATA_DIR": "/path/to/riff/data" }
    }
  }
}
```

**Codex**

Codex in the terminal, its editor extension and the ChatGPT desktop app share one setting:

```sh
codex mcp add riff \
  --env RIFF_DATA_DIR=/path/to/riff/data \
  -- /path/to/node /path/to/riff/scripts/mcp.mjs
```

Or add this to `~/.codex/config.toml`:

```toml
[mcp_servers.riff]
command = "/path/to/node"
args = ["/path/to/riff/scripts/mcp.mjs"]

[mcp_servers.riff.env]
RIFF_DATA_DIR = "/path/to/riff/data"
```

**VS Code**

Add this to `~/.copilot/mcp-config.json`, the Copilot user file. For one workspace, put the same block in `.mcp.json` at its root.

```json
{
  "mcpServers": {
    "riff": {
      "type": "stdio",
      "command": "/path/to/node",
      "args": ["/path/to/riff/scripts/mcp.mjs"],
      "env": { "RIFF_DATA_DIR": "/path/to/riff/data" },
      "tools": ["*"]
    }
  }
}
```

**Antigravity**

In Antigravity, open Manage MCP Servers, then View raw config (`~/.gemini/config/mcp_config.json`), and add:

```json
{
  "mcpServers": {
    "riff": {
      "command": "/path/to/node",
      "args": ["/path/to/riff/scripts/mcp.mjs"],
      "env": { "RIFF_DATA_DIR": "/path/to/riff/data" }
    }
  }
}
```

**What your AI app can use**

Always on:

| Tool | What it does |
| --- | --- |
| `list_assets`, `get_asset` | Your library, with the film and shot each file was made for and where it is on this computer; and the people, products, places and styles you saved. |
| `get_film` | A film in the Planner: its scenes and shots with their words, lines, seconds and model, how far each picture and clip is and why one failed, the joined cut, and what each step that is left costs. |
| `estimate`, `job_status` | What a job costs before it runs, and how one is doing. |

Once paid jobs are on:

| Tool | What it does |
| --- | --- |
| `plan_film` | Plans a film from a script or an idea, with the choices the Planner offers: kind of film, style, genre, shape, length, quality, model and a cast from your library. A script's lines stay word for word. |
| `edit_plan` | Changes a plan for free: a shot's words, lines, seconds, model or cut, the pictures it starts and ends on, who is in it and how they look, shots added, split or taken out, captions, an end card and music. |
| `make_film` | Makes one step of a film: pictures, clips, sounds, music, the joined cut (free) or HD, for the whole film, chosen shots or one scene. |
| `create_job`, `reshoot` | One picture or clip, at the quality or on the model you name; or a take made again, on the model picked for it. |
| `edit_clip` | The Editor's generative edits on a whole clip or a part of it, except Voiceover and Lip sync, which need your own word that the voice or face may be used. |
| `improve_take`, `remove_background`, `recast_video` | The Improve fixes (how it looks, how it moves, a free cut or hold); a background taken out of a picture or a clip; and Recast, on the one-step Recast model. |
| `cancel_job` | Stops a job that waits its turn, or everything still waiting for a film. |

Every tool that can spend says its price first and starts nothing above the `maxUsd` it is given. The same request sent twice is made, and paid for, once.

## Extensions and local models

All of these are set up from Settings, Extensions, and explained in the in-app guide.

- **Local models:** give the address of a model server on this computer, pick its models and say what each one does. Nothing is sent to a provider and nothing is paid for.
- **Providers with code:** a folder under `extensions/` in the data folder, with a `riff-extension.json` and the module it names. It runs in its own process and stays off until you turn it on.
- **Themes:** a folder with a `riff-extension.json` of colours. Riff refuses a theme that is hard to read.
- **Tools from other apps:** paste an MCP server's entry, tick its tools and run them from the page.

## Project layout

| Path | What is there |
| --- | --- |
| `packages/core` | Domain types, model adapters, catalog, estimates and interface contracts. No I/O. |
| `packages/local` | SQLite repository, queue, storage, worker and media processing on one computer. |
| `apps/web` | The studio app and the in-app guide. |
| `scripts` | Setup, start, doctor, build, the MCP entry and the hygiene checks. |
| `docs/ARCHITECTURE.md` | Interfaces and extension points. |
| `docs/agents/` | Short recipes for common changes. |

## Checks

```sh
npx playwright install chromium
npm run check
npm run e2e
```

Install Chromium once: the scene-blocking unit tests and the browser tests both use it. `npm run check` runs type checks, lint, unit tests, the hygiene gate and `npm audit`. Browser checks start a separate fake-provider app on port 3001 (set `E2E_PORT` to use another). Git hooks run the hygiene gate before each commit.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Open an issue before a pull request, and sign the [CLA](CLA.md). Agents working in this repo follow [AGENTS.md](AGENTS.md). Report security problems privately, as [SECURITY.md](SECURITY.md) explains. Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Third-party software

Riff installs its dependencies from npm, each under its own license. `ffmpeg-static` (GPL-3.0-or-later) downloads a GPL build of ffmpeg the first time setup, `npm run dev`, a build or the tests need it, and `ffprobe-static` carries ffprobe builds in its npm package. Neither binary is part of this repository.

## License

[PolyForm Noncommercial 1.0.0](LICENSE). Commercial use needs a separate license: see [COMMERCIAL.md](COMMERCIAL.md).
