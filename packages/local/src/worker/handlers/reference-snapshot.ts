import { covered, invalidInput, fitReferenceSlots, sendsStyleCover, legacyLegend, referenceLegend, referenceHandles, hideCastNames, seenLabels, inputProps, orderReferenceSlots, picturesBeforeReferences, referenceRoomLine, schemaTakesVisuals, type PictureUse, type ReferenceSnapshot, type ReferenceUse, type Repository, type Storage, type CatalogModel, type ImageSlot, type VisualNeed, type Json } from "@riff/core";
import { freezeReferenceUses, sameFrozenReferences } from "../../jobs/library-api.js";
import { resolveReferenceSlots } from "./input-urls.js";

export const isBuiltinCover = (use: ReferenceUse) => use.role === "style" && use.source.type === "reference" && use.source.id.startsWith("builtin-style:");
export const COVER_NOTE = "The built-in style cover was left out for this model. The style phrase is still included.";
/** The style went as words because the take starts from a picture, which already carries the look. */
export const COVER_START_NOTE = "The built-in style cover was left out because this take starts from a picture. The style phrase is still included.";
/** The style went as words because the model takes what is in a reference picture, not only its look. */
export const COVER_CONTENT_NOTE = "The built-in style cover was left out because this model takes the people and place in a reference picture. The style phrase is still included.";

export function withoutReferenceLegend(prompt: string, legend?: string): string {
  return legend ? prompt.split(legend).join("").trim() : prompt;
}

/**
 * Pictures for one take, fitted to what the model takes (`cap`, from its own schema). With too many, every character keeps its
 * face first, then style, then full bodies, then one setting picture (see `fitReferenceSlots`). `crowded` names the setting and
 * object pictures with people in them, which go first when room runs out: their faces bleed into the cast.
 */
export async function prepareReferences(opts: { repository: Repository; storage: Storage; uses: ReferenceUse[]; cap: number; snapshot?: ReferenceSnapshot; allowEmpty?: boolean; crowded?: (assetIds: string[]) => Promise<Set<number>> }) {
  const current = await freezeReferenceUses({ repository: opts.repository, uses: opts.uses, cap: 100 });
  const snapshot = opts.snapshot && sameFrozenReferences(current, opts.snapshot.references) ? opts.snapshot : undefined;
  const all = snapshot?.references ?? current;
  const covers = all.filter(isBuiltinCover);
  let references = all.filter(use => !isBuiltinCover(use));
  const ordered = orderReferenceSlots(references.map((use, i) => ({ url: String(i), role: use.role, strength: use.strength, ...(use.character ? { character: use.character } : {}), ...(use.characterSource ? { characterSource: use.characterSource } : {}) })));
  references = ordered.map(slot => references[Number(slot.url)]!);
  let slots = orderReferenceSlots(await resolveReferenceSlots({ ...opts, uses: references, cap: 100 }));
  if (references.length !== slots.length || (!opts.allowEmpty && opts.uses.some(use => !isBuiltinCover(use)) && references.length === 0)) {
    throw invalidInput("A reference image was not found.", "Attach it again and try a new take.");
  }
  if (slots.length > opts.cap) {
    if (snapshot) throw invalidInput("This model cannot keep the reference layout.", "Pick a model that accepts all draft references in Settings.");
    const crowded = opts.crowded && slots.some(slot => slot.role === "identity") ? await opts.crowded(references.map(use => use.role !== "identity" && use.source.type === "asset" ? use.source.id : "")) : new Set<number>();
    const keep = fitReferenceSlots(slots, opts.cap, crowded);
    const selected = keep.map(i => slots[i]!);
    if (selected.length === 0 || (slots.some(slot => slot.role === "style") && !selected.some(slot => slot.role === "style"))) {
      throw invalidInput(referenceRoomLine(opts.cap), opts.cap ? "Remove one." : "Choose a model that takes them, or remove them.");
    }
    slots = selected;
    references = keep.map(i => references[i]!);
  }
  return { references, slots, covers, snapshot };
}

export function snapshotReferences(model: CatalogModel, references: ReferenceUse[], slots: ImageSlot[], prompt: string, saved?: ReferenceSnapshot, hideNames = false, strictRoles = false, /** Pictures the model counts before these: the frames this request sends. */ before = 0, /** Names of those who look different here (`Changed`). */ changed: readonly string[] = [], use: PictureUse = {}): ReferenceSnapshot {
  const splitStyle = "style_reference_images" in inputProps(model.schema) && slots.some(slot => slot.role === "style" || slot.role === "colour") && saved?.splitStyle !== false;
  const legendWith = (hide: boolean, modelId: string | undefined = model.id, strict = false, count = before) => referenceLegend(model.schema, slots, model.description, splitStyle, modelId, hide, strict, count, changed, use);
  // A draft made before names were hidden, before setting pictures were named as such, or before a start frame was counted
  // among the pictures, keeps the legend it was made with, so its HD and reshoots still match it.
  const older = [0, before].flatMap(count => [legendWith(false, model.id, false, count), legendWith(false, undefined, false, count), legendWith(true, model.id, false, count)])
    .flatMap(text => [text, legacyLegend(text), text.replace(/@image_(?=\d)/g, "image_")]);
  // A Planner still names each picture's one job strictly; a still saved before that keeps the legend it was made with.
  const legend = saved && older.includes(saved.legend) ? saved.legend : legendWith(hideNames, model.id, strictRoles);
  if (saved?.modelId === model.id && saved.legend !== legend) throw invalidInput("This model cannot keep the reference legend.", "Pick a model with the same reference syntax in Settings.");
  return { ...(saved ?? {}), references, legend, prompt, splitStyle, modelId: model.id };
}

