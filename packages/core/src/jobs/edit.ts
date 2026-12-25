import { invalidInput } from "../errors.js";
import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import { collectEnum, durationBounds, inputProps, requiredInputFields, schemaNumberInput, statedFieldMax, type OpenApiSchema } from "../provider/schema.js";
import { END_FRAME_KEYS, START_FRAME_KEYS } from "../provider/face.js";
import { FALLBACK_MAX_SEC } from "../provider/output-settings.js";
import type { ModelRole } from "../provider/roles.js";
import { deliveryInput, speechControls, withPauseMarks } from "./speech.js";
import { musicControls, musicInput } from "./music.js";
import { EDIT_PROMPT_MAX, PROMPT_CEILING, SPEECH_TEXT_MAX } from "./limits.js";
import { ASPECT_RATIOS, type AspectRatio } from "../types.js";

/**
 * Generative edits in the Editor. They have no job kind of their own elsewhere because each one takes a clip or a sound in and
 * returns one new clip or sound, never a prompt-only generation: Fix an area, Extend, Bridge, Reframe, Sound effects, Voiceover,
 * Lip sync and Upscale. The result is a new asset the person adds to the timeline; nothing already there changes.
 */
export const EDIT_OPS = ["fix", "extend", "bridge", "reframe", "sfx", "speech", "lipsync", "upscale", "music"] as const;
export type EditOp = (typeof EDIT_OPS)[number];
export const isEditOp = (value: unknown): value is EditOp => typeof value === "string" && (EDIT_OPS as readonly string[]).includes(value);

export const EDIT_LABELS: Record<EditOp, string> = {
  fix: "Fix an area", extend: "Extend", bridge: "Bridge two clips", reframe: "Reframe", sfx: "Sound effects", speech: "Voiceover", lipsync: "Lip sync", upscale: "Upscale this clip", music: "Music",
};

/** The model role each edit uses. Upscale reuses the existing role. */
export const EDIT_ROLE: Record<EditOp, ModelRole> = {
  fix: "videoEdit", extend: "videoEdit", bridge: "videoEdit", reframe: "videoEdit", sfx: "sfx", speech: "speech", lipsync: "lipSync", upscale: "upscale", music: "music",
};

/** What each edit returns, so the UI knows whether to add a clip or a sound. */
export const EDIT_RESULT: Record<EditOp, "video" | "audio"> = { fix: "video", extend: "video", bridge: "video", reframe: "video", sfx: "audio", speech: "audio", lipsync: "video", upscale: "video", music: "audio" };

export type EditRegion = { x: number; y: number; w: number; h: number };

/**
 * What an Improve of a clip does. No single route does all of these, so the person says which:
 * `look` changes how something looks and keeps the motion: a model that edits the clip itself, told to edit, and everything
 * outside the marked area and seconds put back from the original. `motion` re-makes the marked seconds on the take's own
 * model, pinned to the clip's own frames at both ends, and puts them back. `cut` ends the clip at a moment and `hold`
 * freezes it there to the end: no model, no cost.
 */
export const FIX_KINDS = ["look", "motion", "cut", "hold"] as const;
export type FixKind = (typeof FIX_KINDS)[number];
/** A fix that needs no model: made on this computer, free. */
export const isLocalFix = (payload: Pick<EditPayload, "op" | "fixKind">): boolean => payload.op === "fix" && (payload.fixKind === "cut" || payload.fixKind === "hold");
/** The provider and model written on a free local fix, so nothing reads as a paid model. */
export const LOCAL_FIX = { provider: "local", modelId: "riff-local" } as const;

export type EditPayload = {
  op: EditOp;
  /** The clip the edit starts from. Speech has none. */
  assetId: string | null;
  /** Bridge: the clip it ends on. Lip sync: the sound to speak. */
  secondAssetId: string | null;
  name: string;
  prompt: string;
  /** Voiceover words. */
  text: string;
  voiceId: string;
  /** Fix an area: the part of the frame, as fractions, over a range of the clip. */
  region: EditRegion | null;
  startMs: number | null;
  endMs: number | null;
  /** Extend: seconds to add. */
  seconds: number | null;
  aspectRatio: AspectRatio | null;
  /** The person says the voice or face is theirs or used with permission. Required for voices and lip sync. */
  consent: boolean;
  provider: string;
  modelId: string;
  /** Source length, for the price. */
  durationSec: number;
  /** Fix: what kind of change. Absent is a look change, as before. */
  fixKind?: FixKind;
  /** A Planner voice line or lip sync, so the cut can find it. Absent on Editor edits. */
  planner?: PlannerEditTag;
  /** Voiceover: how the line is said, what the speaker sounds like, and the words said just before. Sent as the fields the speech model lists. */
  delivery?: string;
  voiceNote?: string;
  before?: string;
  /** Voiceover: the speaker's saved voice sample, sent to a speech model that takes a sound to match. */
  voiceSampleAssetId?: string;
  /** Lip sync: where the voice starts inside the clip. The voice is laid into a sound as long as the clip before it is synced. */
  audioStartMs?: number;
  /** Improve a take: who and what is in it (cast looks, the product, the place), so the edit keeps them. Shortened to fit the model. */
  context?: string;
  /** Improve a take: the take it improves. The result becomes a new take of the same shot, and that shot's current take. */
  take?: ImproveTakeTag;
};

