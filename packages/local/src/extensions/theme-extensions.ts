import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_THEME_ID, parseTheme, RIFF_DARK, type Theme } from "@riff/core";
import { bundledExtensionIds } from "./bundled-install.js";
import { EXTENSIONS_DIR, MANIFEST_FILE } from "./provider-extensions.js";

export type ListedTheme = Theme & { /** The extension folder it comes from. */ source: string; /** It ships with Riff. */ bundled: boolean };

/**
 * Themes from the installed theme extensions: `<dataDir>/extensions/<id>/riff-extension.json` with `kind: "theme"` and
 * `contributes.themes`. Riff Dark and Riff Light are two such extensions that ship with the app; a person can remove them
 * and use their own. A theme extension is tokens only: colours Riff applies, no code. A theme that cannot be read or is
 * hard to read is refused with the reason.
 */
export function discoverThemes(dataDir: string): { themes: ListedTheme[]; warnings: string[] } {
  const themes: ListedTheme[] = [];
  const warnings: string[] = [];
  const root = join(dataDir, EXTENSIONS_DIR);
  if (!existsSync(root)) return { themes, warnings };
  const bundled = new Set(bundledExtensionIds());
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    let raw: { kind?: unknown; contributes?: { themes?: unknown } };
    try {
      raw = JSON.parse(readFileSync(join(root, entry.name, MANIFEST_FILE), "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") warnings.push(`${entry.name}: ${MANIFEST_FILE} is not valid JSON.`);
      continue;
    }
    if (raw?.kind !== "theme") continue;
    const list = Array.isArray(raw.contributes?.themes) ? (raw.contributes!.themes as unknown[]) : [];
    for (const item of list) {
      try {
        const isBundled = bundled.has(entry.name) && (item as { id?: unknown })?.id === entry.name;
        const theme = parseTheme(item, { allowBundledId: isBundled });
        if (themes.some((row) => row.id === theme.id)) throw new Error(`the theme id ${theme.id} is already used`);
        themes.push({ ...theme, source: entry.name, bundled: isBundled });
      } catch (e) {
        warnings.push(`${entry.name}: ${e instanceof Error ? e.message : "not readable"}`);
      }
    }
  }
  return { themes, warnings };
}

/**
 * The chosen theme. When it is gone (its extension was removed) or was never set: Riff Dark if it is installed, else the first
 * installed theme, else Riff Dark's colours, which `globals.css` already carries, so the app always has a theme.
 */
export function resolveTheme(dataDir: string, id: string | null): ListedTheme {
  const { themes } = discoverThemes(dataDir);
  return themes.find((row) => row.id === id) ?? themes.find((row) => row.id === DEFAULT_THEME_ID) ?? themes[0] ?? { ...RIFF_DARK, source: "", bundled: true };
}
