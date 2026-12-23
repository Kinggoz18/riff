import { personChoices, type Id, type PersonChoices, type Preferences } from "@riff/core";
import type { SettingsStore } from "./settings-store.js";

/**
 * A person's Models level and Quality: what they saved with their account, else what the service gives everyone. Where
 * the service runs on one active provider, it comes with them, so every job queued with these choices is stamped with it (the other one, while
 * that one is down and the service offers both).
 */
export async function readPersonChoices(prefs: Preferences, settings: SettingsStore, ownerId: Id): Promise<PersonChoices> {
  const [tier, qa] = await Promise.all([prefs.get(ownerId, "modelTier"), prefs.get(ownerId, "qaMode")]);
  const provider = settings.getWorkingProvider();
  return { ...personChoices({ tier, qa }, settings.getChoiceDefaults()), ...(provider ? { provider } : {}) };
}