/** The take an improvement starts from, and the shot and project it belongs to (none on a Create take outside a project). */
export type ImproveTakeTag = { sourceJobId: string; shotId: string | null; projectId: string | null };

function asTakeTag(raw: unknown): ImproveTakeTag | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.sourceJobId !== "string" || !r.sourceJobId) return null;
  const id = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 80) : null);
  return { sourceJobId: r.sourceJobId.slice(0, 80), shotId: id(r.shotId), projectId: id(r.projectId) };
}

/** `voice`: one spoken line of a shot (`line` is its index). `lipsync`: a shot's HD clip synced to its voice. */
export type PlannerEditTag = { projectId: string; shotId: string; use: "voice" | "lipsync" | "effects" | "music"; line: number };

function asPlannerTag(raw: unknown): PlannerEditTag | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.projectId !== "string" || !r.projectId || typeof r.shotId !== "string" || !r.shotId || (r.use !== "voice" && r.use !== "lipsync" && r.use !== "effects" && r.use !== "music")) return null;
  return { projectId: r.projectId.slice(0, 80), shotId: r.shotId.slice(0, 80), use: r.use, line: typeof r.line === "number" && Number.isInteger(r.line) && r.line >= 0 ? r.line : 0 };
}

export type EditResult = { assetId: string; kind: "video" | "audio"; durationMs: number | null; model: string; op: EditOp; /** Voiceover: where speech was measured in the voice, in milliseconds, so captions follow the words. */ speech?: Array<[number, number]>; /** Lip sync: where the voice was really placed in the clip before it was synced. Absent when it was synced as it came. */ audioStartMs?: number; /** Improve a take: the new take's generation. */ generationId?: string; /** A part of the clip was sent: where it starts in the clip, in milliseconds, so a sound lands on it. */ spanStartMs?: number };

export const VOICE_CONSENT_LINE = "I use my own voice, or a voice this provider lists for anyone to use, or I have permission.";

const str = (v: unknown, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** Words a person typed. They are never cut: each model's own limit is checked when the edit is queued (`editTextLimit`). */
const words = (v: unknown, what: string) => {
  const text = typeof v === "string" ? v.trim() : "";
  if (text.length > PROMPT_CEILING) throw invalidInput(`The ${what} are too long.`, `Use ${PROMPT_CEILING.toLocaleString("en")} characters or fewer.`);
  return text;
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseEditRegion(raw: unknown): EditRegion | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const [x, y, w, h] = [num(r.x), num(r.y), num(r.w), num(r.h)];
  if (x === null || y === null || w === null || h === null) return null;
  const c = (v: number) => Math.min(1, Math.max(0, v));
  const out = { x: c(x), y: c(y), w: c(w), h: c(h) };
  return out.w >= 0.02 && out.h >= 0.02 && out.x + out.w <= 1.0001 && out.y + out.h <= 1.0001 ? out : null;
}

export function assertEditPayload(raw: unknown): EditPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The edit is not valid.", "Try again.");
  const row = raw as Record<string, unknown>;
  const op = EDIT_OPS.find((o) => o === row.op);
  if (!op) throw invalidInput("That edit is not offered.", "Choose one from the list.");
  const assetId = str(row.assetId, 80) || null;
  const secondAssetId = str(row.secondAssetId, 80) || null;
  const payload: EditPayload = {
    op, assetId, secondAssetId, name: str(row.name, 70), prompt: words(row.prompt, "words"), text: words(row.text, "words to say"), voiceId: str(row.voiceId, 80),
    region: parseEditRegion(row.region), startMs: num(row.startMs), endMs: num(row.endMs), seconds: num(row.seconds),
    aspectRatio: ASPECT_RATIOS.find((a) => a === row.aspectRatio) ?? null, consent: row.consent === true,
    provider: str(row.provider, 20), modelId: str(row.modelId, 160), durationSec: Math.max(0, num(row.durationSec) ?? 4),
    ...(asPlannerTag(row.planner) ? { planner: asPlannerTag(row.planner)! } : {}),
    ...(str(row.delivery) ? { delivery: str(row.delivery) } : {}),
    ...(str(row.voiceNote, 160) ? { voiceNote: str(row.voiceNote, 160) } : {}),
    ...(str(row.voiceSampleAssetId, 80) ? { voiceSampleAssetId: str(row.voiceSampleAssetId, 80) } : {}),
    ...(str(row.before, 600) ? { before: str(row.before, 600) } : {}),
    ...(typeof row.audioStartMs === "number" && Number.isFinite(row.audioStartMs) && row.audioStartMs >= 0 ? { audioStartMs: Math.round(row.audioStartMs) } : {}),
    ...(str(row.context, 2000) ? { context: str(row.context, 2000) } : {}),
    ...(op === "fix" && FIX_KINDS.some((kind) => kind === row.fixKind) && row.fixKind !== "look" ? { fixKind: row.fixKind as FixKind } : {}),
    ...(asTakeTag(row.take) ? { take: asTakeTag(row.take)! } : {}),
  };
  if (op === "music" && !payload.prompt) throw invalidInput("Say what the music should be.", "");
  if (op !== "speech" && op !== "music" && !assetId) throw invalidInput("Choose a clip first.", "Select a clip on the timeline.");
  if (op === "fix" && !payload.prompt && !isLocalFix(payload)) throw invalidInput("Say what to change in that area.", "");
  if (isLocalFix(payload) && payload.startMs === null) throw invalidInput("Choose the moment.", "Move the marker to where the clip should end or hold.");
  if (payload.fixKind === "motion" && (payload.startMs === null || payload.startMs < 100)) throw invalidInput("Mark the seconds that move wrong.", "To make the whole clip again, use Reshoot.");
  // Improving a take may change the whole picture; the Editor's Fix an area always marks one.
  if (op === "fix" && !payload.region && !payload.take) throw invalidInput("Mark the area first.", "");
  if (payload.startMs !== null && payload.endMs !== null && payload.endMs - payload.startMs < 500) throw invalidInput("Choose at least half a second to change.", "Move the end later.");
  if (op === "extend" && !(payload.seconds && payload.seconds >= 1 && payload.seconds <= FALLBACK_MAX_SEC)) throw invalidInput(`Choose 1 to ${FALLBACK_MAX_SEC} seconds to add.`, "");
  if (op === "bridge" && !secondAssetId) throw invalidInput("Choose the clip to end on.", "");
  if (op === "reframe" && !payload.aspectRatio) throw invalidInput("Choose a shape.", "");
  if (op === "speech") {
    if (!payload.text) throw invalidInput("Write the words to say.", "");
    if (!payload.consent) throw invalidInput("Confirm the voice is yours or used with permission.", VOICE_CONSENT_LINE);
  }
  if (op === "lipsync") {
    if (!secondAssetId) throw invalidInput("Choose the sound to speak.", "");
    if (!payload.consent) throw invalidInput("Confirm the face and voice are yours or used with permission.", VOICE_CONSENT_LINE);
  }
  return payload;
}

