/** A clip or photo brought on Home, already in Assets, to go on a new edit's timeline in the order it was brought. */
export type EditStartItem = { assetId: string; name: string; kind: "image" | "video" };

const KEY = "riff.editor.start";
/** A start older than this is an old tab's: it is dropped, never laid on a timeline by surprise. */
const WINDOW_MS = 60_000;

/** Home hands the Editor what to lay on the new project's timeline, for that project only. */
export function queueEditStart(projectId: string, items: EditStartItem[]) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ projectId, at: Date.now(), items })); }
  catch { /* storage blocked: the Editor opens on the empty project */ }
}

/**
 * Reads and clears what Home sent for `projectId`. Null when it sent nothing for this project, or too long ago; a start for
 * another project is left for that project's Editor while it is fresh.
 */
export function takeEditStart(projectId: string, now = Date.now()): EditStartItem[] | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { projectId?: unknown; at?: unknown; items?: unknown };
    const fresh = typeof saved.at === "number" && now - saved.at >= 0 && now - saved.at <= WINDOW_MS;
    if (fresh && saved.projectId !== projectId) return null;
    sessionStorage.removeItem(KEY);
    if (!fresh || !Array.isArray(saved.items)) return null;
    const items = saved.items.flatMap((row): EditStartItem[] => {
      const rec = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
      if (typeof rec.assetId !== "string" || !rec.assetId || (rec.kind !== "image" && rec.kind !== "video")) return [];
      return [{ assetId: rec.assetId, name: typeof rec.name === "string" && rec.name.trim() ? rec.name.trim().slice(0, 80) : rec.kind === "image" ? "Photo" : "Clip", kind: rec.kind }];
    });
    return items.length ? items : null;
  } catch { return null; }
}
