import { invalidInput } from "../errors.js";
import { imageReferenceLabel, orderReferenceSlots, referenceLegend } from "../provider/face.js";
import { inputProps, type OpenApiSchema } from "../provider/schema.js";
import type { ImageSlot } from "../references/expand.js";
import type { RecastMode, RecastMotionGuide, RecastReplaceRole } from "./recast.js";

export const RECAST_DESCRIBE_PROMPT =
  "Return one JSON object with scene, camera, action and blocking, then one short descriptive paragraph. Describe the setting, framing, camera movement, observable actions and relative positions in time order. Distinguish subjects by their positions and movements, not appearance. Do not infer masked details, faces, hair, clothes or identities. Do not assign references or invent unseen actions.";

export const RECAST_OTHER_FORM_LINE =
  "Adapt motion to the still's form; do not add human traits the still does not show.";

export const RECAST_ALWAYS_LINES = [
  "Match guide action, timing, camera and blocking.",
  "If a mapped subject has a mouth, lip-sync to the embedded vocals. Add no speech or music.",
  "Remove depth colours and mesh lines.",
  "Apply requested text/logo removal.",
] as const;

export const RECAST_CONFLICT_RULES =
  "Map/mode beat user appearance text. Identity edits: stills beat guide shape. A full still sets the whole mapped form, including body or object, surface, markings and accessories; a head-only still sets the head and hair and invents no new costume. Apply all visible bindings equally, even tiny or wide. Each replacement still serves one subject; no clones, lookalike copies or stand-ins. Unmapped identity stills add nobody.";

export const RECAST_BINDINGS_LINE =
  "Hold bindings through turns, blur, occlusion, exits and returns; never follow size, proximity or sharpness.";

export const RECAST_UNKNOWN_PRESENCE_LINE =
  "Unknown presence is not an exit or permission to omit a subject. Preserve every subject visible in the motion guide, including small background subjects; apply their mapped stills equally. Do not merge two moving subjects into one or turn a background subject into scenery.";

export const RECAST_CONTINUATION_LINE = "Continue the recast start frame; bindings override drift.";

export function recastTimingLine(piece: Pick<import("../persons/pieces.js").VideoPiece, "durationSec" | "sourceCutOffsetsSec">): string {
  const cuts = piece.sourceCutOffsetsSec;
  const edit = cuts === undefined ? "Preserve source cuts only." : cuts.length ? `Source cuts at ${cuts.map(time => time.toFixed(3)).join(", ")} s only.` : "One continuous shot; no cuts.";
  return `Timing: use all ${piece.durationSec.toFixed(3)} s in order at guide speed. ${edit} Keep each subject bound to the same still within a shot.`;
}

export type RecastPromptForm = { otherForm?: boolean };

export function recastHasOtherForm(map?: { characters?: Array<{ key?: string; embeddings: number[][] }>; bindings?: Array<{ characterKey: string | null }> } | null): boolean {
  return Boolean(map?.characters?.some((character) => character.embeddings.length === 0 && (!map.bindings || map.bindings.some((binding) => binding.characterKey === character.key))));
}

export function recastModeLine(
  mode: RecastMode,
  replaceRole: RecastReplaceRole,
  form: RecastPromptForm = {},
): string {
  const other = form.otherForm ? ` ${RECAST_OTHER_FORM_LINE}` : "";
  if (mode === "swap") {
    if (replaceRole === "outfit") return "Replace only mapped outfits from their stills; preserve faces, hair and bodies unless explicitly requested for those wearers.";
    if (replaceRole === "product") return "Replace only mapped products from their stills; preserve holders' appearance and other objects except explicit mapped changes.";
    return `Replace only mapped characters from their stills.${other}`;
  }
  if (mode === "restyle") return "Use stills for style only. Preserve identities, anatomy, wardrobe design and markings.";
  return `Replace only mapped subjects from their stills.${other}`;
}

export function recastSegmentPrompt(characters: Array<{ embeddings: number[][] }> = []): string {
  if (characters.length > 0 && characters.every((row) => row.embeddings.length === 0)) return "object";
  return "person";
}

export function recastUnboundMapText(unboundCount: number): string {
  if (unboundCount <= 0) return "";
  return "All other subjects keep original appearance. Do not apply any still to them.";
}

