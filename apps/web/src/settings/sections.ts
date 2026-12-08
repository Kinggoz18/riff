import { billingRouteHidden, engagementRouteHidden, keyRouteHidden, linkState, mcpRouteHidden, budgetRouteHidden, ownSettingsRouteHidden } from "@riff/core";
import { deployment } from "@/brand";

export const SETTINGS_SECTIONS = [
  { id: "account", href: "/settings/account", label: "Account" },
  { id: "plan", href: "/settings/plan", label: "Plan" },
  { id: "email", href: "/settings/email", label: "Email" },
  { id: "keys", href: "/settings/keys", label: "Keys" },
  { id: "appearance", href: "/settings/appearance", label: "Appearance" },
  { id: "storage", href: "/settings/storage", label: "Storage" },
  { id: "models", href: "/settings/models", label: "Models" },
  { id: "quality", href: "/settings/quality", label: "Quality" },
  { id: "budget", href: "/settings/budget", label: "Budget" },
  { id: "extensions", href: "/settings/extensions", label: "Extensions" },
  { id: "connect", href: "/settings/connect", label: "Connect apps" },
  { id: "advanced", href: "/settings/advanced", label: "Advanced" },
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]["id"];

/**
 * The sections this deployment has: a section whose page belongs to a hidden tool is left out, so is Plan where
 * nobody pays Riff, Keys where the service holds the keys, Email where the build sends none of its own, Account where
 * nobody signs in, Budget where the caps are fixed, Storage and Advanced where the service owns the settings (their pages are not built there), and Connect apps where AI apps reach Riff on the person's own computer instead (Extensions has it
 * there) (`deployment.ts`).
 */
export const SHOWN_SETTINGS_SECTIONS = SETTINGS_SECTIONS.filter((section) => linkState(deployment, section.href) !== "hidden" && !billingRouteHidden(deployment, section.href) && !keyRouteHidden(deployment, section.href) && !engagementRouteHidden(deployment, section.href) && !mcpRouteHidden(deployment, section.href) && !budgetRouteHidden(deployment, section.href) && !ownSettingsRouteHidden(deployment, section.href) && (section.id !== "account" || deployment.identity === "accounts"));

export function settingsSectionFromPath(path: string): SettingsSection {
  const hit = SETTINGS_SECTIONS.find((s) => path === s.href || path.startsWith(`${s.href}/`));
  return hit?.id ?? "keys";
}
