import type { HarnessVerdict, Job, JobQueue, QaPayload, QaResult, Repository, VerdictChoice, VideoPayload } from "@riff/core";
import type { QaStore } from "./store.js";

/** The take's scores as the harness stores them: the three QA axes, realism, and one 0/1 per checked spec field. */
export function verdictScores(opts: { saved: { identity: number; style: number; motion: number } | null; scored: QaResult | null }): HarnessVerdict["scores"] {
  const out: HarnessVerdict["scores"] = {};
  if (opts.saved) { out.identity = opts.saved.identity; out.style = opts.saved.style; out.motion = opts.saved.motion; }
  if (opts.scored?.adherence) {
    for (const [field, v] of Object.entries(opts.scored.adherence)) out[`adherence.${field}`] = v === true ? 1 : v === false ? 0 : null;
  }
  if (opts.scored) out.realism = typeof opts.scored.realism === "number" ? opts.scored.realism : null;
  return out;
}

/**
 * Records what the person (or an automatic reshoot) did with a take, with the take's QA scores and any mark-up note.
 * A failure here never changes the take.
 */
export async function recordTakeVerdict(opts: {
  repository: Repository;
  queue: JobQueue;
  qa: QaStore;
  ownerId: string;
  jobId: string;
  verdict: VerdictChoice;
  note?: string;
  promptHash: (text: string) => string;
  now?: () => string;
}): Promise<void> {
  try {
    const job = await opts.queue.get(opts.jobId);
    if (!job || job.ownerId !== opts.ownerId || (job.kind !== "video" && job.kind !== "image")) return;
    const payload = job.payload as { specHash?: string; model?: string; prompt?: string; layout?: { specHash?: string; rendererVersion?: number } };
    const generationId = (job.result as { generationId?: string } | null)?.generationId ?? null;
    const saved = generationId ? await opts.qa.latestForGeneration(generationId) : null;
    let scored: QaResult | null = null;
    const page = await opts.queue.list({ ownerId: opts.ownerId, kind: ["qa"] }, { limit: 200 });
    const match = page.items.filter((row: Job) => (row.payload as QaPayload).sourceJobId === opts.jobId && row.status === "succeeded").sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    if (match) scored = match.result as QaResult | null;
    await opts.repository.recordVerdict({
      id: `vrd_${opts.jobId}_${opts.verdict}`,
      ownerId: opts.ownerId,
      takeId: opts.jobId,
      // A blocked take records its scene and renderer too, so pass rates for blocked and plain shots on the same model stay apart.
      specHash: payload.layout ? `${payload.specHash ?? ""}|layout:${payload.layout.specHash ?? ""}:r${payload.layout.rendererVersion ?? 0}` : payload.specHash ?? "",
      model: payload.model ?? "",
      promptHash: opts.promptHash(payload.prompt ?? ""),
      scores: verdictScores({ saved, scored }),
      verdict: opts.verdict,
      note: (opts.note ?? "").slice(0, 500),
      createdAt: (opts.now ?? (() => new Date().toISOString()))(),
    });
  } catch (e) {
    console.error("[riff] verdict not recorded", e);
  }
}

export type { VideoPayload };
