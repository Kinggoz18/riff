import { RIFF_DARK, RIFF_LIGHT, THEME_TOKENS, schemeCss, themeCss, type Theme } from "./themes.js";

/**
 * How Riff looks: following the device, or always light, or always dark. It is the same saved choice as the theme a theme
 * extension picks (one value, `theme`), so Appearance and Themes never disagree: Light is Riff Light, Dark is Riff Dark, and
 * System is the one value that is not a theme's id.
 */
export const APPEARANCES = ["system", "light", "dark"] as const;
export type Appearance = (typeof APPEARANCES)[number];

/** The saved theme value that follows the device. */
export const SYSTEM_THEME = "system";
/** What Riff looks like before anyone picks: dark. System and Light are a choice. */
export const DEFAULT_APPEARANCE_CHOICE = RIFF_DARK.id;

/** The theme each fixed appearance is. */
export const APPEARANCE_THEME_IDS: Readonly<Record<Exclude<Appearance, "system">, string>> = { light: RIFF_LIGHT.id, dark: RIFF_DARK.id };

/** The appearance a saved theme value is, or null for a theme of the person's own (from a theme extension). */
export function appearanceOf(choice: string | null | undefined): Appearance | null {
  if (!choice) return appearanceOf(DEFAULT_APPEARANCE_CHOICE);
  if (choice === SYSTEM_THEME) return "system";
  if (choice === APPEARANCE_THEME_IDS.light) return "light";
  if (choice === APPEARANCE_THEME_IDS.dark) return "dark";
  return null;
}

/** The saved theme value for an appearance. */
export function appearanceChoice(appearance: Appearance): string {
  return appearance === "system" ? SYSTEM_THEME : APPEARANCE_THEME_IDS[appearance];
}

export function isAppearance(value: unknown): value is Appearance {
  return typeof value === "string" && (APPEARANCES as readonly string[]).includes(value);
}

/**
 * The CSS that follows the device: the dark theme, and the light one inside `prefers-color-scheme: light`. The browser picks
 * before the first paint and again whenever the device switches, so there is no script and no flash.
 */
export function systemThemeCss(light: Theme, dark: Theme): string {
  const body = THEME_TOKENS.map((name) => `${name}:${light.tokens[name]};`).join("");
  return `${themeCss(dark)}@media (prefers-color-scheme: light){:root{${body}${schemeCss("light")}}}`;
}
