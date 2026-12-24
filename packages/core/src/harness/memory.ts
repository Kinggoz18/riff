import { RiffError } from "../errors.js";
import { clipText, NAME_MAX } from "../planner/clip.js";
import type { ProjectScene } from "../planner/world.js";
import type { ReferenceUse } from "../types.js";
import { parseReferenceUse } from "../validate.js";
import type { Json } from "../json.js";
import { readForName } from "../planner/everyday-names.js";

export const MAX_ALWAYS_PINS = 8;

export type CastKind = "person" | "product" | "creature" | "object";
export type Pin = "always" | "named";

export interface IdentityAsset { provider: string; assetId: string; groupId?: string }

export interface CastItem {
  id: string;
  name: string;
  kind: CastKind;
  /** Library reference or avatar that holds the sheet and views. */
  sourceId: string | null;
  references: ReferenceUse[];
  sheetAssetId: string | null;
  viewAssetIds: string[];
  /** One line, from Describe and editable. */
  description: string;
  pin: Pin;
  /** Provider asset and group ids only. Never verification data. Left empty until a provider registration exists. */
  identityAssets: IdentityAsset[];
  /** Set by `markMissing` when a used asset was deleted. Bytes of frozen takes are unaffected. */
  missing?: boolean;
  /** The speech voice this person speaks with, so they sound the same in every shot. Empty uses the model's default. */
  voiceId?: string;
  /** The voice was chosen by Riff when the plan was made, not by the person: theirs once they change it. */
  voiceBy?: "plan";
  /** How they sound, in one line (pitch, pace, texture): sent to a speech model that takes such a sentence. */
  voice?: string;
  /** What they wear, the same in every shot. */
  wardrobe?: string;
  /** The wardrobe was written by a plan, not by the person: a plan from another brief clears it and keeps the person. */
  wardrobeBy?: "plan";
  /** Invented by a plan, not added by the person: it belongs to that plan and does not carry into a plan from another brief. */
  by?: "plan";
  /** What their picture shows, read once for a film that has to tell its people apart without names (`planner/seen.ts`). */
  seen?: import("../planner/seen.js").Seen;
}

const readSeen = (raw: unknown): CastItem["seen"] => {
  const rec = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const text = (key: string, max: number) => (typeof rec?.[key] === "string" ? (rec[key] as string).trim().slice(0, max) : "");
  const seen = { short: text("short", 60), look: text("look", 260), of: text("of", 120) };
  return seen.short && seen.look && seen.of ? seen : undefined;
};

/** The look of the whole short, written once: colours, lenses, light, texture and grade. Each is a short phrase. */
export interface LookBible { palette: string; lens: string; light: string; texture: string; grade: string }
export const LOOK_BIBLE_KEYS = ["palette", "lens", "light", "texture", "grade"] as const;

/** One place of the short, written once: how it is dressed, the time of day and the weather. */
export interface PlaceBible { name: string; dressing: string; time: string; weather: string; /** What is heard there, under everything else. */ sound?: string; /** Written by a plan, not by the person: it does not carry into a plan from another brief. */ by?: "plan" }

/** A prop that must look the same wherever it appears. */
export interface PropItem { name: string; look: string; /** Written by a plan, not by the person. */ by?: "plan" }

/** Longest phrase for one look, place or prop field. */
export const WORLD_FIELD_MAX = 160;

export interface LookMemory {
  photoreal: boolean;
  stylePackId: string | null;
  lookPresetId: string | null;
  notes: string;
  /** Absent until written. */
  bible?: LookBible;
  /** The bible was written by a plan, not by the person: a plan from another brief writes its own. */
  bibleBy?: "plan";
}

export interface WorldRule { id: string; text: string; pin: Pin }

