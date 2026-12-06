import { existsSync, realpathSync } from "node:fs";
import { delimiter, join } from "node:path";

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The node an app's entry should name. Apps opened from the Dock or the Start menu do not get the terminal's PATH, so the
 * entry names node by its full path. A link on PATH that leads to this same node (Homebrew's `/opt/homebrew/bin/node`) is
 * preferred because it survives an upgrade; a path that lasts only as long as one terminal (fnm's multishells) is skipped.
 */
export function stableNodePath(opts: { path?: string; execPath?: string; platform?: string } = {}): string {
  const execPath = opts.execPath ?? process.execPath;
  const platform = opts.platform ?? process.platform;
  const target = real(execPath);
  const name = platform === "win32" ? "node.exe" : "node";
  const sep = platform === "win32" ? ";" : delimiter;
  for (const dir of (opts.path ?? process.env.PATH ?? process.env.Path ?? "").split(sep)) {
    if (!dir || dir.includes("fnm_multishells")) continue;
    const candidate = join(dir, name);
    if (existsSync(candidate) && real(candidate) === target) return candidate;
  }
  return execPath;
}
