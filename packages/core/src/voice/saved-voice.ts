import type { CastItem } from "../harness/memory.js";

/**
 * The voice a cast member keeps. A short sample cut from a line the person approved, and the fixed words that
 * describe it. Every later talking shot of that person sends it: as the sample where the model takes one, as a voice
 * bound to their character where the model binds one, else as the words, the same every time.
 */
export type SavedVoice = {
  /** The Library person (reference, avatar or asset id), or `cast:<project>:<cast>` for someone in one project only. */
  key: string;
  ownerId: string;
  /** The audio asset holding the sample; null when only the words are saved. */
  assetId: string | null;
  durationMs: number;
  /** The fixed description (accent, age, pitch, pace), sent word for word to a model that takes no voice. */
  words: string;
  /** "approved": cut from a line the person approved. "person": they chose the sound themselves. */
  by: "approved" | "person";
  /** Voice ids a provider made from this sample, by the endpoint that made them. Cleared when the sample changes. */
  made?: Record<string, string>;
  updatedAt: string;
};

/** A sample this long is enough to tell a voice by: approved lines are added to a shorter one until it is. */
export const VOICE_SAMPLE_ENOUGH_MS = 8000;
/** The longest sample kept. A model's own limit, read from its schema, trims what is sent. */
export const VOICE_SAMPLE_MAX_MS = 30_000;
/** Silence left either side of the speech in a sample, and between two lines joined into one. */
export const VOICE_SAMPLE_PAD_MS = 80;
export const VOICE_SAMPLE_GAP_MS = 250;

/** Where a cast member's voice is kept: with their Library person when they have one, so it travels; else with the project. */
export function voiceKey(item: Pick<CastItem, "id" | "sourceId">, projectId: string): string {
  return item.sourceId?.trim() || `cast:${projectId}:${item.id}`;
}

export function parseSavedVoice(raw: unknown): SavedVoice | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.key !== "string" || !r.key || typeof r.ownerId !== "string") return null;
  const made = r.made && typeof r.made === "object" && !Array.isArray(r.made) ? Object.fromEntries(Object.entries(r.made as Record<string, unknown>).filter((row): row is [string, string] => typeof row[1] === "string" && Boolean(row[1]))) : {};
  return {
    key: r.key,
    ownerId: r.ownerId,
    assetId: typeof r.assetId === "string" && r.assetId ? r.assetId : null,
    durationMs: typeof r.durationMs === "number" && Number.isFinite(r.durationMs) && r.durationMs > 0 ? Math.round(r.durationMs) : 0,
    words: typeof r.words === "string" ? r.words.replace(/\s+/g, " ").trim().slice(0, 240) : "",
    by: r.by === "person" ? "person" : "approved",
    ...(Object.keys(made).length ? { made } : {}),
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : "",
  };
}
