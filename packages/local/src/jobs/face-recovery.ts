import { resolveVideoModel, styleProfile, loadRoleModel, modelIdKey, resolveRole, rosterModels, shortModelName, videoRoleForQuality, type Job, type ModelRoster, type ReferenceSnapshot, type ReferenceUse, type Repository, type Storage, type ModelRole } from "@riff/core";
import { clientForRole } from "../provider/for-role.js";
import { prepareReferences } from "../worker/handlers/reference-snapshot.js";

/** Resolve recovery with the same schema and rejection checks as the renderer. */
export async function faceRecoveryForJob(opts: {
  job: Job;
  roles: Record<ModelRole, string>;
  /** The service's own list of models, where it has one: the next model tried is one of them. */
  roster?: ModelRoster | null;
  getKey: (kind: string) => string | null;
  repository: Repository;
  storage: Storage;
}) {
  const { job } = opts;
  if (job.status !== "failed" || job.error?.code !== "likeness_rejected") return null;
  // The recovery is another video model; a refused picture has none.
  if (job.kind === "image") return null;
  const payload = job.payload as { stylePresetId?: string | null; quality?: string; model?: string; durationSec?: number; references?: ReferenceUse[]; referenceSnapshot?: ReferenceSnapshot; rejectedFaceModels?: string[]; startImageAssetId?: string; lastImageAssetId?: string; sourceAssetId?: string; motionGuide?: { clipAssetId?: string } | string };
  const checkpoint = job.checkpoint as { faceModel?: string; faceNote?: string; referenceSnapshot?: ReferenceSnapshot } | null;
  const role = videoRoleForQuality(payload.quality === "final" ? "final" : "draft");
  try {
    const rejected = [...new Set([...(payload.rejectedFaceModels ?? []), checkpoint?.faceModel ?? payload.model ?? resolveRole(opts.roles, role).id].map(modelIdKey))];
    const { client, pick } = clientForRole({ roles: opts.roles, role, getKey: opts.getKey });
    const model = await loadRoleModel(client, pick);
    const snapshot = checkpoint?.referenceSnapshot ?? payload.referenceSnapshot;
    const prepared = await prepareReferences({ repository: opts.repository, storage: opts.storage, uses: snapshot?.references ?? payload.references ?? [], cap: 100, allowEmpty: true });
    // A drawn film has no real faces for another model to refuse.
    const drawn = !styleProfile(payload.stylePresetId).realFaces;
    const need = {
      identity: prepared.slots, splitStyle: prepared.snapshot?.splitStyle, ...(drawn ? { drawnCast: true } : { hasPhotorealFace: true }), requested: true,
      ...(payload.startImageAssetId ? { startUrl: "https://input.invalid/start.png" } : {}),
      ...(payload.sourceAssetId && job.kind !== "recast" ? { sourceUrl: "https://input.invalid/source.mp4" } : {}),
      ...(job.kind === "recast" ? { guideUrl: "https://input.invalid/guide.mp4" } : {}),
      ...(typeof payload.motionGuide === "object" && payload.motionGuide?.clipAssetId && job.kind !== "recast" ? { guideUrl: "https://input.invalid/guide.mp4" } : {}),
      ...(payload.lastImageAssetId ? { lastUrl: "https://input.invalid/last.png" } : {}),
    };
    const routed = await resolveVideoModel({
      client, pick, model, rejectedIds: rejected, offered: rosterModels(opts.roster, role),
      need: {
        visual: need,
        quality: payload.quality === "final" ? "final" : "draft",
        durationSec: payload.durationSec,
        allowSplit: true,
        requireSeed: job.kind !== "recast",
      },
    });
    return { pick: routed.pick, label: shortModelName(routed.pick.id), rejectedIds: rejected, note: routed.note };
  } catch {
    return null;
  }
}
