import { personChoices, type Id, type PersonChoices, type Preferences } from "@riff/core";
import type { SettingsStore } from "./settings-store.js";

/** A person's Models level and Quality: what they saved with their account, else what the service gives everyone. */
export async function readPersonChoices(prefs: Preferences, settings: SettingsStore, ownerId: Id): Promise<PersonChoices> {
  const [tier, qa] = await Promise.all([prefs.get(ownerId, "modelTier"), prefs.get(ownerId, "qaMode")]);
  return personChoices({ tier, qa }, settings.getChoiceDefaults());
}
