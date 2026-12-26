import { missingProviderMessage, JSON_ONLY_LINE, refusedForNow, resolveRole, FRAME_SAMPLE_MAX, isRiffError, parsePictureCheck, pictureCheckPrompt, PICTURE_CHECK_SKIPPED, QA_PAID_TIMEOUT_MS, type ClaimedJob, type Clock, type ImageSlot, type JobQueue, type PictureCheckKind, type PictureFault, type Storage, type UsageMeter } from "@riff/core";
import type { clientForRole as defaultClientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { Ledger } from "../ledger/reservations.js";
import type { AgentLog } from "../ledger/agent-log.js";
import { describeVision, visionModelInfo } from "./describe.js";

/** How long a check waits before asking again a model that turned it away. */
/**
 * How long a check waits before asking again when the checking model turns it away for now, one wait per try. Several
 * pictures are checked at once, and one short wait left most of a film's pictures unchecked on a busy provider (six
 * of nine; with three waits, two of six). The last wait is a full minute, the usual length of a provider's rate window.
 */
export const CHECK_RETRY_WAITS_MS = [3000, 12000, 30000, 60000] as const;
export const CHECK_RETRY_MS = CHECK_RETRY_WAITS_MS[0];

/**
 * One cheap look at a finished Planner still: fixed yes/no questions, with the cast's own pictures alongside to compare
 * faces against, as many as the checking model takes. `faults` is null when the check did not run or could not be read,
 * with a note saying why; it never fails the picture's job.
 */
export async function checkPicture(opts: {
  job: ClaimedJob;
  picturePath: string;
  kind: PictureCheckKind;
  people: number | null;
  /** How those look in it who are meant to look different from their own pictures. */
  changed?: readonly string[];
  /** The words ask for more than one of somebody. */
  copies?: boolean;
  /** The pictures this still was made from; each person's first picture is sent with it. */
  slots: readonly ImageSlot[];
  projectId: string | null;
  deps: { queue: JobQueue; settings: SettingsStore; secrets: SecretBox; storage: Storage; usage: UsageMeter; ledger: Ledger; log: AgentLog; clock: Clock; clientFor?: typeof defaultClientForRole };
  heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => Promise<unknown>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  startedAt: number;
  signal: AbortSignal;
}): Promise<{ faults: PictureFault[] | null; note?: string }> {
  const noted = (reason: string, detail: Record<string, unknown> = {}) => opts.deps.log.append({ jobId: opts.job.id, projectId: opts.projectId, actor: "runner", action: "picture_check_unread", detail: { reason, ...detail } });
  try {
    // A missing key is known before anything is sent, so no later refusal can be mistaken for one.
    if (!opts.deps.clientFor) { const pick = resolveRole(opts.deps.settings.getModelRoles(), "qaVision"); if (!opts.deps.secrets.getText(pick.provider)) return { faults: null, note: PICTURE_CHECK_SKIPPED.noKey }; }
    const seen = new Set<string>();
    const faces = opts.kind === "shot" ? opts.slots.filter((slot) => { const key = slot.characterSource ?? slot.url; if (slot.role !== "identity" || seen.has(key)) return false; seen.add(key); return true; }) : [];
    // The checking model's own picture limit; Riff's sample size only when it lists none. One place is the still itself.
    const info = await visionModelInfo({ role: "qaVision", settings: opts.deps.settings, secrets: opts.deps.secrets, clientFor: opts.deps.clientFor });
    const sent = faces.slice(0, Math.max(0, (info.pictureRoom ?? FRAME_SAMPLE_MAX) - 1));
    const ask = { kind: opts.kind, people: opts.people, castPictures: sent.length, ...(opts.changed?.length ? { changed: opts.changed } : {}), ...(opts.copies ? { copies: true } : {}) };
    const look = (prompt: string, checkpointKey: string) => describeVision(
      {
        jobId: opts.job.id, ownerId: opts.job.ownerId, projectId: opts.projectId, role: "qaVision", prompt,
        framePaths: [opts.picturePath], frameLabels: ["The picture being checked"], referenceSlots: sent.map((slot) => ({ ...slot })),
        timeoutMs: Math.min(opts.job.timeoutMs, QA_PAID_TIMEOUT_MS), startedAt: opts.startedAt,
        queue: opts.deps.queue, settings: opts.deps.settings, secrets: opts.deps.secrets, storage: opts.deps.storage, usage: opts.deps.usage, ledger: opts.deps.ledger, log: opts.deps.log, clock: opts.deps.clock,
        heartbeat: opts.heartbeat as never, sleep: opts.sleep, checkpointKey, progressLabel: "Checking the picture", clientFor: opts.deps.clientFor,
      },
      opts.signal,
    );
    // A call the provider turned away for now is asked again after a pause, a longer one each time; several pictures are
    // checked at once. The last refusal is thrown and the picture is then kept unchecked, with a note that says so.
    let text = "", neverStarted = 0;
    for (let attempt = 0; ; attempt += 1) {
      try { text = (await look(pictureCheckPrompt(ask), attempt === 0 ? "check" : attempt === 1 ? "check-retry" : `check-retry-${attempt}`)).text; break; } catch (error) {
        const wait = CHECK_RETRY_WAITS_MS[attempt];
        if (opts.signal.aborted || !isRiffError(error) || !refusedForNow(error.code) || wait === undefined) throw error;
        // A call that did not start in all its time is asked once more, not after every wait: each of those tries is as long.
        if (error.code === "timeout" && (neverStarted += 1) > 1) throw error;
        noted("refused", { code: error.code, attempt: attempt + 1 });
        await opts.sleep(wait, opts.signal);
      }
    }
    let faults = parsePictureCheck(text, ask);
    if (!faults) {
      // A reply that is not the JSON asked for is asked for again, once, and what came back is kept for whoever looks.
      noted("unreadable", { reply: text.slice(0, 300) });
      text = (await look(`${pictureCheckPrompt(ask)}\n${JSON_ONLY_LINE}`, "check-again")).text;
      faults = parsePictureCheck(text, ask);
      if (!faults) noted("unreadable twice", { reply: text.slice(0, 300) });
    }
    return faults ? { faults } : { faults: null, note: PICTURE_CHECK_SKIPPED.unread };
  } catch (error) {
    if (opts.signal.aborted) throw error;
    const code = isRiffError(error) ? error.code : "";
    const message = error instanceof Error ? error.message : "";
    if (code === "budget") return { faults: null, note: PICTURE_CHECK_SKIPPED.cap };
    // A missing key is said in Riff's own words for that provider; no other message that happens to hold the word counts.
    if ((["fal", "replicate"] as const).some((kind) => missingProviderMessage(kind).message === message)) return { faults: null, note: PICTURE_CHECK_SKIPPED.noKey };
    noted(refusedForNow(code) ? "refused every time" : "failed", { code, message: message.slice(0, 200) });
    if (refusedForNow(code)) return { faults: null, note: PICTURE_CHECK_SKIPPED.refused };
    return { faults: null, note: PICTURE_CHECK_SKIPPED.unread };
  }
}