export interface ProjectMemory {
  /** Compare-and-set counter. Every accepted write adds one. */
  revision: number;
  cast: CastItem[];
  look: LookMemory;
  rules: WorldRule[];
  scene: ProjectScene | null;
  /** The place was settled by a plan, not set by the person: a plan from another brief settles its own. */
  sceneBy?: "plan";
  sceneReferences: ReferenceUse[];
  sceneNotes: Record<string, { summary: string; places: Array<{ name: string; what: string }> }>;
  /** Each place's dressing, time and weather. Absent until written. */
  places?: PlaceBible[];
  /** Props that keep their look. Absent until written. */
  props?: PropItem[];
}

export type MemoryPatch = Partial<Pick<ProjectMemory, "cast" | "look" | "rules" | "scene" | "sceneReferences" | "sceneNotes" | "places" | "props">>;

export function emptyMemory(): ProjectMemory {
  return { revision: 0, cast: [], scene: null, sceneReferences: [], sceneNotes: {}, look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [] };
}

const KINDS: readonly CastKind[] = ["person", "product", "creature", "object"];
const s = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const pin = (v: unknown): Pin => (v === "named" ? "named" : "always");
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const phrase = (v: unknown): string => (typeof v === "string" ? clipText(v.replace(/\s+/g, " "), WORLD_FIELD_MAX) : "");
const nameOf = (v: unknown): string => (typeof v === "string" ? clipText(v.replace(/\s+/g, " "), NAME_MAX) : "");

export function parseLookBible(raw: unknown): LookBible | undefined {
  const r = rec(raw);
  const out = Object.fromEntries(LOOK_BIBLE_KEYS.map((k) => [k, phrase(r[k])])) as unknown as LookBible;
  return LOOK_BIBLE_KEYS.some((k) => out[k]) ? out : undefined;
}

export function parsePlaces(raw: unknown): PlaceBible[] {
  const out: PlaceBible[] = [];
  for (const row of Array.isArray(raw) ? raw : []) {
    const r = rec(row);
    const place = { name: nameOf(r.name), dressing: phrase(r.dressing), time: phrase(r.time), weather: phrase(r.weather), ...(phrase(r.sound) ? { sound: phrase(r.sound) } : {}), ...(r.by === "plan" ? { by: "plan" as const } : {}) };
    if (!place.name || out.some((p) => p.name.toLowerCase() === place.name.toLowerCase()) || !(place.dressing || place.time || place.weather)) continue;
    out.push(place);
  }
  return out;
}

export function parseProps(raw: unknown): PropItem[] {
  const out: PropItem[] = [];
  for (const row of Array.isArray(raw) ? raw : []) {
    const r = rec(row);
    const prop = { name: nameOf(r.name), look: phrase(r.look), ...(r.by === "plan" ? { by: "plan" as const } : {}) };
    if (!prop.name || !prop.look || out.some((p) => p.name.toLowerCase() === prop.name.toLowerCase())) continue;
    out.push(prop);
  }
  return out;
}