/**
 * The version of how an edit's inputs become a model request. Raise it whenever `buildEditInput` sends something different
 * for the same inputs, so a finished edit made the old way is not handed back in place of the request now asked for.
 */
export const EDIT_REQUEST_SHAPE = 3;

/**
 * How this edit's request is built for this model: the request shape's version, and for Extend and Bridge whether the clip
 * itself goes or only its last frame. A schema that could not be read is named as such, so it never matches one that was.
 */
export function editRequestPlan(op: EditOp, schema: OpenApiSchema | null | undefined, read = true): string {
  const carry = !read ? "unread" : op === "extend" || op === "bridge" ? continueClipFor(schema) : "send";
  return `v${EDIT_REQUEST_SHAPE}:${carry}`;
}

/**
 * One key per request sent: the same inputs on the same model, built the same way, reuse a finished edit and are not paid
 * for twice; a request built another way (`plan`, from `editRequestPlan`) is a new edit.
 */
export function editIdempotencyKey(payload: EditPayload, hash: IncrementalHash, attempt = "", plan = ""): string {
  const { name: _name, ...rest } = payload;
  void _name;
  const sent = plan ? { ...rest, plan } : rest;
  return `edit:${hashJson(sent as unknown as Json, hash).slice(0, 32)}${attempt ? `:${attempt}` : ""}`;
}

const field = (schema: OpenApiSchema | null | undefined, names: readonly string[], pattern?: RegExp): string | null => {
  const props = inputProps(schema);
  for (const n of names) if (props[n] && props[n]!.type !== "boolean") return n;
  return pattern ? Object.keys(props).find((n) => pattern.test(n) && props[n]!.type !== "boolean") ?? null : null;
};

/**
 * The field an edit's words go in: a known name first, then any text field whose name or own description says it takes
 * a prompt, text or instruction. A field for what to avoid is never it.
 */
export function wordsField(schema: OpenApiSchema | null | undefined): string | null {
  const named = field(schema, ["prompt", "text", "instruction"]);
  if (named) return named;
  const props = inputProps(schema);
  const takesWords = (name: string) => { const prop = props[name]!; return (prop.type === "string" || prop.type === undefined) && !("enum" in prop) && (prop as { format?: string }).format !== "uri" && !/negative|avoid|url|uri|voice|seed|format|codec/i.test(name); };
  return Object.keys(props).find((name) => takesWords(name) && /prompt|text|instruction|description|caption/i.test(name))
    ?? Object.keys(props).find((name) => takesWords(name) && /\b(?:prompt|describ\w+|text|instruction)\b/i.test(`${(props[name] as { title?: string }).title ?? ""} ${(props[name] as { description?: string }).description ?? ""}`))
    ?? null;
}

/** How many characters of a person's words an edit can send, and where that limit comes from. */
export type EditTextLimit = { field: "prompt" | "text"; max: number; from: "model" | "riff" };

/** The most Riff's own wording around an edit's words can add (a marked area, a length, a shape), so the rest is the person's. */
function wordingAround(op: EditOp): number {
  const sample: EditPayload = { op, assetId: null, secondAssetId: null, name: "", prompt: "x", text: "", voiceId: "", region: { x: 0.25, y: 0.3, w: 0.333, h: 0.333 }, startMs: null, endMs: null, seconds: FALLBACK_MAX_SEC, aspectRatio: "16:9", consent: false, provider: "", modelId: "", durationSec: 0 };
  return Math.max(...[undefined, "motion" as const].map((fixKind) => editPrompt({ ...sample, ...(fixKind ? { fixKind } : {}) }).length - 1));
}

