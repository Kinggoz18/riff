import { linkState } from "@riff/core";
import { deployment } from "@/brand";

export const SETTINGS_SECTIONS = [
  { id: "keys", href: "/settings/keys", label: "Keys" },
  { id: "storage", href: "/settings/storage", label: "Storage" },
  { id: "models", href: "/settings/models", label: "Models" },
  { id: "quality", href: "/settings/quality", label: "Quality" },
  { id: "budget", href: "/settings/budget", label: "Budget" },
  { id: "extensions", href: "/settings/extensions", label: "Extensions" },
  { id: "advanced", href: "/settings/advanced", label: "Advanced" },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["id"];

/** The sections this deployment has: a section whose page belongs to a hidden tool is left out (`deployment.ts`). */
export const SHOWN_SETTINGS_SECTIONS = SETTINGS_SECTIONS.filter((section) => linkState(deployment, section.href) !== "hidden");

export function settingsSectionFromPath(path: string): SettingsSection {
  const hit = SETTINGS_SECTIONS.find((s) => path === s.href || path.startsWith(`${s.href}/`));
  return hit?.id ?? "keys";
}
