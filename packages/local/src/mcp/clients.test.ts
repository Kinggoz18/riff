import { describe, expect, it } from "vitest";
import { cursorInstallLink, MCP_CLIENT_IDS, MCP_REMOTE_CLIENT_IDS, mcpClientBlocks, mcpRemoteBlocks, shellArg, type McpEntry } from "./clients.js";

const entry: McpEntry = { command: "/usr/local/bin/node", args: ["/srv/sam/riff/scripts/mcp.mjs"], env: { RIFF_DATA_DIR: "/srv/sam/riff/data" } };
const spaced: McpEntry = { command: "/srv/Sam Lee/.fnm/node", args: ["/srv/Sam Lee/My Apps/riff/scripts/mcp.mjs"], env: { RIFF_DATA_DIR: "/srv/Sam Lee/My Apps/riff/data" } };
const windows: McpEntry = { command: "C:\\Program Files\\nodejs\\node.exe", args: ["C:\\Users\\sam\\riff\\scripts\\mcp.mjs"], env: { RIFF_DATA_DIR: "C:\\Users\\sam\\riff\\data" } };

/** Splits a POSIX command line the way a shell would, for the quoting the blocks use. */
function posixWords(line: string): string[] {
  const words: string[] = [];
  let word = "";
  let quoted = false;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === "'") quoted = false;
      else word += c;
    } else if (c === "'") { quoted = true; started = true; }
    else if (c === "\\" && line[i + 1] === "\n") i++;
    else if (c === "\\" && i + 1 < line.length) { word += line[++i]; started = true; }
    else if (c === " " || c === "\n") { if (started) words.push(word); word = ""; started = false; }
    else { word += c; started = true; }
  }
  if (started) words.push(word);
  return words;
}