/**
 * The words an edit can take, read from its model: the field they go in, that field's own limit (listed, or stated in its
 * description), less the room Riff's own wording takes around them, else a named fallback in limits.ts. Null for an edit
 * that takes no words. The Editor shows it as the person types and the queue refuses words over it; nothing is ever cut.
 */
export function editTextLimit(op: EditOp, schema: OpenApiSchema | null | undefined): EditTextLimit | null {
  if (op === "lipsync" || op === "upscale") return null;
  const props = inputProps(schema);
  if (op === "speech") {
    const field = speechControls(schema).text;
    const max = field ? statedFieldMax(props[field]) : null;
    return max !== null ? { field: "text", max, from: "model" } : { field: "text", max: SPEECH_TEXT_MAX, from: "riff" };
  }
  const field = op === "music" ? musicControls(schema).words : wordsField(schema);
  const max = field ? statedFieldMax(props[field]) : null;
  if (max === null) return { field: "prompt", max: EDIT_PROMPT_MAX, from: "riff" };
  return { field: "prompt", max: Math.max(1, max - (op === "music" ? 0 : wordingAround(op))), from: "model" };
}

/** What stops an edit's words before it is queued: more than its model takes. Null when they fit. */
export function editTextProblem(payload: Pick<EditPayload, "op" | "prompt" | "text">, limit: EditTextLimit | null): string | null {
  if (!limit) return null;
  const length = payload[limit.field].length;
  return length > limit.max ? `takes up to ${limit.max.toLocaleString("en")} characters of words here; these have ${length.toLocaleString("en")}` : null;
}

/** Where a marked area sits, in words a model can follow: " in the area from 25% across and 30% down, ...". */
export function regionWords(region: EditRegion | null): string {
  return region ? ` in the area from ${Math.round(region.x * 100)}% across and ${Math.round(region.y * 100)}% down, ${Math.round(region.w * 100)}% wide and ${Math.round(region.h * 100)}% tall` : "";
}

/**
 * Words that tell the model what to do, in plain terms. An improvement adds who and what is in the clip (its context) after
 * the change, cut at whole sentences so the whole prompt fits `cap`; the change itself is never cut.
 */
export function editPrompt(payload: EditPayload, cap?: number | null): string {
  const where = regionWords(payload.region);
  switch (payload.op) {
    case "fix": {
      // Re-made seconds start on the clip's own frame: the words say what happens next, and what must stay.
      if (payload.fixKind === "motion") return withContext(`Continue from this exact frame: ${payload.prompt.replace(/[.\s]+$/, "")}. The same people, faces, clothes, objects, place, light and camera as in the frame.`, payload.context, cap);
      const change = payload.region ? `Change only this${where}: ${payload.prompt.replace(/[.\s]+$/, "")}. Keep everything else exactly as it is.` : `Change this: ${payload.prompt.replace(/[.\s]+$/, "")}. Keep everything else exactly as it is: the same people, faces, clothes, objects, place, light and camera.`;
      return withContext(change, payload.context, cap);
    }
    case "extend": return payload.prompt ? `Continue the clip for ${payload.seconds} more seconds: ${payload.prompt}` : `Continue the clip naturally for ${payload.seconds} more seconds.`;
    case "bridge": return payload.prompt || "A smooth, natural transition from the end of the first clip into the start of the second.";
    case "reframe": return `Extend the picture to ${payload.aspectRatio}, filling the new edges naturally.${payload.prompt ? ` ${payload.prompt}` : ""}`;
    case "sfx": return payload.prompt;
    default: return payload.prompt;
  }
}

/** The change, then as much of the context as fits, whole sentences first. */
export function withContext(change: string, context: string | undefined, cap?: number | null): string {
  const ctx = (context ?? "").trim();
  if (!ctx) return change;
  const room = typeof cap === "number" && cap > 0 ? cap - change.length - 1 : Infinity;
  if (room <= 0) return change;
  if (ctx.length <= room) return `${change} ${ctx}`;
  const sentences = ctx.match(/[^.!?]+[.!?]+(?:\s+|$)/g) ?? [];
  let kept = "";
  for (const sentence of sentences) { if ((kept + sentence).trimEnd().length > room) break; kept += sentence; }
  return kept.trim() ? `${change} ${kept.trim()}` : change;
}

/** Maps one edit onto the model's live Input fields. Only fields the schema lists are sent. */
type Props = ReturnType<typeof inputProps>;
/** A clip field whose own words say it is the clip the model changes ("Video to edit", "The video to modify"). */
const CLIP_TO_EDIT = /\bto (?:edit|modify)\b|\bvideo to be (?:edited|modified)\b/i;
const about = (prop: Props[string] | undefined) => `${(prop as { title?: string } | undefined)?.title ?? ""} ${(prop as { description?: string } | undefined)?.description ?? ""}`;

/**
 * How a model is told to EDIT a clip, read from its schema. The field for the clip is one whose own words say it is the video
 * to edit or modify, or a plain clip field on a model with no other; a field for a reference clip counts only when the model
 * lists a switch whose choices include editing, and that switch is set. A model that only takes a clip as a reference is not
 * an edit model: null. Sending a clip with no mode is how a "style reference" default made a new clip.
 */
