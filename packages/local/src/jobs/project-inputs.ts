import { invalidInput, shownIn, namedCast, namesOwnPlace, noRoomHint, noRoomLine, parseWorld, type ProjectMemory, type ReferenceUse, type Repository } from "@riff/core";
import { freezeReferenceUses } from "./library-api.js";

/**
 * What a request is to the project it names. "project": a plan's own shot. "tied": a take the person tied to the project.
 * "own": a take that is only made with the project open; it carries its own context and takes from the project only what
 * its words or inputs chose.
 */
export type ContextScope = "project" | "tied" | "own";

/** A plan's shot always belongs to its project; any other request does only when the person tied it. */
export function contextScope(body: { shotId?: unknown; useProject?: unknown }): ContextScope {
  return typeof body.shotId === "string" && body.shotId ? "project" : body.useProject === true ? "tied" : "own";
}

/**
 * Resolve the shared project before compiling. Frozen takes never enter this path. The project's place pictures are added
 * only to a request that belongs to the project and leaves the place open: one that attaches its own place picture, or
 * whose words name a place, keeps its own. `scope` left out is "project", as every request was before.
 */
export async function projectInputs(opts: { repository: Repository; ownerId: string; projectId?: string | null; text: string; references: ReferenceUse[]; scope?: ContextScope }) {
  const project = opts.projectId ? await opts.repository.getProject(opts.projectId) : null;
  if (!project || project.ownerId !== opts.ownerId) return { memory: null, references: opts.references };
  const memory = parseWorld(project.world).memory!;
  memory.cast = await Promise.all(memory.cast.map(async item => {
    const references = await freezeReferenceUses({ repository: opts.repository, uses: item.references, cap: Number.MAX_SAFE_INTEGER });
    const source = item.references[0]?.source;
    const row = source?.type === "avatar" ? await opts.repository.getAvatar(source.id) : source?.type === "reference" ? await opts.repository.getReference(source.id) : null;
    const name = /^Character [A-Z]+$/.test(item.name) && row?.name ? row.name : item.name;
    return { ...item, name, references: references.map(use => ({ ...use, ...(use.role === "identity" ? { character: name, characterSource: use.characterSource ?? `cast:${item.id}` } : use.role === "object" ? { character: name } : {}) })) };
  }));
  const ownPlace = opts.references.some((use) => use.role === "scene") || namesOwnPlace(opts.text);
  const places = opts.scope === "own" || (opts.scope === "tied" && ownPlace) ? [] : memory.sceneReferences;
  return { memory, references: [...opts.references, ...places] };
}

const key = (use: ReferenceUse) => `${use.source.type}:${use.source.id}:${use.role}`;

/** Named cast, always-pinned cast, then take-only pictures. Counts resolved pictures, never descriptions or identity ids. */
export function attachProjectCast(memory: ProjectMemory | null, text: string, oneOff: ReferenceUse[], cap: number, selectedIds: readonly string[] = [], /** Cast pinned to every shot goes too. False for a take on its own. */ pinned = true): { references: ReferenceUse[]; excluded: string[]; blocked?: string } {
  if (!memory) return { references: oneOff, excluded: [] };
  const explicit = memory.cast.filter(item => selectedIds.includes(item.id) || item.references.some(ref => oneOff.some(use => key(use) === key(ref)))).map(item => item.name);
  const named = new Set([...namedCast(shownIn(text), memory), ...explicit]);
  const ordered = [...memory.cast.filter(c => named.has(c.name)), ...(pinned ? memory.cast.filter(c => !named.has(c.name) && c.pin === "always") : [])];
  const references: ReferenceUse[] = [];
  const sent = new Set<string>();
  const excluded: string[] = [];
  // Each cast member needs room for one picture (its face); the worker fits the rest to the model, faces first.
  let members = 0;
  for (const item of ordered) {
    const pictures = item.references.filter(use => !sent.has(key(use)));
    if (pictures.length && members + 1 > cap) {
      excluded.push(item.name);
      if (named.has(item.name)) return { references, excluded, blocked: noRoomLine(item.name, cap) };
      continue;
    }
    if (pictures.length) members += 1;
    for (const picture of pictures) { references.push(picture); sent.add(key(picture)); }
  }
  for (const use of oneOff) if (!sent.has(key(use))) { references.push(use); sent.add(key(use)); }
  return { references, excluded };
}

/**
 * Whether a take's start picture stands for the people its words name: the person chose that picture and attached no one by
 * hand. A model that takes no pictures of people then makes the take from it. Someone attached or chosen by hand still needs a
 * model that takes them.
 */
export function pictureStandsForCast(take: { startImageAssetId?: unknown; references?: readonly unknown[]; selectedIds?: readonly string[] }): boolean {
  return Boolean(take.startImageAssetId) && !take.references?.length && !take.selectedIds?.length;
}

/**
 * Whether a take whose start picture stands for its cast still keeps pictures of the people its words name. The model is not
 * sent them, but the draft is checked against them, so its price has to count that check: left out, the price shown and the
 * price at the start of the job never agreed, and Let it rip only ever asked for another look at the price.
 */
export async function castBehindPicture(opts: Parameters<typeof projectReviewInputs>[0]): Promise<boolean> {
  if (opts.cap !== 0 || !pictureStandsForCast(opts)) return false;
  const { memory, references } = await projectInputs(opts);
  return attachProjectCast(memory, opts.text, references, Number.MAX_SAFE_INTEGER, opts.selectedIds, opts.scope !== "own").references.length > 0;
}

/** Cost review uses the same resolved pictures and priority as the eventual compile. It never spends. */
export async function projectReviewInputs(opts: Parameters<typeof projectInputs>[0] & { cap: number; selectedIds?: string[]; /** The clip's start picture, when it has one. */ startImageAssetId?: string | null }) {
  if (opts.cap === 0 && pictureStandsForCast(opts)) return [];
  const data = await projectInputs({ ...opts, scope: opts.scope ?? "own" });
  const oneOff = await freezeReferenceUses({ repository: opts.repository, uses: data.references, cap: Number.MAX_SAFE_INTEGER });
  const attached = attachProjectCast(data.memory, opts.text, oneOff, opts.cap, opts.selectedIds, (opts.scope ?? "own") !== "own");
  if (attached.blocked) throw invalidInput(attached.blocked, noRoomHint(opts.cap, Boolean(opts.startImageAssetId)));
  return attached.references;
}

/** The product a take is checked against: the cast product whose picture is attached, else any attached product picture. */
export function productCheck(uses: readonly ReferenceUse[], memory: ProjectMemory | null): { product?: string } {
  const objects = uses.filter((use) => use.role === "object");
  if (!objects.length) return {};
  const item = memory?.cast.find((row) => row.kind === "product" && row.references.some((ref) => objects.some((use) => use.source.id === ref.source.id)));
  return { product: item?.name ?? "the product in the attached picture" };
}
