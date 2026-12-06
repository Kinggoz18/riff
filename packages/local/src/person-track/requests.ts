import { join } from "node:path";
import { buildRecastPrompt, recastModeLine, recastPromptLimit, recastRequestWords, recastRoom, assertReferenceSemantics, schemaTakesVisuals, assignLastImage, assignStartImage, assignSchemaScalar, assertVideoModel, buildRecastVideoInput, buildVideoInput, emptyVideoPayload, imageReferenceLabel, inputProps, orderReferenceSlots, pieceShots, recastModelLabel, recastModelOf, recastBoundCast, recastShotLegend, recastSlicePlace, recastTimingLine, recastUnboundMapText, referenceLegend, piecePresence, type CatalogModel, type IdentityMap, type ImageSlot, type RecastMode, type RecastMotionGuide, type RecastReplaceRole, type ReferenceUse, type Repository, type RolePick, type Storage, type VideoPiece } from "@riff/core";
import { assetLink, resolveReferenceSlots } from "../worker/handlers/input-urls.js";
import { putObjectFile } from "../ffmpeg/files.js";
import { mediaProcess } from "./cuts.js";
export function peopleInPiece(map: IdentityMap, piece: VideoPiece) {
  return map.analysis.persons.filter(person => !map.sourceAssetId || person.observations.some(frame => frame.tSec >= piece.startSec && frame.tSec < piece.endSec)).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}
