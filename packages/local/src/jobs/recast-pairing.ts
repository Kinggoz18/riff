import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invalidInput, loadRoleModel, type HashFactory, type Job, type JobQueue, recastHasOtherForm, recastModelOf, recastPairingPicks, type IdentityMap, type ModelRole, type ProviderKind, type RecastMode, type RecastModelKey, type RecastMotionGuide, type RecastReplaceRole, type ReferenceUse, type Repository, type Storage } from "@riff/core";
import { freezeIdentityMap } from "../person-track/freeze.js";
import { recastTakeRoom } from "../person-track/requests.js";
import { clientForRole } from "../provider/for-role.js";
import { reviewVideoPiecePlan } from "./input-review.js";
import { recastCastLooks } from "./recast-looks.js";
import { enqueueTailorJob } from "./plan-api.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { mediaProcess } from "../person-track/cuts.js";
import { writeObjectFile } from "../ffmpeg/files.js";

/** One row of "Who becomes whom?": a character in the person's cast order, and a picture of the person they replace. */
/** `found` is false when no person in the clip was paired with the character. */
export type RecastPairingRow = { key: string; name: string; face: string | null; found: boolean };

/** A face box grown to head and shoulders, kept inside the frame. */
function portrait(box: readonly [number, number, number, number]): { x: number; y: number; w: number; h: number } {
  const w = box[2] - box[0], h = box[3] - box[1];
  const left = Math.max(0, box[0] - w * 0.8), right = Math.min(1, box[2] + w * 0.8);
  const top = Math.max(0, box[1] - h * 0.7), bottom = Math.min(1, box[3] + h * 1.1);
  return { x: left, y: top, w: Math.max(0.02, right - left), h: Math.max(0.02, bottom - top) };
}

/**
 * Who becomes whom, before a Recast take starts and before anything is paid for. It binds the cast with the same
 * function, on the same clip and the same cast order, as the take does when it starts, so what is shown is what will be
 * made; the people are found on this computer, and what is found is kept for the take to reuse. Each row carries a small
 * picture of the person cut from the clip. Changing who becomes whom is changing the order of the cast.
 */
/** A take's settings, as the Recast screen has them, and what the server needs to look at the clip as the take will. */
export type RecastTakeLook = { roles: Record<ModelRole, string>; getKey: (kind: ProviderKind) => string | null; recastModel?: RecastModelKey; mode?: RecastMode; replaceRole?: RecastReplaceRole; motionGuide?: RecastMotionGuide };

/**
 * The take's own look at a clip, before it starts: the same review it runs when it starts (people, cuts, pieces), then the
 * room Riff's lines leave for a direction and Riff's words for the tightest piece. A one-step model writes its own
 * request, so it has no room to give (`room` null).
 */
