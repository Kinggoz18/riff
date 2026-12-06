/**
 * The live bench spends money, so it refuses to start unless every one of these holds: the live flag was given on purpose,
 * a call cap was given and the run fits inside it, and an approval written by the owner names this run and that cap.
 * Nothing here sends a request; it only says whether a live run may begin.
 */
export type LiveApproval = { runId: string; capCalls: number; approvedBy: string };

export type LiveBenchAsk = {
  live: boolean;
  runId: string;
  /** Requests the run would make: one per shot per model. */
  calls: number;
  capCalls: number | null;
  approval: LiveApproval | null;
};

export function liveBenchGate(ask: LiveBenchAsk): { ok: true } | { ok: false; reason: string } {
  if (!ask.live) return { ok: false, reason: "Live runs need --live. Without it the bench runs offline and spends nothing." };
  if (ask.capCalls === null || !Number.isInteger(ask.capCalls) || ask.capCalls < 1) return { ok: false, reason: "Live runs need a call cap (--cap N)." };
  if (ask.calls > ask.capCalls) return { ok: false, reason: `This run would make ${ask.calls} requests, over the cap of ${ask.capCalls}. Pick fewer briefs or models, or a higher cap.` };
  const a = ask.approval;
  if (!a || !a.approvedBy.trim()) return { ok: false, reason: "Live runs need the owner's written approval for this run (approval.json beside the scoreboard)." };
  if (a.runId !== ask.runId) return { ok: false, reason: `The approval is for run ${a.runId}, not ${ask.runId}.` };
  if (a.capCalls !== ask.capCalls) return { ok: false, reason: `The approval allows ${a.capCalls} requests; the cap given is ${ask.capCalls}.` };
  return { ok: true };
}

/** Reads an approval file's contents; anything that is not a complete approval reads as none. */
export function parseLiveApproval(raw: unknown): LiveApproval | null {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!r || typeof r.runId !== "string" || typeof r.approvedBy !== "string" || typeof r.capCalls !== "number") return null;
  return { runId: r.runId, approvedBy: r.approvedBy, capCalls: r.capCalls };
}