describe("MCP client blocks", () => {
  it("gives one block per app, in order, each carrying the real paths", () => {
    const blocks = mcpClientBlocks(entry, "darwin");
    expect(blocks.map((b) => b.id)).toEqual([...MCP_CLIENT_IDS]);
    for (const block of blocks) {
      expect(block.text).toContain("/srv/sam/riff/scripts/mcp.mjs");
      expect(block.text).toContain("/srv/sam/riff/data");
      expect(block.text).toContain("/usr/local/bin/node");
      expect(block.where.length).toBeGreaterThan(0);
    }
  });

  it("writes Claude Code's command with an option between --env and the name, and the server after --", () => {
    const text = mcpClientBlocks(spaced, "darwin").find((b) => b.id === "claude-code")!.text;
    const words = posixWords(text);
    expect(words.slice(0, 5)).toEqual(["claude", "mcp", "add", "--scope", "user"]);
    const env = words.indexOf("--env");
    expect(words[env + 1]).toBe("RIFF_DATA_DIR=/srv/Sam Lee/My Apps/riff/data");
    expect(words[env + 2]).toBe("--transport");
    expect(words.slice(words.indexOf("--") - 1)).toEqual(["riff", "--", spaced.command, spaced.args[0]]);
  });

  it("writes Codex's command with --env after the name and the server after --", () => {
    const words = posixWords(mcpClientBlocks(spaced, "linux").find((b) => b.id === "codex")!.text);
    expect(words).toEqual(["codex", "mcp", "add", "riff", "--env", "RIFF_DATA_DIR=/srv/Sam Lee/My Apps/riff/data", "--", spaced.command, spaced.args[0]]);
  });

  it("writes each app's file entry as valid JSON in that app's shape", () => {
    const blocks = Object.fromEntries(mcpClientBlocks(windows, "win32").map((b) => [b.id, b]));
    const server = { command: windows.command, args: windows.args, env: windows.env };
    expect(JSON.parse(blocks["claude-desktop"]!.text)).toEqual({ mcpServers: { riff: server } });
    expect(JSON.parse(blocks.cursor!.text)).toEqual({ mcpServers: { riff: { type: "stdio", ...server } } });
    expect(JSON.parse(blocks.vscode!.text)).toEqual({ mcpServers: { riff: { type: "stdio", ...server, tools: ["*"] } } });
    expect(JSON.parse(blocks.antigravity!.text)).toEqual({ mcpServers: { riff: server } });
  });

  it("puts a long command on several lines in macOS and Linux shells, and on one line for Windows", () => {
    const mac = mcpClientBlocks(entry, "darwin").find((b) => b.id === "claude-code")!.text;
    expect(mac.split("\n")).toEqual([
      "claude mcp add --scope user \\",
      "  --env RIFF_DATA_DIR=/srv/sam/riff/data \\",
      "  --transport stdio riff \\",
      "  -- /usr/local/bin/node /srv/sam/riff/scripts/mcp.mjs",
    ]);
    expect(mcpClientBlocks(windows, "win32").every((b) => b.kind === "file" || !b.text.includes("\n"))).toBe(true);
  });

  it("quotes Windows paths with double quotes and leaves plain ones bare", () => {
    const text = mcpClientBlocks(windows, "win32").find((b) => b.id === "claude-code")!.text;
    expect(text).toContain(`-- "C:\\Program Files\\nodejs\\node.exe" C:\\Users\\sam\\riff\\scripts\\mcp.mjs`);
    expect(text).toContain("--env RIFF_DATA_DIR=C:\\Users\\sam\\riff\\data");
    expect(shellArg("plain/path-1.mjs", "darwin")).toBe("plain/path-1.mjs");
    expect(shellArg("it's here", "darwin")).toBe(`'it'\\''s here'`);
    expect(posixWords(shellArg("it's here", "darwin"))).toEqual(["it's here"]);
  });

  it("gives Cursor an install link that carries the server's own entry", () => {
    const link = mcpClientBlocks(spaced, "darwin").find((b) => b.id === "cursor")!.link!;
    expect(link.label).toBe("Add to Cursor");
    expect(link.href).toBe(cursorInstallLink(spaced));
    const url = new URL(link.href);
    expect(url.protocol).toBe("cursor:");
    expect(url.searchParams.get("name")).toBe("riff");
    const config = JSON.parse(Buffer.from(url.searchParams.get("config")!, "base64").toString("utf8"));
    expect(config).toEqual({ type: "stdio", command: spaced.command, args: spaced.args, env: spaced.env });
  });

  it("gives each app the online endpoint's address, with no key and nothing secret in it", () => {
    const url = "https://mcp.example.test/mcp";
    const blocks = mcpRemoteBlocks(url, "darwin");
    expect(blocks.map((b) => b.id)).toEqual([...MCP_REMOTE_CLIENT_IDS]);
    for (const block of blocks) {
      expect(block.text).toContain(url);
      expect(block.text).not.toMatch(/Bearer|riff_|token/i);
    }
    const byId = Object.fromEntries(blocks.map((b) => [b.id, b]));
    expect(byId.claude!.text).toBe(url);
    expect(posixWords(byId["claude-code"]!.text)).toEqual(["claude", "mcp", "add", "--scope", "user", "--transport", "http", "riff", url]);
    expect(posixWords(byId.codex!.text)).toEqual(["codex", "mcp", "add", "riff", "--url", url]);
    expect(JSON.parse(byId.cursor!.text)).toEqual({ mcpServers: { riff: { url } } });
    expect(JSON.parse(Buffer.from(new URL(byId.cursor!.link!.href).searchParams.get("config")!, "base64").toString("utf8"))).toEqual({ url });
    expect(JSON.parse(byId.vscode!.text)).toEqual({ mcpServers: { riff: { type: "http", url, tools: ["*"] } } });
    // Antigravity reads a server on the web as serverUrl, and signs the person in itself.
    expect(JSON.parse(byId.antigravity!.text)).toEqual({ mcpServers: { riff: { serverUrl: url } } });
  });
});