export function parseMemory(raw: unknown): ProjectMemory {
  const r = rec(raw);
  const base = emptyMemory();
  const look = rec(r.look);
  return {
    revision: typeof r.revision === "number" && r.revision >= 0 ? Math.floor(r.revision) : 0,
    cast: (Array.isArray(r.cast) ? r.cast : []).flatMap((row: unknown) => {
      const c = rec(row);
      if (typeof c.id !== "string" || !c.id || typeof c.name !== "string" || !c.name.trim()) return [];
      const item: CastItem = {
        id: c.id,
        name: c.name,
        kind: KINDS.find((k) => k === c.kind) ?? "person",
        references: Array.isArray(c.references) ? c.references.flatMap(value => { const use = parseReferenceUse(value); return use ? [use] : []; }) : [typeof c.sheetAssetId === "string" ? c.sheetAssetId : null, ...list(c.viewAssetIds)].filter((value): value is string => !!value).map(id => ({ source: { type: "asset", id }, role: "identity", strength: 1, character: s(c.name), characterSource: `cast:${s(c.id)}` })),
        sourceId: typeof c.sourceId === "string" ? c.sourceId : null,
        sheetAssetId: typeof c.sheetAssetId === "string" ? c.sheetAssetId : null,
        viewAssetIds: list(c.viewAssetIds),
        description: s(c.description),
        pin: pin(c.pin),
        identityAssets: (Array.isArray(c.identityAssets) ? c.identityAssets : []).flatMap((a: unknown) => {
          const x = rec(a);
          return typeof x.provider === "string" && typeof x.assetId === "string" ? [{ provider: x.provider, assetId: x.assetId, ...(typeof x.groupId === "string" ? { groupId: x.groupId } : {}) }] : [];
        }),
        ...(c.missing === true ? { missing: true } : {}),
        ...(typeof c.voiceId === "string" && c.voiceId.trim() ? { voiceId: c.voiceId.trim().slice(0, 80), ...(c.voiceBy === "plan" ? { voiceBy: "plan" as const } : {}) } : {}),
        ...(phrase(c.voice) ? { voice: phrase(c.voice) } : {}),
        ...(readSeen(c.seen) ? { seen: readSeen(c.seen)! } : {}),
        ...(phrase(c.wardrobe) ? { wardrobe: phrase(c.wardrobe), ...(c.wardrobeBy === "plan" ? { wardrobeBy: "plan" as const } : {}) } : {}),
        ...(c.by === "plan" ? { by: "plan" as const } : {}),
      };
      return [item];
    }),
    scene: parseScene(r.scene),
    ...(r.sceneBy === "plan" && parseScene(r.scene) ? { sceneBy: "plan" as const } : {}),
    sceneReferences: Array.isArray(r.sceneReferences) ? r.sceneReferences.flatMap(value => { const use = parseReferenceUse(value); return use ? [use] : []; }) : [],
    sceneNotes: Object.fromEntries(Object.entries(rec(r.sceneNotes)).map(([id, raw]) => {
      const row = rec(raw);
      return [id, { summary: s(row.summary), places: (Array.isArray(row.places) ? row.places : []).map(value => { const place = rec(value); return { name: s(place.name), what: s(place.what) }; }) }];
    })),
    look: {
      photoreal: look.photoreal === true,
      stylePackId: typeof look.stylePackId === "string" ? look.stylePackId : base.look.stylePackId,
      lookPresetId: typeof look.lookPresetId === "string" ? look.lookPresetId : base.look.lookPresetId,
      notes: [s(look.notes), s(look.lens), s(look.grain), ...list(look.palette)].filter(Boolean).join(" · "),
      ...(parseLookBible(look.bible) ? { bible: parseLookBible(look.bible)!, ...(look.bibleBy === "plan" ? { bibleBy: "plan" as const } : {}) } : {}),
    },
    ...(parsePlaces(r.places).length ? { places: parsePlaces(r.places) } : {}),
    ...(parseProps(r.props).length ? { props: parseProps(r.props) } : {}),
    rules: (Array.isArray(r.rules) ? r.rules : []).flatMap((row: unknown) => {
      const x = rec(row);
      return typeof x.id === "string" && typeof x.text === "string" && x.text.trim() ? [{ id: x.id, text: x.text, pin: pin(x.pin) }] : [];
    }),
  };
}

export function memoryToJson(m: ProjectMemory): Json {
  return JSON.parse(JSON.stringify(m)) as Json;
}

/** Count of items that are always sent: pinned cast, pinned rules, and the look when pinned. */
export function alwaysPinCount(m: ProjectMemory): number {
  return m.cast.filter((c) => c.pin === "always").length + m.rules.filter((r) => r.pin === "always").length + (hasLook(m.look) ? 1 : 0);
}

function hasLook(l: LookMemory): boolean {
  return !!(l.photoreal || l.stylePackId || l.lookPresetId || l.notes);
}

/**
 * Applies a patch on the exact acknowledged revision. A stale revision is a conflict and changes nothing,
 * so the losing tab reloads. More than MAX_ALWAYS_PINS always-pinned items is invalid input.
 */
