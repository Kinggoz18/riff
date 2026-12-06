import {
  cameraCap,
  capabilitiesFromSchema,
  createProviderClient,
  declaredMaxItems,
  declaredMaxLength,
  END_FRAME_KEYS,
  GENERATE_PROMPT_MAX,
  imageCountField,
  START_FRAME_KEYS,
  IMAGE_PROMPT_MAX,
  imageReferenceCap,
  inputProps,
  isProviderKind,
  loadRoleModel,
  nestedMaxItems,
  videoReferenceRoom,
  type CatalogModel,
  type JsonSchema,
  type ProviderKind,
} from "@riff/core";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";
import { loadRoutingPolicy } from "../settings/routing-policy.js";

/** One list field that can carry pictures or clips, as the live schema lists it. */
export type ListField = { key: string; listed: number | null; read: number | null; says: string };

/** What the app reads from one model's live schema, and the limit it then uses. */
export type ModelLimits = {
  model: string;
  usedFor: string[];
  error?: string;
  prompt?: { field: string | null; listed: number | null; used: number; from: "schema" | "description" | "fallback"; says: string };
  pictures?: { fields: ListField[]; read: number | null; docsOverride: number | null; used: number | null; from: "schema" | "description" | "docs" | "fallback" | "none" };
  clips?: { fields: ListField[]; count: number | null };
  output?: { durationSec: [number | null, number | null]; durations: number[]; resolutions: string[] | "none" };
  /** The fields a start and an end frame go in, or null when the model takes none. */
  frames?: { start: string | null; end: string | null };
  /** How many pictures one request makes: the schema's own maximum, or one when it lists none. */
  images?: { field: string | null; max: number; from: "schema" | "fallback" };
};

const PICTURE_KEYS = ["images", "image_input", "reference_images", "input_images", "style_reference_images", "image_urls", "reference_image_urls", "elements"];
const CLIP_KEYS = ["videos", "reference_videos", "video_urls", "reference_video_urls", "video", "video_url", "input_video", "reference_video"];
const MEDIA_ROLES = new Set(["videoPreview", "videoFinal", "image", "imageEdit", "videoEdit", "lipSync", "upscale"]);

/** A field's own wording, where providers often state limits they do not list as numbers. */
function says(prop: JsonSchema | undefined): string {
  if (!prop) return "";
  return [prop.description ?? "", ...[...(prop.anyOf ?? []), ...(prop.oneOf ?? [])].map(says)].join(" ").replace(/\s+/g, " ").trim().slice(0, 400);
}

export function limitsFor(model: CatalogModel, key: string, usedFor: string[]): ModelLimits {
  const props = inputProps(model.schema);
  const video = model.caps.videoOut;
  const promptField = ["prompt", "instruction_prompt"].find((k) => k in props) ?? null;
  const declaredPrompt = promptField ? declaredMaxLength(props[promptField] as JsonSchema) : null;
  // The limit the app uses is the one on the loaded model, so the report shows exactly that.
  const listedPrompt = model.caps.promptMax;
  const fallback = video ? GENERATE_PROMPT_MAX : IMAGE_PROMPT_MAX;
  const pictureFields = PICTURE_KEYS.filter((k) => k in props).map((k) => ({ key: k, listed: nestedMaxItems(props[k] as JsonSchema), read: declaredMaxItems(props[k] as JsonSchema), says: says(props[k] as JsonSchema) }));
  const docsOverride = model.caps.output.referenceSettings?.maxReferenceImages ?? null;
  const read = model.caps.referenceImageMax;
  const usedPictures = video ? videoReferenceRoom(model, false) : imageReferenceCap(read, model.caps.imageIn, model.caps.imagesIn);
  const pictureFrom: NonNullable<ModelLimits["pictures"]>["from"] =
    docsOverride !== null && (read === null || docsOverride < read) ? "docs"
      : pictureFields.some((f) => f.listed !== null) ? "schema"
        : read !== null ? "description"
          : pictureFields.length || model.caps.imageIn ? "fallback" : "none";
  const imageCount = imageCountField(props);
  const declaredCount = imageCount.key ? (props[imageCount.key] as JsonSchema).maximum !== undefined : false;
  const clipFields = CLIP_KEYS.filter((k) => k in props).map((k) => ({ key: k, listed: nestedMaxItems(props[k] as JsonSchema), read: nestedMaxItems(props[k] as JsonSchema), says: says(props[k] as JsonSchema) }));
  return {
    model: key,
    usedFor,
    prompt: { field: promptField, listed: listedPrompt, used: cameraCap(listedPrompt, fallback), from: declaredPrompt !== null ? "schema" : listedPrompt !== null ? "description" : "fallback", says: promptField ? says(props[promptField] as JsonSchema) : "" },
    pictures: { fields: pictureFields, read, docsOverride, used: Number.isFinite(usedPictures) ? usedPictures : null, from: pictureFrom },
    clips: { fields: clipFields, count: model.caps.sourceClip.count },
    output: { durationSec: [model.caps.output.min, model.caps.output.max], durations: model.caps.output.durations, resolutions: model.caps.output.resolutions },
    frames: { start: START_FRAME_KEYS.find((k) => k in props) ?? null, end: END_FRAME_KEYS.find((k) => k in props) ?? null },
    images: { field: imageCount.key, max: model.caps.imageCountMax, from: declaredCount ? "schema" : "fallback" },
  };
}

/**
 * Every model the app can send media to (the Settings picks and the router's lists), loaded from each provider's live schema,
 * with the prompt, picture and clip limits the app reads from it. Used to check the readers against each provider's docs.
 */
export async function modelLimitsReport(opts: { settings: SettingsStore; secrets: SecretBox; dataDir: string }): Promise<ModelLimits[]> {
  const usedFor = new Map<string, Set<string>>();
  const add = (key: string, why: string) => { if (!usedFor.has(key)) usedFor.set(key, new Set()); usedFor.get(key)!.add(why); };
  for (const [role, value] of Object.entries(opts.settings.getModelRoles())) if (MEDIA_ROLES.has(role) && typeof value === "string" && value.includes(":")) add(value, `Settings: ${role}`);
  const { policy } = loadRoutingPolicy(opts.dataDir);
  for (const key of Object.keys(policy.models)) add(key, "Router");
  for (const [chain, keys] of Object.entries(policy.chains)) for (const key of keys) add(key, `Router: ${chain}`);
  const out: ModelLimits[] = [];
  for (const [key, why] of usedFor) {
    const at = key.indexOf(":");
    const provider = key.slice(0, at);
    const id = key.slice(at + 1).split("@")[0]!;
    const reasons = [...why].sort();
    if (!isProviderKind(provider)) { out.push({ model: key, usedFor: reasons, error: "Unknown provider." }); continue; }
    const secret = opts.secrets.getText(provider as ProviderKind);
    if (!secret) { out.push({ model: key, usedFor: reasons, error: `No ${provider} key.` }); continue; }
    try {
      const model = await loadRoleModel(createProviderClient({ key: secret, kind: provider as ProviderKind }), { provider: provider as ProviderKind, id, version: null });
      out.push(limitsFor({ ...model, caps: model.caps ?? capabilitiesFromSchema(model.schema, id) }, key, reasons));
    } catch (error) {
      out.push({ model: key, usedFor: reasons, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out.sort((a, b) => a.model.localeCompare(b.model));
}