export function recastSlicePlace(
  box: readonly number[] | null | undefined,
  offScreen: boolean,
  occupancy: "present" | "absent" | "unknown" = offScreen ? "absent" : "present",
  kind: "face" | "body" | "instance" | "predicted" | "none" = "face",
): string {
  if (occupancy === "unknown") return "presence unknown this window";
  if (occupancy === "absent" || offScreen || !box || box.length < 4) return "off screen this window";
  const x = Math.round((box[0]! + box[2]!) * 50);
  const area = (box[2]! - box[0]!) * (box[3]! - box[1]!);
  const closeUp = kind === "face" && area >= 0.18;
  return closeUp ? `close-up, ${x}% from the left` : `${x}% from the left`;
}

export function recastUnboundRule(mode: RecastMode = "transfer", replaceRole: RecastReplaceRole = null): string {
  if (mode === "restyle") return "Change style only. Preserve subject identities; add no subjects.";
  if (mode === "swap" && replaceRole === "outfit") {
    return "Only mapped outfits change; other appearance stays unchanged except explicit changes on those wearers.";
  }
  if (mode === "swap" && replaceRole === "product") {
    return "Only mapped products change; holders and other subjects stay unchanged except explicit mapped changes.";
  }
  return "Only mapped subjects change. Unmapped subjects keep original appearance. Do not copy a still onto more than one subject. Do not add subjects.";
}

export function recastGuideKind(motionGuide: RecastMotionGuide): "depth-mesh" | "depth" {
  return motionGuide === "advanced" ? "depth" : "depth-mesh";
}