export function editVideoPlan(schema: OpenApiSchema | null | undefined): { field: string; set: Record<string, Json> } | null {
  const props = inputProps(schema);
  const clips = Object.keys(props).filter((name) => /video/i.test(name) && ["string", "array", undefined].includes(props[name]!.type as string | undefined) && !collectEnum(props[name]).length);
  const set: Record<string, Json> = {};
  // "How closely to follow the source": the closest choice, so the clip is kept.
  for (const name of Object.keys(props)) {
    const closest = collectEnum(props[name]).find((value) => typeof value === "string" && /^adhere/i.test(value));
    if (typeof closest === "string") set[name] = closest;
  }
  const toEdit = clips.find((name) => CLIP_TO_EDIT.test(about(props[name])) && !/reference/i.test(name));
  if (toEdit) return { field: toEdit, set };
  const mode = Object.keys(props).find((name) => collectEnum(props[name]).some((value) => value === "base" || value === "edit") && /edit/i.test(about(props[name])));
  const reference = clips.find((name) => /reference/i.test(name) && props[name]!.type !== "array");
  if (mode && reference) return { field: reference, set: { ...set, [mode]: collectEnum(props[mode]).includes("base") ? "base" : "edit" } };
  const plain = clips.find((name) => !/reference/i.test(name));
  return plain ? { field: plain, set } : null;
}

/**
 * The shape, size and length a model is asked for, so the result comes back like the clip it goes into: the listed shape
 * nearest the clip's, the listed size nearest its height, a length the model lists that covers the seconds wanted, the clip's
 * own sound kept, and no new sound made. Only fields the schema lists are set.
 */
/** The lengths a length field lists, in seconds, whether as numbers or as words like "5s" or "10 seconds". */
function listedSeconds(prop: Parameters<typeof collectEnum>[0]): number[] {
  return collectEnum(prop).map((value) => typeof value === "number" ? value : typeof value === "string" ? Number(/^\s*(\d+(?:\.\d+)?)\s*(?:s|sec|seconds?)?\s*$/i.exec(value)?.[1] ?? NaN) : NaN)
    .filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
}

/**
 * The longest clip an edit that makes its clip again (Fix, Reframe) can give back, from its model's length field: the
 * longest length it lists, or the field's maximum. A part longer than that would come back short, so it is the part's limit
 * too. Null when the model lists none, as when its clip comes back as long as the one sent.
 */
export function editOutputLongest(schema: OpenApiSchema | null | undefined): number | null {
  const props = inputProps(schema);
  const length = props.duration ?? props.seconds;
  if (!length) return null;
  const listed = listedSeconds(length);
  if (listed.length) return listed.at(-1)!;
  return typeof length.maximum === "number" ? length.maximum : null;
}

/** The seconds a model is asked to make to cover `seconds`: the first length it lists that does, or as near as its length field goes. Null when it has none. */
export function askedSeconds(schema: OpenApiSchema | null | undefined, seconds: number): number | null {
  const props = inputProps(schema), length = props.duration ?? props.seconds;
  if (!length) return null;
  const listed = listedSeconds(length);
  if (listed.length) return listed.find((n) => n >= seconds - 0.05) ?? listed.at(-1)!;
  const { min, max } = durationBounds(length);
  return Math.min(max ?? Infinity, Math.max(min ?? 0, Math.ceil(seconds - 0.05)));
}

/** How long the clip between two others is asked to be: what most models make when nothing is said. One that does not make that is asked for its nearest. */
export const BRIDGE_SEC = 5;

/** The field a model takes the picture its clip opens on in, and the one it arrives on, by the names providers use. */
const opensOn = (schema: OpenApiSchema | null | undefined) => field(schema, START_FRAME_KEYS);
const arrivesOn = (schema: OpenApiSchema | null | undefined) => field(schema, [...END_FRAME_KEYS, "last_image"]);

/**
 * Why seconds of a take cannot be made again on the model that made it. They start on the clip's own frame there and, where they
 * stop before its end (`inside`), arrive on its frame. Null when they can. Said before anything starts, and the same everywhere.
 */
export function remakeProblem(schema: OpenApiSchema | null | undefined, inside: boolean): { message: string; hint: string } | null {
  if (!opensOn(schema)) return { message: "The model this clip was made on cannot start from a frame, so part of it cannot be made again.", hint: "Use Reshoot to make the whole clip again." };
  return inside && !arrivesOn(schema) ? { message: "The model this clip was made on cannot arrive on a frame you choose.", hint: "Mark the seconds up to the end of the clip, or use Reshoot." } : null;
}

export function outputAsks(schema: OpenApiSchema | null | undefined, want: { width: number; height: number; seconds: number }): Record<string, Json> {
  const props = inputProps(schema);
  const out: Record<string, Json> = {};
  const ratio = want.width > 0 && want.height > 0 ? want.width / want.height : 0;
  const shapes = collectEnum(props.aspect_ratio).flatMap((value) => { const m = typeof value === "string" ? /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value) : null; return m ? [{ value: value as string, ratio: Number(m[1]) / Number(m[2]) }] : []; });
  if (ratio && shapes.length) out.aspect_ratio = shapes.sort((a, b) => Math.abs(Math.log(a.ratio / ratio)) - Math.abs(Math.log(b.ratio / ratio)))[0]!.value;
  const short = Math.min(want.width, want.height);
  const sizes = collectEnum(props.resolution).flatMap((value) => { const m = typeof value === "string" ? /^(\d{3,4})p$/i.exec(value) : null; return m ? [{ value: value as string, px: Number(m[1]) }] : []; });
  if (short > 0 && sizes.length) out.resolution = sizes.sort((a, b) => Math.abs(a.px - short) - Math.abs(b.px - short) || a.px - b.px)[0]!.value;
  const length = props.duration ?? props.seconds, asked = want.seconds > 0 ? askedSeconds(schema, want.seconds) : null;
  if (length && asked !== null) out[props.duration ? "duration" : "seconds"] = schemaNumberInput(length, asked);
  if (props.keep_original_sound?.type === "boolean") out.keep_original_sound = true;
  if (props.generate_audio?.type === "boolean") out.generate_audio = false;
  return out;
}

