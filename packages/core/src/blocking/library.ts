import { CLIP_KINDS, clipFor, clipNames, type ClipDef, type ClipKind } from "./clips.js";
import { measureClip } from "./measure.js";
import { PACK_CATALOGUE } from "./packs-catalogue.js";
import { packClipDefs, type PackCatalogue } from "./packs.js";
import { PERSON_RIG, RIGS, type PartShape, type RigId } from "./rig.js";
import type { SceneShape, Vec3 } from "./spec.js";

/**
 * The built-in layout library: figures and props written by us from simple shapes, so it ships with the app and carries no
 * licence question. A scene names an asset by id only. Packs added later (section 11.13) extend this list and never reuse its ids.
 * Every asset draws in flat clay in the subject's one colour; nothing here has a texture or material.
 */
export const BUILTIN_LIBRARY_VERSION = "builtin-1";

export type LayoutAssetKind = "person" | "animal" | "vehicle" | "building" | "plant" | "furniture" | "prop";

/** A prop part. `size` and `offset` are fractions of the subject's box, in the subject's frame. `rot` is Euler degrees. */
export interface PropPart { shape: PartShape; size: Vec3; offset: Vec3; rot?: Vec3 }

export interface LayoutAsset {
  id: string;
  name: string;
  kind: LayoutAssetKind;
  synonyms: readonly string[];
  /** Typical size in metres, width × height × depth, so a car is the right size beside a person. */
  realSize: Vec3;
  /** The plain block used when the asset cannot be drawn, and its proportions. */
  fallback: SceneShape;
  rig?: RigId;
  parts?: readonly PropPart[];
  /** Where a hand holds it, as a fraction of its box from the centre. Any prop can be held. */
  grip?: Vec3;
  /** Pack mesh id, drawn scaled to the subject's box (packs.ts). */
  mesh?: string;
  /** Still resolves for old scenes, but is not offered or matched: a pack asset draws it better. */
  hidden?: boolean;
}

const box = (size: Vec3, offset: Vec3 = [0, 0, 0], rot?: Vec3): PropPart => ({ shape: "box", size, offset, ...(rot ? { rot } : {}) });
const part = (shape: PartShape, size: Vec3, offset: Vec3 = [0, 0, 0], rot?: Vec3): PropPart => ({ shape, size, offset, ...(rot ? { rot } : {}) });
const wheels = (x: number, y: number, z: number, size: Vec3): PropPart[] => [
  part("cylinder", size, [x, y, z], [0, 0, 90]), part("cylinder", size, [-x, y, z], [0, 0, 90]),
  part("cylinder", size, [x, y, -z], [0, 0, 90]), part("cylinder", size, [-x, y, -z], [0, 0, 90]),
];
const legs = (x: number, z: number, h: number, w: Vec3): PropPart[] => [
  box(w, [x, -0.5 + h / 2, z]), box(w, [-x, -0.5 + h / 2, z]), box(w, [x, -0.5 + h / 2, -z]), box(w, [-x, -0.5 + h / 2, -z]),
];

/** Twelve steps, each a twelfth of the height and depth, rising toward the back. */
const STEPS: PropPart[] = Array.from({ length: 12 }, (_, i) => box([1, (i + 1) / 12, 1 / 12], [0, -0.5 + (i + 1) / 24, 0.5 - (i + 0.5) / 12]));
/** Assets a body can stand on: the floor under a foot is the top of the part it is over. */
export const STANDABLE = new Set(["stairs", "landing"]);

