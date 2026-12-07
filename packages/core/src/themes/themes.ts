import { invalidInput } from "../errors.js";

/** The colours a theme sets. Every one is a CSS variable in `globals.css`; nothing else can be themed. */
export const THEME_TOKENS = [
  "--bg", "--surface", "--surface-2",
  /** Panes, menus and dialogs. */
  "--surface-3",
  "--hairline", "--line", "--text", "--muted",
  "--volt", "--hot", "--steel", "--amber", "--peach", "--blood", "--steel-text", "--blood-text",
  /** Text on amber, peach, volt and hot fills (buttons and badges). */
  "--on-accent",
  /** Text on pink fills. Pink as text on a light page has to be dark, so this one can flip to white. */
  "--on-hot",
  "--chrome",
  /** Behind an open dialog, and the shadow under floating panels. Both are used see-through. */
  "--scrim", "--shadow",
] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number];
export type ThemeScheme = "dark" | "light";
export type Theme = { id: string; label: string; scheme: ThemeScheme; tokens: Record<ThemeToken, string> };

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const GRADIENT = /^linear-gradient\(\s*\d{1,3}deg\s*(?:,\s*#[0-9a-f]{3,6}\s+\d{1,3}%\s*){2,6}\)$/i;

export const RIFF_DARK: Theme = {
  id: "riff-dark",
  label: "Riff Dark",
  scheme: "dark",
  tokens: {
    "--bg": "#0A0A0C", "--surface": "#141418", "--surface-2": "#1C1C22", "--surface-3": "#24242C", "--hairline": "#2A2A33", "--line": "#676770", "--text": "#F2F2F5", "--muted": "#9A9AA8",
    "--volt": "#7CFF3A", "--hot": "#FF3FA4", "--steel": "#5B7C99", "--amber": "#FFB020", "--peach": "#F59A4A", "--blood": "#E0201B",
    "--steel-text": "#8FB0CC", "--blood-text": "#FF6A5E", "--on-accent": "#000000", "--on-hot": "#000000",
    "--chrome": "linear-gradient(180deg, #EDEFF4 0%, #C9CEDA 35%, #8E96A8 60%, #3A4152 100%)",
    "--scrim": "#000000", "--shadow": "#000000",
  },
};

export const RIFF_LIGHT: Theme = {
  id: "riff-light",
  label: "Riff Light",
  scheme: "light",
  tokens: {
    "--bg": "#F4F4F7", "--surface": "#FFFFFF", "--surface-2": "#E9E9EF", "--surface-3": "#FAFAFC", "--hairline": "#CFCFD9", "--line": "#6A6A76", "--text": "#121217", "--muted": "#545460",
    "--volt": "#46B31C", "--hot": "#C2117A", "--steel": "#4A6A86", "--amber": "#FFB020", "--peach": "#F59A4A", "--blood": "#C41A16",
    "--steel-text": "#2F5675", "--blood-text": "#B3140F", "--on-accent": "#000000", "--on-hot": "#FFFFFF",
    "--chrome": "linear-gradient(180deg, #4A5062 0%, #2E3342 35%, #1B1F2B 60%, #0C0E14 100%)",
    "--scrim": "#121217", "--shadow": "#3A3A48",
  },
};

export const BUILT_IN_THEMES: readonly Theme[] = [RIFF_DARK, RIFF_LIGHT];
export const DEFAULT_THEME_ID = RIFF_DARK.id;

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const n = Number.parseInt(full, 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Pairs that must read: text sizes need 4.5, borders 3. The same bar the e2e axe check holds the dark theme to. */
const PAIRS: ReadonlyArray<[ThemeToken, ThemeToken, number, string]> = [
  ["--text", "--bg", 4.5, "text on the background"], ["--text", "--surface", 4.5, "text on panels"], ["--text", "--surface-2", 4.5, "text on raised panels"], ["--text", "--surface-3", 4.5, "text on panes and dialogs"],
  ["--muted", "--bg", 4.5, "quiet text on the background"], ["--muted", "--surface", 4.5, "quiet text on panels"], ["--muted", "--surface-2", 4.5, "quiet text on raised panels"], ["--muted", "--surface-3", 4.5, "quiet text on panes and dialogs"],
  ["--line", "--bg", 3, "borders on the background"], ["--line", "--surface", 3, "borders on panels"],
  ["--hot", "--bg", 4.5, "pink text on the background"], ["--hot", "--surface", 4.5, "pink text on panels"],
  ["--steel-text", "--surface", 4.5, "blue text on panels"], ["--blood-text", "--surface", 4.5, "red text on panels"],
  ["--on-accent", "--amber", 4.5, "button text on amber"], ["--on-accent", "--peach", 4.5, "button text on peach"], ["--on-accent", "--volt", 4.5, "badge text on volt"], ["--on-hot", "--hot", 4.5, "label text on pink"],
];

/** The first pair that does not read, or null. */
export function failingContrast(tokens: Record<ThemeToken, string>): { pair: string; ratio: number; need: number } | null {
  for (const [fg, bg, need, name] of PAIRS) {
    const ratio = contrastRatio(tokens[fg], tokens[bg]);
    if (ratio < need) return { pair: name, ratio: Math.round(ratio * 100) / 100, need };
  }
  return null;
}

/**
 * Reads one theme from a manifest. Only the listed tokens, only colours (and the one gradient), and a theme that does not
 * pass the contrast bar is refused with the pair that fails. Tokens left out come from the built-in theme of the same scheme.
 */
export function parseTheme(raw: unknown, opts: { allowBundledId?: boolean } = {}): Theme {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The theme is not valid.", "Use an object with an id, a label, a scheme and tokens.");
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === "string" ? row.id.trim() : "";
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(id)) throw invalidInput("The theme id is not valid.", "Use lowercase letters, numbers and dashes.");
  if (!opts.allowBundledId && BUILT_IN_THEMES.some((t) => t.id === id)) throw invalidInput(`The theme id ${id} is already used.`, "Give the theme its own id.");
  const scheme: ThemeScheme | null = row.scheme === "light" ? "light" : row.scheme === "dark" ? "dark" : null;
  if (!scheme) throw invalidInput(`Theme ${id} must say whether it is dark or light.`, "Set scheme to dark or light.");
  const label = typeof row.label === "string" && row.label.trim() ? row.label.trim().slice(0, 30) : id;
  const base = scheme === "light" ? RIFF_LIGHT.tokens : RIFF_DARK.tokens;
  const given = row.tokens && typeof row.tokens === "object" && !Array.isArray(row.tokens) ? (row.tokens as Record<string, unknown>) : {};
  const tokens = { ...base };
  for (const [name, value] of Object.entries(given)) {
    if (!(THEME_TOKENS as readonly string[]).includes(name)) throw invalidInput(`Theme ${id}: ${name} is not a token a theme can set.`, "Use only the listed tokens.");
    if (typeof value !== "string" || !(name === "--chrome" ? GRADIENT.test(value) : HEX.test(value))) throw invalidInput(`Theme ${id}: ${name} is not a valid ${name === "--chrome" ? "gradient" : "colour"}.`, name === "--chrome" ? "Use linear-gradient(180deg, #aaa 0%, #bbb 100%)." : "Use a hex colour such as #0a0a0c.");
    tokens[name as ThemeToken] = value;
  }
  const fail = failingContrast(tokens);
  if (fail) throw invalidInput(`Theme ${id} is hard to read: ${fail.pair} is ${fail.ratio}:1, needs ${fail.need}:1.`, "Change those two colours.");
  return { id, label, scheme, tokens };
}

/**
 * What a scheme sets beside the colours: `color-scheme`, and on a light page the wordmark in dark ink in place of the silver
 * one (`globals.css` shows the silver one unless told).
 */
export function schemeCss(scheme: ThemeScheme): string {
  return scheme === "light" ? "color-scheme:light;--wordmark-silver:none;--wordmark-ink:inline;" : `color-scheme:${scheme};`;
}

/** The CSS that applies a theme. The default theme needs none: it is what `globals.css` already says. */
export function themeCss(theme: Theme): string {
  if (theme.id === DEFAULT_THEME_ID) return "";
  const body = THEME_TOKENS.map((name) => `${name}:${theme.tokens[name]};`).join("");
  return `:root{${body}${schemeCss(theme.scheme)}}`;
}
