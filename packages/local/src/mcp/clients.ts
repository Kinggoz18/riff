/**
 * How each AI app adds Riff's MCP server, with this install's own paths filled in. Settings (Connect apps), the launcher's
 * `--print` and the docs' examples all come from here, so the five apps' entries never drift apart.
 *
 * Each app's syntax follows its own current docs:
 * - Claude Code: `claude mcp add [options] <name> -- <command> [args...]`, with at least one option between `--env` and the name.
 * - Claude Desktop: `mcpServers` in `claude_desktop_config.json`, read when the app starts.
 * - Cursor: `mcpServers` in `~/.cursor/mcp.json`, or an install link carrying the server's own entry, base64 then URL-encoded.
 * - Codex: `codex mcp add <name> --env KEY=VALUE -- <command> [args...]`; the CLI, the IDE extension and the desktop app share it.
 * - VS Code: `mcpServers` in the Copilot user file `~/.copilot/mcp-config.json`, with `type` and `tools`.
 */

export type McpEntry = { command: string; args: string[]; env: Record<string, string> };

export const MCP_CLIENT_IDS = ["claude-code", "claude-desktop", "cursor", "codex", "vscode"] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

export type McpClientBlock = {
  id: McpClientId;
  label: string;
  /** A command to run in a terminal, or an entry to add to a file. */
  kind: "command" | "file";
  /** Where the text goes, in a few words. */
  where: string;
  text: string;
  /** A link that adds the server in one click, for an app that has one. */
  link?: { label: string; href: string };
};

/** The name every app lists Riff under. */
export const MCP_SERVER_NAME = "riff";

type Platform = "darwin" | "win32" | "linux" | (string & {});

/** One argument for a terminal: bare when it is plain, quoted otherwise. Windows terminals take double quotes; macOS and Linux shells take single quotes. */
export function shellArg(value: string, platform: Platform): string {
  if (platform === "win32") return /^[\w@%+=:,./\\-]+$/.test(value) ? value : `"${value.replace(/"/g, '\\"')}"`;
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

/** A command as lines: macOS and Linux shells continue a line with a backslash; Windows gets one line. */
function commandText(lines: string[], platform: Platform): string {
  return lines.join(platform === "win32" ? " " : " \\\n  ");
}

function envFlags(env: Record<string, string>, platform: Platform): string[] {
  return Object.entries(env).map(([key, value]) => `--env ${shellArg(`${key}=${value}`, platform)}`);
}

function commandLine(entry: McpEntry, platform: Platform): string {
  return [entry.command, ...entry.args].map((part) => shellArg(part, platform)).join(" ");
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** The server's own entry for Cursor, as its install link carries it: base64 of the JSON, then URL-encoded. */
export function cursorInstallLink(entry: McpEntry): string {
  const config = Buffer.from(JSON.stringify({ type: "stdio", ...entry }), "utf8").toString("base64");
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${MCP_SERVER_NAME}&config=${encodeURIComponent(config)}`;
}

/** Every app's block, in the order Settings shows them. */
export function mcpClientBlocks(entry: McpEntry, platform: Platform): McpClientBlock[] {
  const name = MCP_SERVER_NAME;
  const server = { command: entry.command, args: entry.args, env: entry.env };
  return [
    {
      id: "claude-code",
      label: "Claude Code",
      kind: "command",
      where: "Run it in a terminal.",
      text: commandText(["claude mcp add --scope user", ...envFlags(entry.env, platform), `--transport stdio ${name}`, `-- ${commandLine(entry, platform)}`], platform),
    },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      kind: "file",
      where: "Paste it in Settings, Developer, Edit Config, then reopen Claude.",
      text: json({ mcpServers: { [name]: server } }),
    },
    {
      id: "cursor",
      label: "Cursor",
      kind: "file",
      where: "Add it to Cursor, or paste it in ~/.cursor/mcp.json.",
      text: json({ mcpServers: { [name]: { type: "stdio", ...server } } }),
      link: { label: "Add to Cursor", href: cursorInstallLink(entry) },
    },
    {
      id: "codex",
      label: "Codex",
      kind: "command",
      where: "Run it in a terminal.",
      text: commandText([`codex mcp add ${name}`, ...envFlags(entry.env, platform), `-- ${commandLine(entry, platform)}`], platform),
    },
    {
      id: "vscode",
      label: "VS Code",
      kind: "file",
      where: "Paste it in ~/.copilot/mcp-config.json.",
      text: json({ mcpServers: { [name]: { type: "stdio", ...server, tools: ["*"] } } }),
    },
  ];
}