const ASSETS: LayoutAsset[] = [
  { id: "person", name: "Person", kind: "person", rig: "person", fallback: "capsule", realSize: [0.5, 1.75, 0.3],
    synonyms: ["man", "woman", "boy", "girl", "child", "kid", "baby", "human", "people", "figure", "character", "actor", "dancer", "runner", "player", "soldier", "warrior", "knight", "fighter", "officer", "police", "worker", "doctor", "nurse", "chef", "hero", "villain", "guard", "robot", "android", "alien", "zombie", "monster", "ninja", "athlete", "singer", "student", "teacher", "customer", "driver", "pilot", "host", "presenter"] },
  { id: "dog", name: "Dog", kind: "animal", rig: "four-legged", fallback: "capsule", realSize: [0.35, 0.6, 0.9], synonyms: ["puppy", "pet", "wolf", "fox", "hound", "pup"] },
  { id: "cat", name: "Cat", kind: "animal", rig: "four-legged", fallback: "capsule", realSize: [0.25, 0.3, 0.5], synonyms: ["kitten", "kitty", "rabbit", "bunny"] },
  { id: "horse", name: "Horse", kind: "animal", rig: "four-legged", fallback: "box", realSize: [0.6, 1.7, 2.4], synonyms: ["pony", "donkey", "cow", "deer", "camel", "bull"] },
  { id: "car", name: "Car", kind: "vehicle", fallback: "box", realSize: [1.8, 1.5, 4.4], synonyms: ["taxi", "cab", "sedan", "suv", "jeep", "van", "automobile", "police car", "racecar", "convertible"],
    parts: [box([1, 0.45, 1], [0, -0.17, 0]), box([0.86, 0.36, 0.5], [0, 0.22, -0.05]), ...wheels(0.44, -0.28, 0.32, [0.12, 0.44, 0.15])] },
  { id: "truck", name: "Truck", kind: "vehicle", fallback: "box", realSize: [2.4, 3, 7], synonyms: ["lorry", "pickup", "fire truck", "semi", "delivery truck"],
    parts: [box([1, 0.45, 0.25], [0, -0.05, 0.36]), box([1, 0.7, 0.72], [0, 0.08, -0.13]), ...wheels(0.42, -0.36, 0.33, [0.15, 0.28, 0.13])] },
  { id: "bus", name: "Bus", kind: "vehicle", fallback: "box", realSize: [2.5, 3.2, 11], synonyms: ["coach", "tram", "train", "subway"],
    parts: [box([1, 0.82, 1], [0, 0.06, 0]), ...wheels(0.42, -0.35, 0.33, [0.13, 0.3, 0.09])] },
  { id: "bike", name: "Bike", kind: "vehicle", fallback: "box", realSize: [0.6, 1.1, 1.8], synonyms: ["bicycle", "motorbike", "motorcycle", "scooter", "cycle"],
    parts: [part("cylinder", [0.12, 0.6, 0.36], [0, -0.2, 0.3], [0, 0, 90]), part("cylinder", [0.12, 0.6, 0.36], [0, -0.2, -0.3], [0, 0, 90]), box([0.1, 0.08, 0.6], [0, 0, 0]), box([0.3, 0.06, 0.15], [0, 0.22, -0.1]), box([0.9, 0.05, 0.05], [0, 0.42, 0.25])] },
  { id: "boat", name: "Boat", kind: "vehicle", fallback: "box", realSize: [2.4, 1.4, 6], synonyms: ["ship", "yacht", "canoe", "rowboat", "ferry"],
    parts: [box([1, 0.5, 1], [0, -0.25, 0]), part("prism", [1, 0.5, 0.2], [0, -0.25, 0.6], [-90, 0, 0]), box([0.6, 0.45, 0.35], [0, 0.25, -0.1])] },
  { id: "tree", name: "Tree", kind: "plant", fallback: "box", realSize: [3, 6, 3], synonyms: ["oak", "palm", "maple", "trees", "forest"],
    parts: [part("cylinder", [0.12, 0.45, 0.12], [0, -0.275, 0]), part("sphere", [1, 0.62, 1], [0, 0.19, 0])] },
  { id: "pine", name: "Pine tree", kind: "plant", fallback: "box", realSize: [2.5, 7, 2.5], synonyms: ["fir", "spruce", "christmas tree", "conifer"],
    parts: [part("cylinder", [0.1, 0.25, 0.1], [0, -0.375, 0]), part("cone", [1, 0.8, 1], [0, 0.1, 0])] },
  { id: "bush", name: "Bush", kind: "plant", fallback: "sphere", realSize: [1.5, 1, 1.5], synonyms: ["shrub", "hedge", "plant", "flowers"], parts: [part("sphere", [1, 1, 1])] },
  { id: "rock", name: "Rock", kind: "prop", fallback: "sphere", realSize: [1.2, 0.7, 1], synonyms: ["stone", "boulder"], parts: [part("sphere", [1, 1, 1])] },
  { id: "house", name: "House", kind: "building", fallback: "box", realSize: [8, 6, 9], synonyms: ["home", "cottage", "cabin", "hut", "barn", "shed"],
    parts: [box([1, 0.6, 1], [0, -0.2, 0]), part("prism", [1.06, 0.4, 1.02], [0, 0.3, 0]), box([0.13, 0.35, 0.02], [0, -0.325, 0.5])] },
  { id: "building", name: "Building", kind: "building", fallback: "box", realSize: [12, 30, 12], synonyms: ["skyscraper", "tower", "office", "apartment", "block", "hotel", "shop", "store", "factory", "warehouse", "castle"],
    parts: [box([1, 0.97, 1], [0, -0.015, 0]), box([0.6, 0.03, 0.6], [0, 0.485, 0])] },
  { id: "wall", name: "Wall", kind: "building", fallback: "box", realSize: [4, 2.5, 0.25], synonyms: ["barrier", "partition"], parts: [box([1, 1, 1])] },
  { id: "fence", name: "Fence", kind: "building", fallback: "box", realSize: [4, 1.1, 0.1], synonyms: ["railing", "gate"],
    parts: [box([0.03, 1, 1], [-0.48, 0, 0]), box([0.03, 1, 1], [0, 0, 0]), box([0.03, 1, 1], [0.48, 0, 0]), box([1, 0.08, 0.6], [0, 0.3, 0]), box([1, 0.08, 0.6], [0, -0.1, 0])] },
  { id: "door", name: "Door", kind: "building", fallback: "box", realSize: [1, 2.1, 0.1], synonyms: ["doorway", "entrance"], parts: [box([1, 1, 1]), part("sphere", [0.08, 0.04, 1.2], [0.38, 0, 0])] },
  { id: "table", name: "Table", kind: "furniture", fallback: "box", realSize: [1.6, 0.75, 0.9], synonyms: ["desk", "counter", "bar", "workbench"],
    parts: [box([1, 0.06, 1], [0, 0.47, 0]), ...legs(0.46, 0.42, 0.94, [0.04, 0.94, 0.07])] },
  { id: "chair", name: "Chair", kind: "furniture", fallback: "box", realSize: [0.5, 0.9, 0.5], synonyms: ["seat", "stool", "throne"],
    parts: [box([1, 0.06, 1], [0, 0, 0]), box([1, 0.5, 0.08], [0, 0.25, -0.46]), ...legs(0.44, 0.44, 0.5, [0.08, 0.5, 0.08])] },
  { id: "sofa", name: "Sofa", kind: "furniture", fallback: "box", realSize: [2, 0.85, 0.9], synonyms: ["couch", "settee", "armchair"],
    parts: [box([1, 0.5, 1], [0, -0.25, 0]), box([1, 0.5, 0.25], [0, 0.25, -0.375]), box([0.1, 0.25, 1], [0.45, 0.12, 0]), box([0.1, 0.25, 1], [-0.45, 0.12, 0])] },
  { id: "bed", name: "Bed", kind: "furniture", fallback: "box", realSize: [1.6, 0.6, 2.1], synonyms: ["mattress", "cot"],
    parts: [box([1, 0.7, 1], [0, -0.15, 0]), box([1, 1, 0.05], [0, 0, -0.475]), box([0.6, 0.15, 0.15], [0, 0.27, -0.36])] },
  { id: "bench", name: "Bench", kind: "furniture", fallback: "box", realSize: [1.6, 0.85, 0.45], synonyms: ["park bench", "pew"],
    parts: [box([1, 0.06, 1], [0, 0.03, 0]), box([1, 0.35, 0.08], [0, 0.32, -0.46]), ...legs(0.44, 0.4, 0.53, [0.05, 0.53, 0.1])] },
  // Something to stand on. The steps rise away from the camera's side (toward -z), so a figure keyed up them climbs; the floor
  // under each foot is the step it is over (pose.ts), so a body walks the flight instead of floating up a slope.
  { id: "stairs", name: "Stairs", kind: "building", fallback: "box", realSize: [1.2, 2, 3.4], synonyms: ["staircase", "steps", "stairway", "flight of stairs", "stair"],
    parts: STEPS },
  { id: "landing", name: "Landing", kind: "building", fallback: "box", realSize: [1.2, 2, 1.2], synonyms: ["platform", "stage", "podium", "dais", "mezzanine"], parts: [box([1, 1, 1])] },
  { id: "lamp-post", name: "Lamp post", kind: "building", fallback: "box", realSize: [0.3, 4, 0.3], synonyms: ["street light", "lamp", "pole", "light pole", "sign post"],
    parts: [part("cylinder", [0.4, 0.96, 0.4], [0, -0.02, 0]), part("sphere", [1, 0.08, 1], [0, 0.46, 0])] },
  { id: "crate", name: "Crate", kind: "prop", fallback: "box", realSize: [0.6, 0.6, 0.6], synonyms: ["box", "package", "parcel", "chest", "suitcase", "cardboard box"], parts: [box([1, 1, 1])], grip: [0, 0, 0.5] },
  { id: "barrel", name: "Barrel", kind: "prop", fallback: "cylinder", realSize: [0.6, 0.9, 0.6], synonyms: ["drum", "bin", "trash can", "keg"], parts: [part("cylinder", [1, 1, 1])] },
  { id: "ball", name: "Ball", kind: "prop", fallback: "sphere", realSize: [0.22, 0.22, 0.22], synonyms: ["football", "soccer ball", "basketball", "orb"], parts: [part("sphere", [1, 1, 1])], grip: [0, 0.5, 0] },
  { id: "sword", name: "Sword", kind: "prop", fallback: "box", realSize: [0.08, 1, 0.04], synonyms: ["blade", "katana", "saber", "knife", "dagger"],
    parts: [box([0.5, 0.75, 0.6], [0, -0.125, 0]), box([1, 0.03, 1], [0, 0.26, 0]), part("cylinder", [0.4, 0.22, 0.9], [0, 0.39, 0])], grip: [0, 0.38, 0] },
  { id: "stick", name: "Stick", kind: "prop", fallback: "cylinder", realSize: [0.06, 0.9, 0.06], synonyms: ["bat", "staff", "cane", "club", "pole", "torch", "broom", "rod"], parts: [part("cylinder", [1, 1, 1])], grip: [0, 0.4, 0] },
  { id: "phone", name: "Phone", kind: "prop", fallback: "box", realSize: [0.08, 0.15, 0.01], synonyms: ["smartphone", "mobile", "cellphone", "remote"], parts: [box([1, 1, 1])], grip: [0, 0, 0] },
  { id: "bag", name: "Bag", kind: "prop", fallback: "box", realSize: [0.35, 0.4, 0.15], synonyms: ["handbag", "backpack", "briefcase", "purse", "shopping bag"], parts: [box([1, 0.8, 1], [0, -0.1, 0]), box([0.5, 0.2, 0.3], [0, 0.4, 0])], grip: [0, 0.5, 0] },
  { id: "screen", name: "Screen", kind: "prop", fallback: "box", realSize: [1.2, 0.7, 0.06], synonyms: ["tv", "television", "monitor", "laptop", "billboard", "sign", "poster", "painting", "window", "mirror"], parts: [box([1, 1, 1])] },
];