export type PiecePacket = { piece: VideoPiece; slots: ImageSlot[]; legend: string; sourceUrl?: string; guideUrl?: string; people: string[]; thisSlice?: string; unboundMap?: string };
/** A tracked person seen for less than this is a fragment (a face caught for a frame), not someone to protect by count. */
const BYSTANDER_MIN_SEC = 0.5;
export async function preparePiecePacket(opts: { map: IdentityMap; piece: VideoPiece; references: ReferenceUse[]; model: CatalogModel; pick: RolePick; sourcePath?: string; sourcePiecePath?: string; tmp: string; dataDir: string; repository: Repository; storage: Storage; jobId: string; signal: AbortSignal; recast?: boolean }): Promise<PiecePacket> {
  const slots: ImageSlot[] = [], masks: Array<{ id: string; url: string }> = [];
  const bound = opts.recast ? recastBoundCast(opts.map) : [];
  const people = opts.recast
    ? bound.map((subject) => opts.map.analysis.persons.find((person) => person.id === subject.personId)).filter((person): person is NonNullable<typeof person> => Boolean(person))
    : peopleInPiece(opts.map, opts.piece);
  const link = async (path: string, name: string, type: string) => {
    const key = `tmp/${opts.jobId.toLowerCase()}/${name.toLowerCase()}`;
    await putObjectFile(opts.storage, key, path, type);
    return assetLink({ storage: opts.storage, storageKey: key, assetId: name });
  };
  const sliceParts: string[] = [];
  for (const person of people) {
    const binding = opts.map.bindings.find(binding => binding.personId === person.id);
    const character = opts.map.characters.find(character => character.key === binding?.characterKey);
    const presence = opts.recast ? piecePresence(opts.map, person.id, opts.piece) : null;
    const frame = person.observations.find(frame => frame.embedding && frame.tSec >= opts.piece.startSec && frame.tSec < opts.piece.endSec) ?? person.observations.find(frame => frame.tSec >= opts.piece.startSec && frame.tSec < opts.piece.endSec);
    const hint = opts.recast
      ? recastSlicePlace(presence?.box ?? frame?.box, presence?.state === "absent", presence?.state ?? "unknown", presence?.kind ?? "none")
      : (frame ? `${Math.round((frame.box[0] + frame.box[2]) * 50)}% from the left` : `position ${Number(person.id.slice(1))} from the left`);
    const name = opts.recast && character ? `${character.name}, ${hint}` : `${person.id}: ${character?.name ?? "keep original"}, ${hint}`;
    if (character) {
      slots.push(...(await resolveReferenceSlots({ ...opts, uses: character.references, cap: Number.MAX_SAFE_INTEGER })).map(slot => ({ ...slot, strength: opts.recast ? 1 : slot.strength, character: name, characterSource: `person:${person.id}` })));
      if (opts.recast) sliceParts.push(`${character.name} is ${hint}`);
    } else if (frame && opts.sourcePath && !opts.recast) {
      const path = join(opts.tmp, `piece-${opts.piece.index}-${person.id}-original.png`);
      const box = frame.box;
      await mediaProcess(["-y", "-ss", String(frame.tSec), "-i", opts.sourcePath, "-frames:v", "1", "-vf", `crop=iw*${box[2] - box[0]}:ih*${box[3] - box[1]}:iw*${box[0]}:ih*${box[1]}`, path], opts.signal);
      slots.push({ url: await link(path, `piece-${opts.piece.index}-${person.id}-original.png`, "image/png"), role: "identity", strength: 1, character: name, characterSource: `person:${person.id}` });
    }
    if (frame?.mask && !opts.recast) masks.push({ id: person.id, url: await link(join(opts.dataDir, opts.map.analysisKey, frame.mask), `piece-${opts.piece.index}-${person.id}-mask.png`, "image/png") });
  }
  let shared = await resolveReferenceSlots({ ...opts, uses: opts.references.filter(use => use.role !== "identity"), cap: Number.MAX_SAFE_INTEGER });
  let ordered = orderReferenceSlots([...slots, ...shared, ...masks.map(mask => ({ url: mask.url, role: "scene" as const, strength: 1 }))]);
  if (!schemaTakesVisuals(opts.model.schema, { identity: ordered })) {
    const covers = await resolveReferenceSlots({ ...opts, uses: opts.references.filter(use => use.role === "style" && use.source.id.startsWith("builtin-style:")), cap: Number.MAX_SAFE_INTEGER });
    const optional = new Set(covers.map(slot => slot.url));
    shared = shared.filter(slot => !optional.has(slot.url));
    ordered = orderReferenceSlots([...slots, ...shared, ...masks.map(mask => ({ url: mask.url, role: "scene" as const, strength: 1 }))]);
  }
  ordered = assertReferenceSemantics(opts.model.schema, ordered).slots;
  // A piece with cuts inside it, or with other people in view, says who is who shot by shot: where each mapped character is in
  // each shot, and how many others are in view and stay as they are. One place for the whole piece let the model pick again
  // at every cut.
  let shotLegend = "";
  if (opts.recast && bound.length) {
    const boundIds = new Set(people.map((person) => person.id));
    const bystanders = opts.map.analysis.persons.filter((person) => !boundIds.has(person.id) && person.visibleSec >= BYSTANDER_MIN_SEC);
    const shots = pieceShots(opts.piece).map((shot) => {
      const window = { ...opts.piece, startSec: opts.piece.startSec + shot.fromSec, endSec: opts.piece.startSec + shot.toSec };
      const places = people.flatMap((person) => {
        const character = opts.map.characters.find((row) => row.key === opts.map.bindings.find((binding) => binding.personId === person.id)?.characterKey);
        if (!character) return [];
        const presence = piecePresence(opts.map, person.id, window);
        return [{ name: character.name, place: recastSlicePlace(presence.box, presence.state === "absent", presence.state, presence.kind) }];
      });
      const others = bystanders.filter((person) => piecePresence(opts.map, person.id, window).state === "present").length;
      return { ...shot, places, others };
    });
    if (shots.length > 1 || shots.some((shot) => shot.others > 0)) shotLegend = recastShotLegend(shots);
  }
  const notes = masks.map(mask => `${imageReferenceLabel(opts.model.schema, ordered.findIndex(slot => slot.url === mask.url) + 1, opts.model.description)} marks ${mask.id}; keep this person bound to their named reference.`);
  const unbound = opts.map.bindings.filter((binding) => !binding.characterKey).length;
  const keepLine = opts.recast ? "" : "People without a replacement keep their original appearance.";
  const nativeLegend = referenceLegend(opts.model.schema, ordered, opts.model.description, undefined, opts.pick.id);
  const mappedLegend = opts.recast ? nativeLegend.replace(/keep face and features/g, "apply the mapped change using all visible reference features and form") : nativeLegend;
  const legend = [mappedLegend, ...notes, keepLine].filter(Boolean).join("\n");
  const clipUrl = opts.sourcePiecePath ? await link(opts.sourcePiecePath, opts.recast ? `piece-${opts.piece.index}-guide.mp4` : `piece-${opts.piece.index}-source.mp4`, "video/mp4") : undefined;
  return { piece: opts.piece, slots: ordered, legend, sourceUrl: opts.recast ? undefined : clipUrl, guideUrl: opts.recast ? clipUrl : undefined, people: people.map(person => person.id), thisSlice: opts.recast ? (shotLegend || sliceParts.join("; ")) : undefined, unboundMap: opts.recast ? recastUnboundMapText(unbound) : undefined };
}
export function buildPieceInput(opts: { packet: PiecePacket; model: CatalogModel; pick: RolePick; prompt: string; seed: number | null; resolution: string; aspectRatio: string; quality: "draft" | "final"; recast: boolean; motionGuide?: RecastMotionGuide; start?: string; end?: string; source?: import("@riff/core").VideoSource; mode?: RecastMode; replaceRole?: RecastReplaceRole; /** Recast: the cast's saved look words as added after the direction, and whether the scene words are Riff's own; both give way before the direction does. */ lookLines?: readonly string[]; sceneIsRiffs?: boolean }) {
  const { packet } = opts;
  const start = packet.piece.index > 0 && packet.piece.shotCut ? undefined : opts.start;
  const visual = { identity: packet.slots, guideUrl: opts.recast ? packet.guideUrl : packet.sourceUrl, startUrl: start, lastUrl: opts.end };
  assertVideoModel(opts.model, opts.pick, { quality: opts.quality, resolution: opts.resolution, durationSec: packet.piece.callSec, sources: opts.source ? [opts.source] : [], visual, requireSeed: !opts.recast }, opts.recast ? `Recast uses ${recastModelLabel(opts.pick)}. Change the source clip or cast inputs before trying again.` : undefined);
  // A one-step model gets the person's own words and who is who; the timing line is about a guide it is not sent.
  const oneStep = opts.recast && recastModelOf(opts.pick)?.direct === true;
  const input = opts.recast ? buildRecastVideoInput(opts.model.schema, { direct: oneStep, modelId: opts.pick.id, prompt: oneStep ? opts.prompt : `${opts.prompt}\n\n${recastTimingLine(packet.piece)}`, resolution: opts.resolution, durationSec: packet.piece.callSec, guideUrl: packet.guideUrl, motionGuide: opts.motionGuide ?? "fast", slots: packet.slots, legend: packet.legend, aspectRatio: opts.aspectRatio, width: opts.source?.width ?? undefined, height: opts.source?.height ?? undefined, mode: opts.mode, replaceRole: opts.replaceRole, isContinuation: packet.piece.index > 0 && Boolean(start), thisSlice: packet.thisSlice, lookLines: opts.lookLines, sceneIsRiffs: opts.sceneIsRiffs, unboundMap: packet.unboundMap }) : buildVideoInput(opts.model.schema, { ...emptyVideoPayload(), model: opts.pick.id, prompt: opts.prompt, durationSec: packet.piece.callSec, resolution: opts.resolution, aspectRatio: opts.aspectRatio as "16:9", seed: opts.seed, quality: opts.quality }, { slots: packet.slots, legend: packet.legend, guide: packet.sourceUrl, start: start, last: opts.end, promptCap: opts.model.caps.promptMax ?? 4000 });
  const record = input as Record<string, import("@riff/core").Json>;
  if (opts.recast) {
    const props = inputProps(opts.model.schema);
    // Keep the same scalar values on every piece, but only where listed.
    if (opts.seed !== null) assignSchemaScalar(record, props, "seed", opts.seed);
    assignStartImage(record, props, start);
    assignLastImage(record, props, opts.end);
  }
  return input;
}

