import { RiffError, plannerProjectOf, type JobQueue } from "@riff/core";

const state = globalThis as typeof globalThis & { riffToolDispatch?: Set<string> };
const locks = state.riffToolDispatch ??= new Set<string>();

/** Serialize UI dispatches, then consult durable jobs before allowing another run. */
export async function withToolWork<T>(queue: JobQueue, ownerId: string, tool: "generate" | "recast" | "avatars" | "planner", work: () => Promise<T>, projectId?: string): Promise<T> {
  const key = `${ownerId}:${tool}${tool === "planner" ? `:${projectId ?? ""}` : ""}`;
  const conflict = () => new RiffError("conflict", "This tool already has a job working.", "Wait for it to finish, or cancel that job.");
  if (locks.has(key)) throw conflict();
  locks.add(key);
  try {
    let cursor: string | undefined;
    do {
      const page = await queue.list({ ownerId, ...(tool === "planner" ? {} : { kind: tool === "recast" ? ["recast"] : ["image", "video"] }), status: ["queued", "running"] }, { limit: 200, ...(cursor ? { cursor } : {}) });
      for (const job of page.items) {
        const payload = job.payload as Record<string, unknown>;
        const belongs = tool === "planner" ? plannerProjectOf(payload) === projectId : tool === "recast" || (tool === "avatars" ? Boolean(payload.avatarId) : !payload.avatarId && !payload.shotId && !payload.castSheet && !(Array.isArray(payload.panelShotIds) && payload.panelShotIds.length));
        if (belongs) throw conflict();
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return await work();
  } finally { locks.delete(key); }
}