/**
 * The units an edit is paid for, in its model's price unit: a voiceover's characters (a voice priced per run counts one
 * run whatever this says), the seconds added for Extend, the clip's length for the rest.
 */
export function editUnits(payload: Pick<EditPayload, "op" | "seconds" | "durationSec"> & { text?: string }): number {
  if (payload.op === "speech") return Math.max(1, (payload.text ?? "").length);
  if (payload.op === "extend" && payload.seconds) return Math.max(1, Math.round(payload.seconds));
  return Math.max(1, Math.round(payload.durationSec));
}

/**
 * Whether Extend or Bridge sends the clip itself, read from the model's schema. Both make new seconds that start on the clip's
 * last frame, so that frame is what carries the clip on. A clip field whose own words say it is a reference (a style or camera
 * reference, or an edit that keeps the clip's own length) does not continue anything: given one beside a start frame, Kling 3
 * Omni sent the reference back instead of carrying it on. Nor does a clip field whose words say it is the clip the model edits
 * ("Video to edit"): given one, Kling 4.0 changes that clip and keeps its length. Such a field is left out when the model starts
 * from a frame, and a model that has nothing else, or has to have its clip to edit, cannot continue a clip. Any other clip field
 * the model requires, or whose words say it is the clip to extend or continue, is sent.
 */
export function continueClip(schema: OpenApiSchema | null | undefined, clipField: string | null, startField: string | null): "send" | "frame-only" | "cannot" {
  if (!clipField) return startField ? "frame-only" : "cannot";
  const props = inputProps(schema);
  const words = about(props[clipField]), needed = requiredInputFields(schema).includes(clipField);
  if (/\b(?:extend|continu)/i.test(words)) return "send";
  if (CLIP_TO_EDIT.test(words)) return startField && !needed ? "frame-only" : "cannot";
  if (needed) return "send";
  if (!/reference/i.test(clipField) && !/reference/i.test(words)) return "send";
  return startField ? "frame-only" : "cannot";
}

/**
 * The lengths a model makes from a frame, where its length field's own words list them apart from its other lengths
 * ("For text/image-to-video: 5 or 10. With video reference: 3-10."). Extend on a model that starts from a frame asks for one
 * of these. Null when the words list none.
 */
export function frameLengths(schema: OpenApiSchema | null | undefined): number[] | null {
  const props = inputProps(schema);
  const words = about(props.duration ?? props.seconds);
  const listed = /image[- ]to[- ]video\s*:\s*([0-9][0-9.\s,]*(?:(?:or|and)\s*[0-9][0-9.]*)?)/i.exec(words)?.[1];
  const lengths = [...new Set((listed ?? "").match(/[0-9]+(?:\.[0-9]+)?/g)?.map(Number) ?? [])].filter((n) => n > 0).sort((a, b) => a - b);
  return lengths.length ? lengths : null;
}

/** The same choice from the schema alone, before a job is queued: whether Extend or Bridge will send the clip to this model. */
export function continueClipFor(schema: OpenApiSchema | null | undefined): "send" | "frame-only" | "cannot" {
  return continueClip(schema, field(schema, ["video", "input_video", "video_url", "video_path", "media"], /video/), opensOn(schema));
}

/** Whether a model can add to a clip: carry it on from its end (Extend), and arrive on the first frame of the next one as well (Bridge). */
export function carriesOn(schema: OpenApiSchema | null | undefined, op: "extend" | "bridge"): boolean {
  return continueClipFor(schema) !== "cannot" && (op === "extend" || arrivesOn(schema) !== null);
}

