import { encodeRolePick, capabilitiesFromSchema, outputCapabilities, resolveRole, type OutputCapabilities, type RolePick, type StudioOutputCapabilities, imageReferenceCap, loadRoleModel, referenceCap, VIDEO_REFERENCE_FALLBACK_CAP, taskEndpoint, type ModelRole, type ProviderKind, PROVIDER_KINDS } from "@riff/core";
import { schemaForRole } from "@riff/core/testing";
import { clientForRole } from "../provider/for-role.js";
import { offeredPictureEndpoint } from "../provider/picture-endpoint.js";
import type { ModelRoles, SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";

export type GenerateCaps = {
  videoReferenceMax: number;
  imageReferenceMax: number;
  imageCountMax: number;
  imageTakesPromptOnly: boolean;
  imageEditReferenceMax: number;
  imageEditTakesPromptOnly: boolean;
  nativeAudio: boolean;
  outputs: StudioOutputCapabilities;
};

/** No saved model is a normal first-run state; controls then report unavailable instead of failing the page. */
function safePick(roles: ModelRoles, role: ModelRole): RolePick {
  try { return resolveRole(roles, role); } catch { return { provider: "replicate", id: "", version: null }; }
}

async function capsFor(
  role: ModelRole,
  roles: ModelRoles,
  getKey: (kind: ProviderKind) => string | null,
): Promise<{ caps: ReturnType<typeof capabilitiesFromSchema>; output: OutputCapabilities }> {
  try {
    const { client, pick } = clientForRole({ roles, role, getKey });
    const model = await loadRoleModel(client, pick);
    return { caps: model.caps, output: outputCapabilities(model.schema, pick, role === "videoPreview" ? "video" : "still") };
  } catch {
    return { caps: capabilitiesFromSchema(schemaForRole(role)), output: outputCapabilities(schemaForRole(role), safePick(roles, role), role === "videoPreview" ? "video" : "still") };
  }
}

const CAP_MS = 30_000;
const capCache = new Map<string, { at: number; value: GenerateCaps }>();

export async function readGenerateCaps(opts: { settings: SettingsStore; secrets: SecretBox; videoPick?: string; imagePick?: string; imageEditPick?: string }): Promise<GenerateCaps> {
  const selected = opts.settings.getModelRoles();
  const roles = {
    ...selected,
    ...(opts.videoPick ? { videoPreview: opts.videoPick } : {}),
    ...(opts.imagePick ? { image: opts.imagePick } : {}),
    ...(opts.imageEditPick ? { imageEdit: opts.imageEditPick } : {}),
  };
  const getKey = (kind: ProviderKind) => opts.secrets.getText(kind);
  const key = `${JSON.stringify(roles)}:${PROVIDER_KINDS.map((id) => (getKey(id) ? id : "")).join(",")}`;
  const hit = capCache.get(key);
  if (hit && Date.now() - hit.at < CAP_MS) return hit.value;
  const [videoModel, imageModel, editModel] = await Promise.all([capsFor("videoPreview", roles, getKey), capsFor("image", roles, getKey), capsFor("imageEdit", roles, getKey)]);
  // A clip model split by task takes its reference pictures, and its shape, on the endpoint for them (`endpointForInputs`).
  const videoPick = safePick(roles, "videoPreview"), forReferences = taskEndpoint(videoPick.id, "reference-to-video");
  const whole = forReferences && forReferences !== videoPick.id ? await capsFor("videoPreview", { ...roles, videoPreview: encodeRolePick(videoPick.provider, forReferences) }, getKey) : null;
  const video = whole?.caps ?? videoModel.caps, edit = editModel.caps;
  const videoOutput: OutputCapabilities = whole?.output.status === "ready" && videoModel.output.status === "ready"
    ? { ...whole.output, model: videoModel.output.model, ...(videoModel.output.aspect.kind === "model" || videoModel.output.aspectFromPicture ? { aspectFromPicture: true } : {}) } : videoModel.output;
  // What a picture may carry is what the model's own endpoint for pictures takes, where the picked one is for words only.
  const other = imageModel.caps.imageIn || imageModel.caps.imagesIn ? null : offeredPictureEndpoint(safePick(roles, "image"), opts.settings.getModelRoster());
  const image = other ? (await capsFor("image", { ...roles, image: encodeRolePick(other.provider, other.id) }, getKey)).caps : imageModel.caps;
  const imageIn = image.imageIn || image.imagesIn;
  const editIn = edit.imageIn || edit.imagesIn;
  const value: GenerateCaps = {
    videoReferenceMax: Math.min(referenceCap(video.referenceImageMax, VIDEO_REFERENCE_FALLBACK_CAP), opts.videoPick ? video.output.referenceSettings?.maxReferenceImages ?? Infinity : Infinity),
    imageReferenceMax: imageReferenceCap(image.referenceImageMax, image.imageIn, image.imagesIn),
    imageCountMax: imageModel.caps.imageCountMax,
    imageTakesPromptOnly: !imageIn,
    imageEditReferenceMax: imageReferenceCap(edit.referenceImageMax, edit.imageIn, edit.imagesIn),
    imageEditTakesPromptOnly: !editIn,
    nativeAudio: video.nativeAudio,
    outputs: { video: videoOutput, image: imageModel.output, imageEdit: editModel.output },
  };
  capCache.set(key, { at: Date.now(), value });
  return value;
}