export interface LayoutLibrary {
  version: string;
  assets: readonly LayoutAsset[];
  /** Clips beyond the built-in ones, or better ones under the same name. */
  clips?: readonly ClipDef[];
  /** What a figure plays on its own when standing, walking and running. Built-in idle, walk and run when left out. */
  auto?: Partial<Record<RigId, { idle: string; walk: string; run: string }>>;
  /** Rigs drawn with pack mesh segments when the pack data is loaded. */
  figures?: readonly RigId[];
  /** File holding the pack data, in the app's public `layout` folder. */
  data?: string;
}
export const BUILTIN_LIBRARY: LayoutLibrary = { version: BUILTIN_LIBRARY_VERSION, assets: ASSETS };

/** The built-in library plus a pack catalogue. Pack assets come first, so a name matches the pack's model before a built-in shape. */
export function packLibrary(catalogue: PackCatalogue): LayoutLibrary {
  if (!catalogue.version) return BUILTIN_LIBRARY;
  const hides = new Set(catalogue.hides);
  const packs: LayoutAsset[] = catalogue.assets.map((a) => ({ ...a, synonyms: [...a.synonyms] }));
  return {
    version: catalogue.version,
    assets: [...packs, ...ASSETS.map((a) => (hides.has(a.id) ? { ...a, hidden: true } : a))],
    clips: packClipDefs(catalogue),
    ...(catalogue.auto ? { auto: catalogue.auto } : {}),
    ...(catalogue.figures ? { figures: catalogue.figures } : {}),
    data: catalogue.data,
  };
}

