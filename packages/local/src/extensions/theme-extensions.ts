import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILT_IN_THEMES, DEFAULT_THEME_ID, parseTheme, RIFF_DARK, type Theme } from "@riff/core";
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
 * The chosen theme. Riff Dark and Riff Light ship with Riff and can't be removed, so they are there even where their
 * extensions were never installed (a build with extensions off). When the chosen theme is gone (its extension was removed)
 * or was never set: Riff Dark.
 */
export function resolveTheme(dataDir: string, id: string | null): ListedTheme {
  const { themes } = discoverThemes(dataDir);
  const builtIn = (wanted: string | null): ListedTheme | undefined => {
    const theme = BUILT_IN_THEMES.find((row) => row.id === wanted);
    return theme ? { ...theme, source: theme.id, bundled: true } : undefined;
  };
  return themes.find((row) => row.id === id) ?? builtIn(id) ?? themes.find((row) => row.id === DEFAULT_THEME_ID) ?? { ...RIFF_DARK, source: RIFF_DARK.id, bundled: true };
}