/** Every name the person gave this request's cast: the attached items, and the shot's own cast when avatars were left out for a start frame. */
async function castNamesFor(repository: Repository, uses: readonly ReferenceUse[]): Promise<string[]> {
  const names: string[] = [];
  for (const use of uses) {
    // A thing (a product, a prop) keeps its plain name when its picture is not in this request: only people get a stand-in word.
    if (use.role === "object") continue;
    if (use.character?.trim()) names.push(use.character.trim());
    const row = use.source.type === "avatar" ? await repository.getAvatar(use.source.id) : use.source.type === "reference" ? await repository.getReference(use.source.id) : null;
    if (row?.name?.trim()) names.push(row.name.trim());
  }
  return [...new Set(names)];
}

/**
 * The prompt a video or image model gets, with people's names taken out: a name with a picture here becomes that picture's label,
 * any other becomes what they are seen to be ("the red-haired woman"), or "the first character" where nothing tells them
 * apart. The model sees the picture, not a character it may know or refuse. What someone
 * says keeps every name in it: the model reads it out.
 */
export async function hideNamesIn(opts: { repository: Repository; uses: readonly ReferenceUse[]; shotId?: string | null; model: CatalogModel; slots: ImageSlot[]; prompt: string; /** Pictures the model counts before these: the frames this request sends. */ before?: number }): Promise<string> {
  const shot = opts.shotId ? await opts.repository.getShot(opts.shotId) : null;
  const film = shot ? ((await opts.repository.getProject(shot.projectId))?.world.memory?.cast ?? []).filter((item) => item.kind !== "product") : [];
  // Whoever has a picture here, and in a clip cut between angles anyone else of the film whose picture was read: its words may
  // name somebody who is only heard, or still to come, and no name is ever sent.
  const names = [...new Set([...await castNamesFor(opts.repository, [...opts.uses, ...(shot?.references ?? [])]), ...(shot?.spec?.angles?.length ? film.filter((item) => item.seen).map((item) => item.name) : [])])];
  if (!names.length) return opts.prompt;
  // Each of them by what tells them apart from the others.
  const here = new Set(names.map((name) => name.trim().toLowerCase())), cast = film.filter((item) => here.has(item.name.trim().toLowerCase()));
  return hideCastNames(opts.prompt, referenceHandles(opts.model.schema, opts.slots, opts.model.description, undefined, opts.model.id, opts.before ?? 0), names,
    (shot?.spec?.sound?.dialogue ?? []).map((row) => row.line), seenLabels(cast, covered(opts.prompt)));
}

/** Covers can only use space on the selected model, after the real references. */
export async function bindPreparedReferences(opts: {
  prepared: Awaited<ReturnType<typeof prepareReferences>>;
  repository: Repository;
  storage: Storage;
  model: CatalogModel;
  need: VisualNeed;
  prompt: string;
  /** Leave people's names out of the legend. Recast keeps them. */
  hideNames?: boolean;
  /** A Planner still: each picture is named with one strict job (see `STILL_IDENTITY_USE`). */
  strictRoles?: boolean;
  /** Names of those who do not look as their own picture has them in this still. */
  changed?: readonly string[];
  /** What the picture or the clip makes of the people it is sent (`PictureUse`). */
  use?: PictureUse;
  build: (slots: ImageSlot[], snapshot: ReferenceSnapshot) => Json;
}) {
  const { prepared, model } = opts;
  const base = withoutReferenceLegend(opts.prompt, prepared.snapshot?.legend);
  const build = (references: ReferenceUse[], slots: ImageSlot[]) => {
    const ordered = orderReferenceSlots(references.map((use, i) => ({ ...use, url: String(i) })));
    references = ordered.map(slot => references[Number(slot.url)]!);
    const saved = prepared.snapshot && sameFrozenReferences(references, prepared.snapshot.references) ? prepared.snapshot : undefined;
    const snapshot = snapshotReferences(model, references, slots, base, saved, opts.hideNames === true, opts.strictRoles === true, picturesBeforeReferences(model.schema, { start: Boolean(opts.need.startUrl), end: Boolean(opts.need.lastUrl) }), opts.changed, opts.use);
    const input = opts.build(slots, snapshot);
    snapshot.prompt = String((input as Record<string, Json>).prompt ?? base);
    return { input, snapshot, slots };
  };
  // A style cover goes only where it adds a look and nothing else: never beside a start picture, and only to a model that reads
  // reference pictures as style. The style's words go either way. A take frozen with its cover keeps it (HD, reshoots).
  const frozenCover = prepared.snapshot?.references.some(isBuiltinCover) === true;
  if (prepared.covers.length && !frozenCover && !sendsStyleCover(model, { startsFromPicture: Boolean(opts.need.startUrl) })) {
    return { ...build(prepared.references, prepared.slots), note: opts.need.startUrl ? COVER_START_NOTE : COVER_CONTENT_NOTE };
  }
  if (prepared.covers.length) {
    try {
      const dummy = prepared.covers.map(() => ({ url: "https://files.example/style.webp", role: "style" as const, strength: 0.7 }));
      if (!schemaTakesVisuals(model.schema, { ...opts.need, identity: [...prepared.slots, ...dummy], requested: false })) throw invalidInput("The style cover does not fit.", "");
      const covers = await resolveReferenceSlots({ ...opts, uses: prepared.covers, cap: prepared.covers.length });
      return { ...build([...prepared.references, ...prepared.covers], orderReferenceSlots([...prepared.slots, ...covers])), note: null };
    } catch {
      return { ...build(prepared.references, prepared.slots), note: COVER_NOTE };
    }
  }
  return { ...build(prepared.references, prepared.slots), note: null };
}