export function buildEditInput(
  schema: OpenApiSchema | null | undefined,
  payload: EditPayload,
  urls: { video?: string; audio?: string; first?: string; last?: string; mask?: string; promptCap?: number | null; voiceSample?: string; /** Fix: the clip's size and the seconds wanted, so the result is asked for in its shape. */ like?: { width: number; height: number; seconds: number } },
): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  // A clip to change goes in as a clip to EDIT, with the model's own edit mode set; never as a reference by default.
  const editPlan = payload.op === "fix" && urls.video ? editVideoPlan(schema) : null;
  if (payload.op === "fix" && urls.video && !editPlan) throw invalidInput("This model cannot edit a clip: it only takes one as a reference.", "Choose a clip-edit model in Settings, Models.");
  const videoField = editPlan?.field ?? field(schema, ["video", "input_video", "video_url", "video_path", "media"], /video/);
  const audioField = field(schema, ["audio", "audio_url", "input_audio"], /audio/);
  // A field the schema lists as a list (reference videos, reference sounds, reference pictures) takes the one file as a list of one.
  const put = (name: string, url: string): Json => (props[name]?.type === "array" ? [url] : url);
  const startField = opensOn(schema);
  const continuing = payload.op === "extend" || payload.op === "bridge";
  const carry = continuing && urls.video ? continueClip(schema, videoField, urls.first ? startField : null) : "send";
  if (carry === "cannot") throw invalidInput("This model takes a clip only as a reference, so it cannot carry one on.", "Choose a video edit model in Settings, Models, that starts from a frame.");
  if (urls.video && carry === "send") { if (!videoField) throw invalidInput("This model does not take a clip.", "Choose another model in Settings."); input[videoField] = put(videoField, urls.video); }
  if (urls.audio) { if (!audioField) throw invalidInput("This model does not take a sound.", "Choose another model in Settings."); input[audioField] = put(audioField, urls.audio); }
  if (payload.op === "speech") {
    // The speech model's own fields, read from its schema: the words (with its own pause mark where the line pauses), the
    // voice, and how the line is said as an emotion from its list, a speed, a pitch or an instruction, whichever it lists.
    const controls = speechControls(schema);
    if (controls.text && payload.text) input[controls.text] = withPauseMarks(payload.text, controls.pause);
    // The speaker's saved voice wins where the model takes a sound to match: a named voice would be someone else's.
    if (controls.sample && urls.voiceSample) input[controls.sample] = urls.voiceSample;
    else if (controls.voice && payload.voiceId) input[controls.voice] = payload.voiceId;
    Object.assign(input, deliveryInput(controls, { delivery: payload.delivery, voiceNote: payload.voiceNote, before: payload.before }));
  } else if (payload.op === "music") {
    // A bed is asked for in the music model's own fields: its words, the cut's length inside its limits, and no vocals.
    Object.assign(input, musicInput(schema, { prompt: payload.prompt, seconds: payload.durationSec }));
  } else {
    const text = editPrompt(payload, urls.promptCap);
    const textField = wordsField(schema);
    if (textField && text) input[textField] = text;
  }
  if (payload.op === "sfx") {
    // The sound is as long as its clip, and one take is asked for, where the model lists a length and a count.
    const length = Object.keys(props).find((name) => /^(?:duration|seconds|length|audio_length)(?:_?(?:s|sec|seconds|in_s))?$/i.test(name) && (props[name]!.type === "number" || props[name]!.type === "integer"));
    if (length && payload.durationSec > 0) {
      const { minimum, maximum, type } = props[length]!;
      const within = Math.min(typeof maximum === "number" ? maximum : Infinity, Math.max(typeof minimum === "number" ? minimum : 0, payload.durationSec));
      input[length] = schemaNumberInput(props[length]!, type === "integer" ? Math.ceil(within) : Math.round(within * 10) / 10);
    }
    const count = Object.keys(props).find((name) => /^(?:num_samples|num_outputs|num_generations|samples|n)$/i.test(name) && (props[name]!.type === "number" || props[name]!.type === "integer"));
    if (count) input[count] = Math.max(1, typeof props[count]!.minimum === "number" ? props[count]!.minimum! : 1);
  }
  if (editPlan) Object.assign(input, editPlan.set);
  // A clip made again is asked for at the length it replaces; Reframe's chosen shape is set below and wins.
  if ((payload.op === "fix" || payload.op === "reframe") && urls.like) Object.assign(input, outputAsks(schema, urls.like));
  const stuck = payload.fixKind === "motion" ? remakeProblem(schema, Boolean(urls.last)) : null;
  if (stuck) throw invalidInput(stuck.message, stuck.hint);
  const last = arrivesOn(schema);
  if (payload.op === "bridge" && !last) throw invalidInput("This model cannot arrive on the next clip, so it cannot bridge the two.", "Choose another model for this step.");
  if (urls.first && startField) input[startField] = put(startField, urls.first);
  if (urls.last && last) input[last] = put(last, urls.last);
  if (urls.mask) { const mask = field(schema, ["mask", "mask_url", "mask_image"]); if (mask) input[mask] = put(mask, urls.mask); }
  if (payload.aspectRatio && props.aspect_ratio) input.aspect_ratio = payload.aspectRatio;
  if (payload.op === "extend" && payload.seconds && props.duration) {
    // A model that starts from a frame and lists its own lengths for that is asked for the first of them that holds the seconds.
    const fromFrame = carry === "frame-only" ? frameLengths(schema) : null;
    const seconds = fromFrame ? fromFrame.find((n) => n >= payload.seconds! - 0.05) ?? fromFrame.at(-1)! : Math.round(payload.seconds);
    input.duration = schemaNumberInput(props.duration, seconds);
  }
  // Left unsaid, a bridge is as long as its model likes, ten seconds on one and thirty on another, whatever its price said.
  if (payload.op === "bridge") {
    const length = props.duration ?? props.seconds, sec = askedSeconds(schema, BRIDGE_SEC);
    if (length && sec !== null) input[props.duration ? "duration" : "seconds"] = schemaNumberInput(length, sec);
  }
  // A sound laid on a clip keeps the clip whole: when the model lists how to handle a sound shorter than the clip, the one
  // that fills the rest with silence is chosen. Its default may cut the clip to the sound and lose the end of the action.
  if (urls.video && urls.audio) { const keep = clipLengthMode(schema); if (keep) input[keep.field] = keep.value; }
  return input;
}