/**
 * The room a guided Recast take leaves for the person's direction on its model: the model's own limit less the words
 * Riff adds, for the piece where it adds most. Each piece's words are built by the same functions as its request, with no
 * direction, so the figure is the request's own. `lookLines` are the cast's saved look words. Below zero means Riff's
 * words alone do not fit a piece. Who is where is taken as it is known now; after the take's masks are made it is known
 * better, and the who-is-who can then be longer (see `fitRecastWords`).
 */
export async function recastTakeRoom(opts: { map: IdentityMap; plan: { pieces: VideoPiece[] }; references: ReferenceUse[]; model: CatalogModel; pick: RolePick; motionGuide?: RecastMotionGuide; mode?: RecastMode; replaceRole?: RecastReplaceRole; lookLines?: readonly string[]; otherForm?: boolean; tmp: string; dataDir: string; repository: Repository; storage: Storage; signal?: AbortSignal }): Promise<{ room: number; limit: number; /** Riff's words for the piece with the least room: what Tailor is told the app already says. */ words: string }> {
  const limit = recastPromptLimit(opts.model.schema) ?? Number.MAX_SAFE_INTEGER;
  const head = buildRecastPrompt("", [...(opts.lookLines ?? [])], recastModeLine(opts.mode ?? "transfer", opts.replaceRole ?? null, { otherForm: opts.otherForm }));
  let room = Number.POSITIVE_INFINITY, tightest = "";
  for (const piece of opts.plan.pieces) {
    const packet = await preparePiecePacket({ map: opts.map, piece, references: opts.references, model: opts.model, pick: opts.pick, tmp: opts.tmp, dataDir: opts.dataDir, repository: opts.repository, storage: opts.storage, jobId: "room", signal: opts.signal ?? new AbortController().signal, recast: true });
    const words = recastRequestWords(opts.model.schema, { modelId: opts.pick.id, prompt: `${head}\n\n${recastTimingLine(piece)}`, resolution: "", durationSec: piece.callSec, motionGuide: opts.motionGuide ?? "fast", slots: packet.slots, legend: packet.legend, mode: opts.mode, replaceRole: opts.replaceRole, isContinuation: piece.index > 0, thisSlice: packet.thisSlice, unboundMap: packet.unboundMap });
    if (recastRoom(limit, words) < room) { room = recastRoom(limit, words); tightest = words; }
  }
  return { room: Number.isFinite(room) ? room : limit, limit, words: tightest };
}