export function recastCastLock(opts: {
  castMap?: string;
  unboundMap?: string;
  thisSlice?: string;
  isContinuation?: boolean;
}): string {
  const slice = opts.thisSlice?.trim();
  return [
    opts.castMap?.trim(),
    opts.unboundMap?.trim(),
    slice ? `Here: ${slice}` : "",
    RECAST_BINDINGS_LINE,
    slice?.includes("presence unknown") ? RECAST_UNKNOWN_PRESENCE_LINE : "",
    opts.isContinuation ? RECAST_CONTINUATION_LINE : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export const RECAST_VOCALS_LINE = "If a mapped subject has a mouth, lip-sync to the embedded vocals.";

/**
 * Riff's standing lines for a Recast. The line about lip-syncing to the embedded vocals goes only with a source that has
 * sound: a silent source sends no vocals, so the model is never told to follow ones that are not there.
 */
export function recastAlwaysText(vocals: boolean): string {
  const text = RECAST_ALWAYS_LINES.join(" ");
  return vocals ? text : text.replace(`${RECAST_VOCALS_LINE} `, "");
}

/** `vocals`: whether the source's voice is sent with the guide; room estimates made before the clip is read keep the line. */
export function buildRecastPrompt(scene: string, lookLines: string[] = [], modeLine = "", opts: { vocals?: boolean } = {}): string {
  const look = lookLines.filter((line) => line.trim()).join(" ");
  const user = [scene.trim(), look].filter(Boolean).join(" ");
  return [user, modeLine, recastAlwaysText(opts.vocals ?? true)].filter(Boolean).join("\n\n");
}

function videoToken(schema: OpenApiSchema | null | undefined, n: number, modelId?: string): string {
  if (modelId === "kwaivgi/kling-v3-omni-video") return `<<<video_${n}>>>`;
  const text = JSON.stringify(schema ?? {});
  if (/<<<video_(?:1|\d|\{)/i.test(text)) return `<<<video_${n}>>>`;
  if (/@Video(?:1|\d|\{)/i.test(text) || /@video(?:1|\d|\{)/i.test(text)) return `@Video${n}`;
  return `Video ${n}`;
}

function imageToken(schema: OpenApiSchema | null | undefined, n: number, slots: ImageSlot[], modelId?: string): string {
  if (modelId === "kwaivgi/kling-v3-omni-video") return `<<<image_${n}>>>`;
  const props = inputProps(schema);
  if ("character_orientation" in props) {
    if (n === 1) return imageReferenceLabel(schema, n);
    const text = JSON.stringify(schema ?? {});
    return /@Element(?:1|\d|\{)/i.test(text) ? `@Element${n - 1}` : `Element ${n - 1}`;
  }
  if ("elements" in props && slots.some((row) => row.role === "identity")) {
    const text = JSON.stringify(schema ?? {});
    return /@Element(?:1|\d|\{)/i.test(text) ? `@Element${n}` : `Element ${n}`;
  }
  return imageReferenceLabel(schema, n);
}

function recastImageTokens(schema: OpenApiSchema | null | undefined, slots: ImageSlot[], modelId?: string): string {
  const seen = new Set<string>();
  const labels: string[] = [];
  let n = 0;
  for (const slot of slots.filter((row) => row.role === "identity")) {
    const key = slot.characterSource ?? slot.url;
    if (seen.has(key)) continue;
    seen.add(key);
    n += 1;
    labels.push(imageToken(schema, n, slots, modelId));
  }
  return labels.join(", ");
}

function recastSubjectLabel(slot: ImageSlot, index: number): string | null {
  const raw = slot.character?.trim() ?? "";
  if (/keep original/i.test(raw) || /extra cast/i.test(raw)) return null;
  const cleaned = raw
    .replace(/^P\d+:\s*/i, "")
    .replace(/,\s*off screen this window\s*$/i, "")
    .replace(/,\s*presence unknown this window\s*$/i, "")
    .replace(/,\s*(?:close-up,\s*)?\d+%\s+from the left\s*$/i, "")
    .trim();
  return cleaned || `mapped subject ${index}`;
}

export function recastCastMapFromSlots(schema: OpenApiSchema | null | undefined, slots: ImageSlot[], modelId?: string): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  let n = 0;
  for (const slot of slots.filter((row) => row.role === "identity")) {
    const key = slot.characterSource ?? slot.url;
    if (seen.has(key)) continue;
    seen.add(key);
    n += 1;
    const label = recastSubjectLabel(slot, n);
    if (!label) continue;
    lines.push(`${imageToken(schema, n, slots, modelId)} = ${label}. Same subject throughout.`);
  }
  return lines.join("\n");
}

/** Motion-guide appendix, cast lock, and conflict rules. Native legend is appended later. */
export function recastGuidePrompt(opts: {
  modelId?: string;
  schema?: OpenApiSchema | null;
  slots: ImageSlot[];
  motionGuide: RecastMotionGuide;
  videoIdentity?: boolean;
  mode?: RecastMode;
  replaceRole?: RecastReplaceRole;
  castMap?: string;
  unboundMap?: string;
  thisSlice?: string;
  isContinuation?: boolean;
}): string {
  const schema = opts.schema ?? null;
  const slots = opts.slots;
  const video1 = videoToken(schema, 1, opts.modelId);
  if (opts.videoIdentity) {
    const video2 = videoToken(schema, 2, opts.modelId);
    return `${video1} is the source edit and contains isolated vocals pitched +3 semitones. ${video2} is only the mapped visual identity reference. Use only ${video1} audio for speech timing.`;
  }
  const tokens = recastImageTokens(schema, slots, opts.modelId);
  const unbound = recastUnboundRule(opts.mode ?? "transfer", opts.replaceRole ?? null);
  const appendix = tokens
    ? `${video1}: ${recastGuideKind(opts.motionGuide)}, motion only. ${tokens}: references only for the mapped change. ${unbound}`
    : `${video1}: ${recastGuideKind(opts.motionGuide)}, motion only. ${unbound}`;
  const lock = recastCastLock({
    castMap: opts.castMap ?? recastCastMapFromSlots(schema, slots, opts.modelId),
    unboundMap: opts.unboundMap,
    thisSlice: opts.thisSlice,
    isContinuation: opts.isContinuation,
  });
  return [appendix, lock, RECAST_CONFLICT_RULES].filter(Boolean).join("\n\n");
}

/** The most shots of one piece that are looked at one by one, for who is in each. */
export const PIECE_SHOTS_MAX = 4;

/**
 * The shots inside one piece, from the source's own cuts, in the piece's own seconds. A shot under a second is joined to the
 * one before it (a flash cut is not a place to re-state who is who), and at most `max` are kept, the last taking the rest.
 */
export function pieceShots(piece: { durationSec: number; sourceCutOffsetsSec?: readonly number[] }, max = PIECE_SHOTS_MAX): Array<{ fromSec: number; toSec: number }> {
  const cuts = [...(piece.sourceCutOffsetsSec ?? [])].filter((at) => at > 0.05 && at < piece.durationSec - 0.05).sort((a, b) => a - b);
  const bounds = [0];
  for (const at of cuts) if (at - bounds.at(-1)! >= 1 && piece.durationSec - at >= 1 && bounds.length < max) bounds.push(at);
  return bounds.map((fromSec, i) => ({ fromSec, toSec: bounds[i + 1] ?? piece.durationSec }));
}

const shotSecs = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
/**
 * Who is who, shot by shot, for a piece with cuts in it: each mapped character's place in each shot, and how many other
 * people are in view and must stay as they are. A model picks who to change again at every cut unless it is told (for example,
 * two characters in shot one became one outfit in shot three, and a bystander was changed). Only what was found is stated.
 */
export function recastShotLegend(shots: ReadonlyArray<{ fromSec: number; toSec: number; places: ReadonlyArray<{ name: string; place: string }>; others: number }>): string {
  let missed = 0;
  const lines = shots.map((shot, i) => {
    const head = shots.length > 1 ? `Shot ${i + 1} of ${shots.length} (${shotSecs(shot.fromSec)} to ${shotSecs(shot.toSec)} s): ` : "";
    const seen = shot.places.filter((row) => !/off screen|unknown/.test(row.place));
    const unseen = shot.places.filter((row) => !seen.includes(row));
    const who = seen.length ? `${seen.map((row) => `${row.name} is ${row.place}`).join("; ")}.` : "";
    // People are followed by their faces, and a face turned away, small or half hidden is not found. Not finding someone is
    // never said as "they are not here" or "change no one": a model told that leaves the person as they were (for example, the
    // passenger in a car came out with a face that was not his character's). Each shot says who was not found.
    missed += unseen.length;
    const maybe = unseen.length ? `${unseen.map((row) => row.name).join(" or ")} ${unseen.length === 1 ? "was" : "were"} not found by face in this shot.` : "";
    const rest = shot.others > 0 ? ` ${shot.others === 1 ? "1 other person is" : `${shot.others} other people are`} in view: leave ${shot.others === 1 ? "them" : "each of them"} exactly as in the source, face, body and clothes.` : "";
    const body = [who, maybe, rest.trim()].filter(Boolean).join(" ");
    return body ? `${head}${body}` : "";
  }).filter(Boolean);
  // What to do about someone not found is the same for every shot, so it is said once for the piece and not once a shot:
  // both Recast models take 2,500 characters, and the sentence repeated on four shots took a third of that.
  if (missed) lines.push(RECAST_NOT_FOUND_RULE);
  return lines.join(" ");
}

/** Said once after a piece's shots when any shot has a character whose face was not found. */
export const RECAST_NOT_FOUND_RULE = "Where a character was not found by face in a shot: if they are in it (turned away, small or partly hidden), replace them there too, as the same character as in the other shots; if not, add no one.";

/** A line Riff adds to a Recast request. */
export type RecastAddedLine = { text: string };

/**
 * Riff's lines in the order they are worth keeping, most needed first. Used only for the last resort in `fitRecastWords`.
 * What is not here is never left out: the direction, the mode line, which picture is which character, the picture legend.
 */
export function recastAddedLines(opts: { prompt: string; thisSlice?: string; unboundMap?: string; lookLines?: readonly string[]; sceneIsRiffs?: boolean }): RecastAddedLine[] {
  const timing = /^Timing: use all .*$/m.exec(opts.prompt)?.[0] ?? "";
  const here = opts.thisSlice?.trim();
  // With no direction from the person, the scene words are Riff's own description of the clip: they come before the mode line.
  const modeAt = opts.sceneIsRiffs ? Math.min(...["Replace only mapped", "Use stills for style only."].map((start) => opts.prompt.indexOf(`\n\n${start}`)).filter((at) => at > 0), Infinity) : Infinity;
  const scene = Number.isFinite(modeAt) ? opts.prompt.slice(0, modeAt).trim() : "";
  const always = [recastAlwaysText(true), recastAlwaysText(false)].find((text) => opts.prompt.includes(text)) ?? recastAlwaysText(true);
  return [
    { text: always },
    { text: here ? `Here: ${here}` : "" },
    { text: timing },
    { text: opts.unboundMap?.trim() ?? "" },
    { text: RECAST_BINDINGS_LINE },
    { text: (opts.lookLines ?? []).filter((line) => line.trim()).join(" ") },
    { text: RECAST_UNKNOWN_PRESENCE_LINE },
    { text: RECAST_CONFLICT_RULES },
    { text: scene },
  ].filter((line) => line.text.trim());
}

/** `words` without `line` (its last occurrence, so never the person's own words above it) and the gap before it. */
function withoutAdded(words: string, line: string): string {
  const at = words.lastIndexOf(line);
  if (at < 0) return words;
  let from = at;
  while (from > 0 && /\s/.test(words[from - 1]!)) from -= 1;
  return `${words.slice(0, from)}${words.slice(at + line.length)}`.trimStart();
}

/**
 * A Recast request's words within the model's limit. Riff's lines come first and in full: the direction is held to the room
 * they leave, on the screen and again when the take starts, before anything is paid for (`recastRoom`). So a request
 * over the limit should not reach here. It can in one case: who is where in a shot is known better after the take's masks
 * are made (a paid step), and the who-is-who can then be longer than it was when the direction was accepted. A take that
 * has paid for its masks is not failed, and the direction is never cut, so only then do Riff's least needed lines give way,
 * from the least needed up. A scene Riff described itself (no direction from the person) goes first.
 */
export function fitRecastWords(full: string, cap: number, added: readonly RecastAddedLine[]): string {
  if (full.length <= cap) return full;
  let words = full;
  for (const line of [...added].reverse()) {
    if (words.length <= cap) break;
    if (line.text.trim()) words = withoutAdded(words, line.text).trim();
  }
  if (words.length > cap) throw invalidInput(`The direction is ${words.length - cap} characters too long for this Recast model.`, "Shorten it and try again.");
  return words;
}

/**
 * How long a direction may be when Riff's own words for a piece are `riffWords` (the whole request built with no direction)
 * and the model takes `limit`: what is left, less the gap that joins the direction to them. Below zero means Riff's words
 * alone do not fit. One sum for the screen, the check when a take starts, and the request.
 */
export function recastRoom(limit: number, riffWords: string): number {
  return limit - riffWords.length - 2;
}

/**
 * Why a take cannot start with a direction of this length in this room, in the words the person reads, or null when it can.
 * The same words on the screen and from the take itself.
 */
export function recastRoomIssue(room: number, directionLength: number): { message: string; hint: string } | null {
  if (room < 0) return { message: "This clip has more cuts than this Recast model has room for.", hint: "Trim it to a part with fewer cuts, then try again." };
  if (directionLength > room) return { message: `The direction is ${directionLength - room} characters too long for this clip.`, hint: `Shorten it to ${room} characters or fewer.` };
  return null;
}

/**
 * A first figure for the room, before the clip has been looked at: the model's limit less every line Riff always adds, with
 * the cast named and each place in its longest form. The per-shot who-is-who is not known yet and is not counted. It is
 * what the counter shows until the people and cuts are found; the exact figure (`recastRoom`) then replaces it.
 */
export function recastDirectionRoom(limit: number, opts: { schema?: OpenApiSchema | null; modelId?: string; description?: string; cast: readonly string[]; others?: number; mode?: RecastMode; replaceRole?: RecastReplaceRole; motionGuide?: RecastMotionGuide }): number {
  const slots: ImageSlot[] = [
    ...opts.cast.map((name, index) => ({ url: `https://room.invalid/${index}`, role: "identity" as const, strength: 1, character: `${name}, close-up, 100% from the left`, characterSource: `person:P${index + 1}` })),
    ...Array.from({ length: opts.others ?? 0 }, (_, index) => ({ url: `https://room.invalid/other-${index}`, role: "object" as const, strength: 1 })),
  ];
  const head = buildRecastPrompt("", [], recastModeLine(opts.mode ?? "transfer", opts.replaceRole ?? null, { otherForm: true }));
  const timing = recastTimingLine({ durationSec: 15, sourceCutOffsetsSec: [4, 8, 12] });
  const guide = recastGuidePrompt({ modelId: opts.modelId, schema: opts.schema, slots, motionGuide: opts.motionGuide ?? "advanced", mode: opts.mode, replaceRole: opts.replaceRole, unboundMap: recastUnboundMapText(1), isContinuation: true });
  const legend = slots.length ? referenceLegend(opts.schema, orderReferenceSlots(slots), opts.description ?? "", undefined, opts.modelId).replace(/keep face and features/g, "apply the mapped change using all visible reference features and form") : "";
  // A picture's name differs by model ("Image 1", "@Element1", "<<<image_1>>>"): without the schema, room for the longest.
  const slack = opts.schema ? 0 : 12 + 24 * slots.length;
  return recastRoom(limit, [head, timing, guide, legend].filter(Boolean).join("\n\n")) - slack;
}