/** What the Improve sheet can offer for this edit model: whether a marked area goes in as a real mask, the words it takes, and the clip length it takes. */
export type ImproveOptions = { mask: boolean; promptMax: number | null; clipMinSec: number | null; clipMaxSec: number | null };

/** Read from the model's live schema, never from its name. Nulls mean it lists no limit. */
export function improveOptions(model: { schema?: OpenApiSchema | null; caps?: { promptMax?: number | null; sourceClip?: { min: number | null; max: number | null } } | null } | null | undefined): ImproveOptions {
  const schema = model?.schema;
  return {
    mask: Boolean(field(schema, ["mask", "mask_url", "mask_image"])),
    promptMax: model?.caps?.promptMax ?? null,
    clipMinSec: model?.caps?.sourceClip?.min ?? null,
    clipMaxSec: model?.caps?.sourceClip?.max ?? null,
  };
}

/** The model's own choice that keeps a clip's length when its sound is shorter (fill with silence), if it lists one. */
export function clipLengthMode(schema: OpenApiSchema | null | undefined): { field: string; value: string } | null {
  for (const [name, prop] of Object.entries(inputProps(schema))) {
    const values = (prop as { enum?: unknown }).enum;
    if (!Array.isArray(values)) continue;
    const value = values.find((row): row is string => typeof row === "string" && /^(?:silence|pad(?:_audio|_with_silence)?|keep_video)$/i.test(row));
    if (value) return { field: name, value };
  }
  return null;
}

/** The Extend lengths the app offers when the edit model lists none. */
export const EXTEND_SECONDS_FALLBACK = [1, 2, 3, 4, 5, 6, 8, 10];

/** What the edit model lets a person choose: Extend lengths and Reframe shapes. Null means it lists none, so the app's own choices stand. */
/**
 * Edits that send the clip itself, so they may send only the seconds the person chose. Fix and Lip sync put the changed part
 * back into the whole clip; Sound effects makes sound for the part and lands on it; Upscale and Reframe return the part
 * alone, because the picture they make is a different size or shape from the clip it came from.
 */
export const PART_OPS: readonly EditOp[] = ["fix", "lipsync", "sfx", "upscale", "reframe"];
/** The shortest part an edit may send, in seconds. */
export const PART_MIN_SEC = 1;

/** The seconds of the clip an edit sends: the part chosen (`startMs` to `endMs`), or the whole clip. */
export function editPartSec(payload: Pick<EditPayload, "op" | "startMs" | "endMs">, clipSec: number): number {
  if (!PART_OPS.includes(payload.op) || payload.startMs === null || payload.endMs === null) return clipSec;
  const start = Math.max(0, payload.startMs / 1000);
  const end = clipSec > 0 ? Math.min(clipSec, payload.endMs / 1000) : payload.endMs / 1000;
  return Math.max(0, Math.round((end - start) * 1000) / 1000);
}

/** The clip lengths an edit's model takes, from its schema and model page (`videoLimitsFromSchema`); null where it states none. */
export type EditClipLimit = { minSec: number | null; maxSec: number | null };

export function editClipLimit(model: { schema?: OpenApiSchema | null; caps: { sourceClip: { min: number | null; max: number | null; totalMax: number | null } } } | null | undefined, op?: EditOp): EditClipLimit {
  const clip = model?.caps.sourceClip;
  const taken = clip ? clip.max ?? clip.totalMax : null;
  // Fix and Reframe make the part again: it can be no longer than the longest clip the model gives back.
  const made = op === "fix" || op === "reframe" ? editOutputLongest(model?.schema) : null;
  const maxSec = taken !== null && made !== null ? Math.min(taken, made) : taken ?? made;
  return { minSec: clip?.min ?? null, maxSec };
}

export type EditChoices = { seconds: number[] | null; aspects: AspectRatio[] | null };

/** Reads Extend lengths (a listed set, or a whole-second range) and Reframe shapes from the edit model's live schema. */
export function editChoices(schema: OpenApiSchema | null | undefined): EditChoices {
  const props = inputProps(schema);
  const duration = props.duration;
  let seconds: number[] | null = null;
  if (duration) {
    const listed = [...new Set(collectEnum(duration).map(Number))].filter(n => Number.isInteger(n) && n >= 1 && n <= FALLBACK_MAX_SEC).sort((a, b) => a - b);
    const { min, max } = durationBounds(duration);
    if (listed.length) seconds = listed;
    else if (max !== null) {
      const low = Math.max(1, Math.ceil(min ?? 1));
      const high = Math.min(FALLBACK_MAX_SEC, Math.floor(max));
      if (high >= low) seconds = Array.from({ length: high - low + 1 }, (_, i) => low + i);
    }
  }
  // A model that carries a clip on from its last frame, and lists the lengths it makes from a frame, offers only those.
  const fromFrame = continueClipFor(schema) === "frame-only" ? frameLengths(schema)?.filter((n) => Number.isInteger(n) && n <= FALLBACK_MAX_SEC) : null;
  if (fromFrame?.length) seconds = fromFrame;
  const shapes = collectEnum(props.aspect_ratio).filter((value): value is AspectRatio => ASPECT_RATIOS.includes(value as AspectRatio));
  return { seconds, aspects: shapes.length ? [...new Set(shapes)] : null };
}
