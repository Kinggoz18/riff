import { iso, parseSavedVoice, systemClock, type Clock, type SavedVoice, type SavedVoices } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

/** Saved voices, whatever database keeps them. */
export type VoiceStore = SavedVoices;

/** The saved voices of cast members, by Library person, in the local database. See `SavedVoice`. */
export class SqliteVoiceStore implements SavedVoices {
  constructor(private readonly db: AppDatabase, private readonly clock: Clock = systemClock) {}

  async get(ownerId: string, key: string): Promise<SavedVoice | null> {
    return this.read(ownerId, key);
  }

  private read(ownerId: string, key: string): SavedVoice | null {
    const row = this.db.prepare("SELECT voice_json FROM cast_voices WHERE key = ? AND owner_id = ?").get(key, ownerId) as { voice_json: string } | undefined;
    if (!row) return null;
    try { return parseSavedVoice(JSON.parse(row.voice_json)); } catch { return null; }
  }

  async save(voice: Omit<SavedVoice, "updatedAt">): Promise<SavedVoice> {
    return this.write(voice);
  }

  private write(voice: Omit<SavedVoice, "updatedAt">): SavedVoice {
    const saved: SavedVoice = { ...voice, updatedAt: iso(this.clock.now()) };
    this.db.prepare("INSERT INTO cast_voices (key, owner_id, voice_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET owner_id = excluded.owner_id, voice_json = excluded.voice_json, updated_at = excluded.updated_at")
      .run(saved.key, saved.ownerId, JSON.stringify(saved), saved.updatedAt);
    return saved;
  }

  /** Remembers the voice id a provider made from this sample, so it is made once. */
  async remember(ownerId: string, key: string, endpoint: string, voiceId: string): Promise<SavedVoice | null> {
    const voice = this.read(ownerId, key);
    return voice ? this.write({ ...voice, made: { ...voice.made, [endpoint]: voiceId } }) : null;
  }

  async delete(ownerId: string, key: string): Promise<void> {
    this.db.prepare("DELETE FROM cast_voices WHERE key = ? AND owner_id = ?").run(key, ownerId);
  }
}