export function applyMemoryPatch(current: ProjectMemory, expectedRevision: number, patch: MemoryPatch): ProjectMemory {
  if (expectedRevision !== current.revision) {
    throw new RiffError("conflict", "The project changed in another tab.", "Reload to see the latest, then make your change again.");
  }
  // What the person sets is theirs from then on, whoever wrote it first: the place, and any named place, prop or look bible
  // they changed. An entry a plan wrote that comes back untouched keeps its mark.
  const same = (a: unknown, b: unknown) => { const strip = (v: unknown) => JSON.stringify({ ...(v as object), by: undefined }); return strip(a) === strip(b); };
  const owned = <T extends { name: string; by?: "plan" }>(next: T[] | undefined, was: T[] | undefined): T[] | undefined => next?.map((row) => {
    const before = was?.find((old) => old.name.toLowerCase() === row.name.toLowerCase());
    const { by: _by, ...rest } = row;
    return (before?.by === "plan" && same(before, row) ? { ...rest, by: "plan" } : rest) as T;
  });
  // Wardrobe a plan wrote stays the plan's until the person changes it.
  const castPatch = patch.cast ? { cast: patch.cast.map((row) => {
    const before = current.cast.find((old) => old.id === row.id);
    const { wardrobeBy: _by, voiceBy: _voiceBy, ...rest } = row;
    // A voice Riff chose stays Riff's until the person picks another.
    const voice = before?.voiceBy === "plan" && (row.voiceId ?? "") === (before.voiceId ?? "") ? { voiceBy: "plan" as const } : {};
    return before?.wardrobeBy === "plan" && (row.wardrobe ?? "") === (before.wardrobe ?? "") ? { ...rest, ...voice, wardrobeBy: "plan" as const } : { ...rest, ...voice };
  }) } : {};
  const lookPatch = patch.look ? { look: { ...patch.look, bibleBy: current.look.bibleBy === "plan" && JSON.stringify(patch.look.bible ?? null) === JSON.stringify(current.look.bible ?? null) ? "plan" : undefined } } : {};
  const next = parseMemory({ ...current, ...patch, ...castPatch, ...lookPatch, ...("places" in patch ? { places: owned(patch.places, current.places) } : {}), ...("props" in patch ? { props: owned(patch.props, current.props) } : {}), ...("scene" in patch ? { sceneBy: undefined } : {}), revision: current.revision + 1 });
  if (alwaysPinCount(next) > MAX_ALWAYS_PINS) {
    throw new RiffError("invalid_input", `At most ${MAX_ALWAYS_PINS} items can always be used.`, "Set one to Use when named.");
  }
  return next;
}

/** Flags cast items whose sheet or views no longer exist. Frozen takes keep their bytes; this only labels memory. */
export function markMissing(m: ProjectMemory, existingAssetIds: ReadonlySet<string>): ProjectMemory {
  return {
    ...m,
    cast: m.cast.map((c) => {
      const used = [...c.references.filter(r => r.source.type === "asset").map(r => r.source.id), c.sheetAssetId, ...c.viewAssetIds].filter((x): x is string => !!x);
      const missing = used.length > 0 && used.some((id) => !existingAssetIds.has(id));
      const { missing: _drop, ...rest } = c;
      void _drop;
      return missing ? { ...rest, missing: true } : rest;
    }),
  };
}

export function parseScene(raw: unknown): ProjectScene | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = rec(raw);
  return { setting: s(r.setting), lighting: s(r.lighting), props: s(r.props), colours: s(r.colours), camera: s(r.camera) };
}

/** Cast whose name appears in the words, whole-word and case-insensitive. */
export function namedCast(text: string, memory: ProjectMemory | null | undefined): string[] {
  if (!memory) return [];
  const out: string[] = [];
  for (const c of memory.cast) {
    const name = c.name.trim();
    if (!name) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}\\p{N}])`, "iu");
    if (re.test(readForName(text, name, memory.cast.map((row) => row.name)))) out.push(c.name);
  }
  return out;
}
