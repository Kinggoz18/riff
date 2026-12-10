import { isAspectRatio, parseReferenceUse, type AspectRatio, type ReferenceUse } from "@riff/core";

/** A picture brought on Home to start a plan from: how the plan attaches it, how it is shown, and the picture behind it. */
export type PlanPicture = { use: ReferenceUse; name: string; thumb: string | null; assetId?: string | null };
/** What a plan started on Home brings with its idea: its pictures, and the film's shape when they make it clear. */
export type PlanMedia = { pictures: PlanPicture[]; aspect: AspectRatio | null };

const KEY = "riff.planner.media";
/** A start older than this is someone else's, or an old tab's: it is dropped, never applied by surprise. */
const WINDOW_MS = 60_000;

/**
 * Home sends the pictures it holds along with the idea it queues for Planner. They belong to that idea only: Planner takes
 * them when it opens with the same idea, soon after. With nothing brought, any earlier media is cleared.
 */
export function queuePlanMedia(idea: string, media: PlanMedia) {
  try {
    if (!media.pictures.length) { sessionStorage.removeItem(KEY); return; }
    sessionStorage.setItem(KEY, JSON.stringify({ idea, at: Date.now(), pictures: media.pictures, aspect: media.aspect }));
  } catch { /* storage blocked: the plan starts from words alone */ }
}

/** Reads and clears what Home sent with `idea`. Null when it sent nothing for that idea, or too long ago. */
export function takePlanMedia(idea: string, now = Date.now()): PlanMedia | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const saved = JSON.parse(raw) as { idea?: unknown; at?: unknown; pictures?: unknown; aspect?: unknown };
    if (saved.idea !== idea || typeof saved.at !== "number" || now - saved.at < 0 || now - saved.at > WINDOW_MS || !Array.isArray(saved.pictures)) return null;
    const pictures = saved.pictures.flatMap((row): PlanPicture[] => {
      const rec = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
      const use = parseReferenceUse(rec.use);
      return use ? [{ use, name: typeof rec.name === "string" ? rec.name.slice(0, 80) : "Picture", thumb: typeof rec.thumb === "string" && rec.thumb.startsWith("/api/media/") ? rec.thumb : null, assetId: typeof rec.assetId === "string" && rec.assetId ? rec.assetId : null }] : [];
    });
    return pictures.length ? { pictures, aspect: isAspectRatio(saved.aspect) ? saved.aspect : null } : null;
  } catch { return null; }
}