export async function lookAtRecastTake(opts: { ownerId: string; sourceAssetId: string; durationSec: number; references: ReferenceUse[]; repository: Repository; storage: Storage; dataDir: string; signal?: AbortSignal; take: RecastTakeLook }): Promise<{ map: IdentityMap; room: number | null; riffWords: string }> {
  const planned = await reviewVideoPiecePlan({ input: { recast: true, quality: "draft", sourceAssetId: opts.sourceAssetId, references: opts.references, durationSec: opts.durationSec, recastModel: opts.take.recastModel }, roles: opts.take.roles, repository: opts.repository, storage: opts.storage, dataDir: opts.dataDir, ownerId: opts.ownerId, getKey: opts.take.getKey });
  if (!planned.identityMap || !planned.piecePlan) throw invalidInput("Riff could not read this clip.", "Add it again.");
  const map = planned.identityMap;
  const pick = { provider: planned.provider, id: planned.model, version: planned.version ?? null };
  if (recastModelOf(pick)?.direct) return { map, room: null, riffWords: "" };
  const tmp = await mkdtemp(join(tmpdir(), "riff-recast-room-"));
  try {
    const { client } = clientForRole({ roles: { ...opts.take.roles, videoPreview: `${pick.provider}:${pick.id}` }, role: "videoPreview", getKey: opts.take.getKey });
    const got = await recastTakeRoom({ map, plan: planned.piecePlan, references: opts.references, model: await loadRoleModel(client, pick), pick, motionGuide: opts.take.motionGuide, mode: opts.take.mode, replaceRole: opts.take.replaceRole, lookLines: await recastCastLooks(opts.repository, opts.references), otherForm: recastHasOtherForm(map), tmp, dataDir: opts.dataDir, repository: opts.repository, storage: opts.storage, signal: opts.signal });
    return { map, room: got.room, riffWords: got.words };
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

export async function previewRecastPairing(opts: {
  ownerId: string; sourceAssetId: string; references: ReferenceUse[]; repository: Repository; storage: Storage; dataDir: string; signal?: AbortSignal;
  /** With the take's settings and the models at hand, the room for the direction is worked out too. */
  take?: RecastTakeLook;
}): Promise<{ rows: RecastPairingRow[]; room: number | null }> {
  const source = await opts.repository.getAsset(opts.sourceAssetId);
  if (!source || source.ownerId !== opts.ownerId) throw invalidInput("The source clip was not found.", "Add it again.");
  let map: IdentityMap, room: number | null = null;
  if (opts.take) {
    ({ map, room } = await lookAtRecastTake({ ...opts, take: opts.take, sourceAssetId: source.id, durationSec: source.durationSec ?? 4 }));
  } else {
    map = await freezeIdentityMap({ sourceAssetId: source.id, durationSec: source.durationSec ?? 4, references: opts.references, repository: opts.repository, storage: opts.storage, dataDir: opts.dataDir, ownerId: opts.ownerId, recast: true });
  }
  const picks = recastPairingPicks(map);
  if (!picks.some((pick) => pick.at)) return { room, rows: picks.map((pick) => ({ key: pick.key, name: pick.name, face: null, found: pick.personId !== null })) };
  const tmp = await mkdtemp(join(tmpdir(), "riff-recast-pairing-"));
  try {
    const clip = join(tmp, "source.mp4");
    await writeObjectFile(opts.storage, source.storageKey, clip);
    const rows: RecastPairingRow[] = [];
    for (const [index, pick] of picks.entries()) {
      let face: string | null = null;
      if (pick.at) {
        const cut = portrait(pick.at.box), out = join(tmp, `face-${index}.jpg`);
        try {
          await mediaProcess(["-y", "-ss", String(pick.at.tSec), "-i", clip, "-frames:v", "1", "-vf", `crop=iw*${cut.w.toFixed(4)}:ih*${cut.h.toFixed(4)}:iw*${cut.x.toFixed(4)}:ih*${cut.y.toFixed(4)},scale=-2:192`, "-q:v", "5", out], opts.signal);
          face = `data:image/jpeg;base64,${(await readFile(out)).toString("base64")}`;
        } catch { face = null; }
      }
      rows.push({ key: pick.key, name: pick.name, face, found: pick.personId !== null });
    }
    return { rows, room };
  } finally { await rm(tmp, { recursive: true, force: true }); }
}

/**
 * Tailor a direction that is longer than its room: one paid text call, queued as a planner job, that takes out what
 * Riff's lines already say and keeps the rest. The room and Riff's words come from the take's own look at the clip, so the
 * answer is held to the figure the take will check. Nothing changes until the person accepts the answer.
 */
export async function enqueueRecastTailor(opts: { ownerId: string; projectId: string; groupId: string; prompt: string; sourceAssetId: string; references: ReferenceUse[]; take: RecastTakeLook; queue: JobQueue; settings: SettingsStore; secrets: SecretBox; repository: Repository; storage: Storage; dataDir: string; hash: HashFactory }): Promise<Job> {
  const prompt = opts.prompt.trim();
  if (!prompt) throw invalidInput("Write your direction first.", "");
  const source = await opts.repository.getAsset(opts.sourceAssetId);
  if (!source || source.ownerId !== opts.ownerId) throw invalidInput("The source clip was not found.", "Add it again.");
  const look = await lookAtRecastTake({ ...opts, sourceAssetId: source.id, durationSec: source.durationSec ?? 4 });
  if (look.room === null) throw invalidInput("This Recast model fits your direction itself.", "Start the take as it is.");
  if (look.room < 1) throw invalidInput("This clip has more cuts than this Recast model has room for.", "Trim it to a part with fewer cuts, then try again.");
  if (prompt.length <= look.room) throw invalidInput("Your direction already fits.", "Start the take as it is.");
  return enqueueTailorJob({ ...opts, prompt, tailor: { riffWords: look.riffWords, maxChars: look.room, castNames: look.map.characters.map((character) => character.name) } });
}