/** The newest library: what new scenes are staged with. */
export const LATEST_LIBRARY: LayoutLibrary = packLibrary(PACK_CATALOGUE);

/** The library a scene's `library` field names. Version 1 scenes and `builtin-1` keep the built-in clips and shapes. */
export function libraryFor(version: string | undefined): LayoutLibrary {
  if (!version || version === BUILTIN_LIBRARY_VERSION) return BUILTIN_LIBRARY;
  return LATEST_LIBRARY;
}

export function findAsset(id: string, library: LayoutLibrary = LATEST_LIBRARY): LayoutAsset | undefined {
  return library.assets.find((a) => a.id === id);
}

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9 -]/g, " ").replace(/\s+/g, " ").trim();
const plural = (w: string) => (w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.endsWith("es") && /(sh|ch|x|s)es$/.test(w) ? w.slice(0, -2) : w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/**
 * The asset a name stands for ("Rex the dog" → dog, "Police car" → car), or undefined.
 * Longer phrases win over single words, and the last matching word wins, so "dog bed" is a bed and "police officer" is a person.
 */
export function matchAsset(label: string, library: LayoutLibrary = LATEST_LIBRARY): LayoutAsset | undefined {
  const text = ` ${words(label).split(" ").map(plural).join(" ")} `;
  let best: { asset: LayoutAsset; at: number; len: number } | undefined;
  for (const asset of library.assets) {
    if (asset.hidden) continue;
    for (const name of [asset.id.replace(/-/g, " "), asset.name.toLowerCase(), ...asset.synonyms]) {
      const phrase = ` ${words(name).split(" ").map(plural).join(" ")} `;
      const at = text.lastIndexOf(phrase);
      if (at < 0) continue;
      const end = at + phrase.length;
      if (!best || end > best.at || (end === best.at && phrase.length > best.len)) best = { asset, at: end, len: phrase.length };
    }
  }
  return best?.asset;
}

/** The plain block for something the library does not have (section 11.4): vehicles lie flat, trees and towers stand up. */
const FALLBACKS: Array<{ words: RegExp; shape: SceneShape; size: Vec3 }> = [
  { words: /\b(plane|jet|airplane|aircraft|helicopter|tank|rocket|spaceship|submarine|wagon|carriage|cart)\b/, shape: "box", size: [3, 2, 8] },
  { words: /\b(statue|pillar|column|tower|totem|cactus|bamboo|mast|antenna|chimney|post)\b/, shape: "box", size: [0.8, 4, 0.8] },
  { words: /\b(planet|moon|sun|globe|balloon|bubble|egg|apple|orange|head)\b/, shape: "sphere", size: [0.5, 0.5, 0.5] },
  { words: /\b(bird|fish|snake|dragon|dinosaur|bear|lion|tiger|elephant|creature|beast|animal)\b/, shape: "capsule", size: [0.8, 1, 1.6] },
  { words: /\b(rug|carpet|mat|road|floor|pool|stage|platform|helipad)\b/, shape: "box", size: [3, 0.05, 3] },
  { words: /\b(cup|mug|glass|bottle|can|jar|vase|candle)\b/, shape: "cylinder", size: [0.08, 0.15, 0.08] },
  { words: /\b(book|letter|card|paper|map|tablet)\b/, shape: "box", size: [0.2, 0.03, 0.28] },
  { words: /\b(shoes?|sneakers?|boots?|watch|product|perfume|jewel\w*|ring|necklace|camera|headphones?|speaker|gadget|toy|hat|helmet)\b/, shape: "box", size: [0.3, 0.15, 0.3] },
];

/** The block for a name with no library match. `known` is false when no word in the name says what it is. */
export function fallbackFor(label: string): { shape: SceneShape; size: Vec3; known: boolean } {
  const text = words(label);
  for (const f of FALLBACKS) if (f.words.test(text)) return { shape: f.shape, size: f.size, known: true };
  return { shape: "box", size: [1, 1, 1], known: false };
}

/** What a subject looks like in words for the prompt: "figure", "four-legged figure", "car-shaped block". */
export function assetShapeWord(asset: LayoutAsset | undefined, shape: SceneShape): string {
  if (!asset) return shape;
  if (asset.rig === "person") return "figure";
  if (asset.rig) return "four-legged figure";
  if (asset.mesh) return `clay ${asset.name.toLowerCase()}`;
  return `${asset.name.toLowerCase()}-shaped block`;
}

const m = (n: number) => `${Math.round(n * 100) / 100}`;

const KIND_WORDS: Record<ClipKind, string> = { attack: "attacks", ranged: "ranged", reaction: "reactions", defend: "guard and dodge", gesture: "gestures", work: "work", pose: "poses", locomotion: "travel" };

/** Clip names grouped by what they are for; attacks show when their contact lands after they start, and with which limb. */
function clipGroups(rig: RigId, library: LayoutLibrary): string {
  const groups = new Map<string, string[]>();
  for (const name of clipNames(rig, library)) {
    const def = clipFor(rig, name, library)!;
    const kind = def.kind ?? "other";
    let label = name;
    if (def.kind === "attack") { const hit = measureClip(def); if (hit) label = `${name} ${m(hit.impact)}s ${hit.limb}`; }
    groups.set(kind, [...(groups.get(kind) ?? []), label]);
  }
  const order = [...CLIP_KINDS, "other"];
  return order.filter((k) => groups.has(k)).map((k) => `${KIND_WORDS[k as ClipKind] ?? "other"}: ${groups.get(k)!.join(", ")}`).join("; ");
}

/** The trimmed catalogue the model sees when it stages a scene: ids, sizes and clip names. It never sees a file or a path. */
export function libraryCatalogue(library: LayoutLibrary = LATEST_LIBRARY): string {
  const offered = library.assets.filter((a) => !a.hidden);
  const rigLines = (Object.keys(RIGS) as RigId[]).map((rig) => {
    const ids = offered.filter((a) => a.rig === rig).map((a) => `${a.id} (${m(a.realSize[0])}×${m(a.realSize[1])}×${m(a.realSize[2])} m)`);
    const bones = RIGS[rig].bones.map((bone) => bone.name).join(", ");
    return `- ${rig === "person" ? "Figures" : "Four-legged figures"}: ${ids.join(", ")}. Bones: ${bones}.\n  Clips: ${clipGroups(rig, library)}.`;
  });
  const props = offered.filter((a) => !a.rig).map((a) => `${a.id} ${m(a.realSize[0])}×${m(a.realSize[1])}×${m(a.realSize[2])}`);
  return [
    `Library ${library.version}. Use these ids in "asset"; never invent one. Sizes are width × height × depth in metres.`,
    ...rigLines,
    `- Props: ${props.join(", ")}.`,
    `Reach limbs for figures: ${Object.keys(PERSON_RIG.limbs).join(", ")}, head-look. Four-legged figures take head-look only.`,
  ].join("\n");
}
