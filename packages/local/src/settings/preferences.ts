import { assertPreferenceValue, SINGLE_USER, type Id, type PreferenceKey, type Preferences, type SettingsBackend } from "@riff/core";

/**
 * Preferences in the local settings table. The free app's one person keeps them under the plain key, where they have
 * always been; any other owner's go under `person:<owner>:<key>`, so owners never share one.
 */
export class SettingsPreferences implements Preferences {
  constructor(private readonly backend: SettingsBackend) {}

  private key(ownerId: Id, key: PreferenceKey): string {
    return ownerId === SINGLE_USER.id ? key : `person:${ownerId}:${key}`;
  }

  async get(ownerId: Id, key: PreferenceKey): Promise<string | null> {
    const raw = this.backend.get(this.key(ownerId, key));
    return typeof raw === "string" && raw.length > 0 ? raw : null;
  }

  async set(ownerId: Id, key: PreferenceKey, value: string | null): Promise<void> {
    assertPreferenceValue(value);
    this.backend.set(this.key(ownerId, key), value);
  }
}
