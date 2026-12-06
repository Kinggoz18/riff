import { iso, parseSavedVoice, systemClock, type Clock, type SavedVoice } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

/** The saved voices of cast members, by Library person. See `SavedVoice`. */
export class VoiceStore {
  constructor(private readonly db: AppDatabase, private readonly clock: Clock = systemClock) {}

  get(ownerId: string, key: string): SavedVoice | null {
    const row = this.db.prepare("SELECT voice_json FROM cast_voices WHERE key = ? AND owner_id = ?").get(key, ownerId) as { voice_json: string } | undefined;
    if (!row) return null;
    try { return parseSavedVoice(JSON.parse(row.voice_json)); } catch { return null; }
  }

  save(voice: Omit<SavedVoice, "updatedAt">): SavedVoice {
    const saved: SavedVoice = { ...voice, updatedAt: iso(this.clock.now()) };
    this.db.prepare("INSERT INTO cast_voices (key, owner_id, voice_json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET owner_id = excluded.owner_id, voice_json = excluded.voice_json, updated_at = excluded.updated_at")
      .run(saved.key, saved.ownerId, JSON.stringify(saved), saved.updatedAt);
    return saved;
  }

  /** Remembers the voice id a provider made from this sample, so it is made once. */
  remember(ownerId: string, key: string, endpoint: string, voiceId: string): SavedVoice | null {
    const voice = this.get(ownerId, key);
    return voice ? this.save({ ...voice, made: { ...voice.made, [endpoint]: voiceId } }) : null;
  }

  delete(ownerId: string, key: string): void {
    this.db.prepare("DELETE FROM cast_voices WHERE key = ? AND owner_id = ?").run(key, ownerId);
  }
}
