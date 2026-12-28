import { clipText, NAME_MAX } from "./clip.js";
import { readForName, withoutLonger } from "./everyday-names.js";
import type { PlannedShot } from "./parse.js";
import { oneSpaced } from "./spaces.js";
import { actionWords, pieceText, setPiece, wordPieces, type WordPiece } from "./words.js";

/**
 * Spatial continuity: who stands where, which way they face, and which side of the line the camera keeps, the same in every
 * shot of a place. Each shot is made alone, so nothing but its words tells a model where anyone is; when the words of two
 * shots disagree, people swap sides across a cut or face away from the person they are talking to.
 *
 * One spatial plan is made per place, once per plan, from (in order) the planner's own layout, the review's, and a free
 * reading of the shots: a prop the layout gives a side to places the person who belongs to it ("steps down from the red
 * truck"), else the place's first wide shot, else the first shot that places them. Fixing everyone's side fixes the camera's
 * side of the line. The plan is then walked shot by shot: a shot that shows someone cross (walks past, swaps places) moves
 * them, and the new sides hold from there. Everything else that reads a side (eyelines, the listener over a shoulder) reads
 * it from here.
 */

export type Side = "left" | "right";
/** A place's layout as the planner or the review writes it. `by` is the prop a person belongs to. */
export type PlannedLayout = { place: string; people: Array<{ name: string; side: Side | null; by?: string }>; props: Array<{ name: string; side: Side }> };
export type SpatialSource = "planner" | "prop" | "wide" | "first";
export type SpatialPlan = { place: string; sides: Map<string, Side>; from: Map<string, SpatialSource>; props: Array<{ name: string; side: Side }> };

export type SpatialContext = {
  /** The plan's people. Only these are ever read as people. */
  names: readonly string[];
  /** The layout the planner or the review wrote, when there is one. */
  layout?: readonly PlannedLayout[] | null;
  /** The shared scene's words (its props line carries the fixed layout), for a short set in one place. */
  scene?: { setting?: string; props?: string } | null;
};

export type SpatialFault = { shot: number; kind: "side" | "facing" | "shoulder"; problem: string };

const escapeName = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** One character for one, so a place in what is read is the same place in the text: some planners write "whale’s" and "frame‑left". */
const plainMarks = (text: string) => text.replace(/[\u2019\u02bc]/g, "'").replace(/[\u2010\u2011]/g, "-").replace(/[\u00a0\u202f]/g, " ");
const unquoted = (text: string) => plainMarks(text).replace(/["“][^"”\n]*["”]/g, (all) => " ".repeat(all.length));
const other = (side: Side): Side => (side === "left" ? "right" : "left");
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const placeOfShot = (shot: PlannedShot) => (shot.location ?? shot.scene ?? shot.place ?? "").trim().toLowerCase();

/** Every piece of a shot that says where people are, all of it sent. A script's filmable line sits inside its prompt already. */
type SpatialField = WordPiece;
/** In a shot cut between angles people pass and are thrown past each other, so only its first frame says where they stand. */
const spatialPieces = (shot: PlannedShot): SpatialField[] => (shot.angles?.length ? ["openState"] : wordPieces(shot).filter((piece) => piece !== "visual"));
/** The pieces that say where people start, before anything moves them. */
const START: readonly SpatialField[] = ["prompt", "blocking", "openState"];
const WIDE_TYPES = new Set(["wide", "extreme-wide"]);
const isWide = (shot: PlannedShot) => (shot.shotType ? WIDE_TYPES.has(shot.shotType) : shot.framing === "establishing" || shot.framing === "wide");

// ---------------------------------------------------------------- reading a layout

/** A layout as the planner or the review may write it; anything unreadable is dropped. */
export function parseLayout(raw: unknown): PlannedLayout[] {
  const rows = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const text = (v: unknown, max: number) => (typeof v === "string" ? clipText(v.replace(/\s+/g, " "), max) : "");
  const side = (v: unknown): Side | null => { const s = text(v, 20).toLowerCase(); return /\bleft\b/.test(s) ? "left" : /\bright\b/.test(s) ? "right" : null; };
  const out: PlannedLayout[] = [];
  for (const row of rows) {
    const rec = row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    if (!rec) continue;
    const people = (Array.isArray(rec.people) ? rec.people : []).flatMap((p) => { const r = p as Record<string, unknown> | null; const name = text(r?.name, NAME_MAX); const by = text(r?.by, NAME_MAX); return name ? [{ name, side: side(r?.side), ...(by ? { by } : {}) }] : []; });
    const props = (Array.isArray(rec.props) ? rec.props : []).flatMap((p) => { const r = p as Record<string, unknown> | null; const name = text(r?.name, NAME_MAX); const at = side(r?.side); return name && at ? [{ name, side: at }] : []; });
    if (people.length || props.length) out.push({ place: text(rec.place, NAME_MAX), people, props });
  }
  return out;
}

/** The fixed props a scene's words give a side to: "Red taco truck frame-left, yellow taco truck frame-right". */
export function propsInWords(text: string): Array<{ name: string; side: Side }> {
  const out: Array<{ name: string; side: Side }> = [];
  for (const part of oneSpaced(unquoted(text)).split(/[,;.]|\s+and\s+/)) {
    const m = /^\s*(?:an? |the |one |two )?(.+?)\s+(?:(?:stands?|parked|sits?|is|are|standing|sitting)\s+)?(?:(?:at|on|in|to)\s+)?(?:the\s+)?frame[- ](left|right)\b/i.exec(part);
    const name = m?.[1]?.replace(/\s+/g, " ").trim().toLowerCase().replace(/\s+(?:visible|parked|standing|sitting|seen|looming|waiting|still)$/, "") ?? "";
    // One prop, one entry: "red truck" is the "red taco truck" already listed.
    if (m && name && name.split(" ").length <= 5 && !out.some((row) => row.name === name || propPattern(row.name).test(name) || propPattern(name).test(row.name))) out.push({ name, side: m[2]!.toLowerCase() as Side });
  }
  return out;
}

/** A prop named in a text: its first and last words, in order, close together ("red truck" finds "red taco truck"). */
function propPattern(name: string): RegExp {
  const words = name.toLowerCase().split(/\s+/).filter((word) => !/^(?:the|an?)$/.test(word)).map(escapeName);
  if (words.length <= 1) return new RegExp(`\\b${words[0] ?? "\\b\\B"}\\b`, "i");
  return new RegExp(`\\b${words[0]}\\b(?:\\s+[\\w-]+){0,3}?\\s+${words[words.length - 1]}\\b`, "i");
}

const BELONGS = /\b(?:steps?|stepping|climbs?|climbing|jumps?|bursts?|emerges?|comes?|walks?)(?: \w+)? (?:down |out )?(?:from|of|out of)|\b(?:exits?|exiting|leaves|leaving)\b|\b(?:leans?|leaning)(?: \w+)? (?:out of|from|on|against|out from)|\b(?:stands?|standing|waits?|waiting|sits?|sitting|works?|working)(?: \w+)? (?:beside|by|next to|at|in front of|inside|in|behind)|\b(?:beside|next to|inside)\b|\bin the (?:\w+ )?(?:window|door|doorway|hatch|cab) of|\bat the (?:\w+ )?(?:window|door|counter|hatch|wheel) of|\bframed (?:\w+ ){0,4}?in\b/i;

/** The prop a shot's words tie a person to ("steps down from the red taco truck"), or null. */
function belongsTo(text: string, name: string, names: readonly string[], props: readonly { name: string; side: Side }[]): { name: string; side: Side } | null {
  for (const clause of withoutLonger(unquoted(text), name, names).split(/[.;]/)) {
    const at = new RegExp(`(?<![\\p{L}])${escapeName(name)}(?![\\p{L}])`, "u").exec(clause);
    if (!at) continue;
    const after = clause.slice(at.index + name.length);
    // The prop named first after the person: "Ada climbs out of the green van and Ben leans on the blue van" gives Ada the green one.
    const nearest = props.map((prop) => ({ prop, found: propPattern(prop.name).exec(after) })).filter((row) => row.found).sort((a, b) => a.found!.index - b.found!.index)[0];
    if (!nearest) continue;
    const owned = new RegExp(`^'s\\s+(?:[\\w-]+\\s+){0,2}?${propPattern(nearest.prop.name).source}`, "i").test(after);
    // Up to the prop, with no comma between: the words that say how the person relates to it.
    const between = after.slice(0, nearest.found!.index);
    if (owned || (!between.includes(",") && between.length <= 60 && BELONGS.test(between))) return nearest.prop;
  }
  return null;
}

// ---------------------------------------------------------------- what a shot says

const FRAME_SIDE = /\bframe[- ](left|right)\b/gi;
const AIMED = /\b(?:at|toward|towards|to face|facing|faces|pointing|points|looks?|looking|gaz\w+|star\w+|aim\w*|past)\b/i;

type Placed = { name: string; side: Side; field: SpatialField; at: number; length: number };
type Way = "in" | "out" | "to";

/** Getting about, for as long as a shot lasts: walking, riding, flying. */
const TRAVEL = "walk(?:s|ing)?|strid(?:es?|ing)|march(?:es|ing)?|runs?|running|sprint(?:s|ing)?|rac(?:es?|ing)|rid(?:es?|ing)|pedal(?:s|ling|ing)?|cycl(?:es?|ing)|driv(?:es?|ing)|charg(?:es?|ing)|gallop(?:s|ing)?|fl(?:y|ies|ying)|glid(?:es?|ing)|sail(?:s|ing)?|skat(?:es?|ing)|speed(?:s|ing)?|head(?:s|ing)|hurr(?:y|ies|ying)|swims?|swimming|div(?:es?|ing)|leap(?:s|ing)?";
/** A move from one spot to another. */
const SHIFT = "steps?|stepping|cross(?:es|ing)?|mov(?:es?|ing)|slid(?:es?|ing)|slips?|slipping|dart(?:s|ing)?|dash(?:es|ing)?|jump(?:s|ing)?";
const GOING = new RegExp(`\\b(?:${TRAVEL}|${SHIFT}|comes?|coming|goes|going|bolt(?:s|ing)?|push(?:es|ing|ed)?|pull(?:s|ing|ed)?|drag(?:s|ging|ged)?|sw(?:ings?|inging|ung)|roll(?:s|ing|ed)?|throw(?:s|ing|n)?|hurl(?:s|ing|ed)?|fl(?:ings?|inging|ung)|knock(?:s|ed)?|carr(?:y|ies|ying|ied)|falls?|falling|tumbl(?:es?|ing)|climb(?:s|ing)?|crawl(?:s|ing)?|creep(?:s|ing)?|sneak(?:s|ing)?|stagger(?:s|ing)?|stumbl(?:es?|ing)|drift(?:s|ing)?|float(?:s|ing)?|bursts?|bursting|disappear(?:s|ing)?|vanish(?:es|ing)?|retreat(?:s|ing)?|advanc(?:es?|ing)|circl(?:es?|ing)|return(?:s|ing)?)\\b`, "i");
const TURNS_TO = /\b(?:turn(?:s|ing)?|pivot(?:s|ing)?|spins?|spinning|lean(?:s|ing)?|reach(?:es|ing)?|gestur(?:es?|ing)|nods?|nodding)\b[^.,;]*\bto(?:\s+the)?\s*$/i;
/**
 * The side someone comes in by, leaves by or is sent to is the way they go, not where they stand: "swings in from
 * frame-right", "exits frame-left", "crosses to frame-right". Read as a place, an entrance was turned round and the shot could
 * not be filmed. `words` run from the name to the side; null when the side is a place.
 */
function wayOf(words: string): Way | "aim" | null {
  if (/\bfrom(?:\s+the)?\s*$/i.test(words)) return "in";
  if (/\benter(?:s|ing)?(?:\s+(?:the\s+)?(?:shot|frame|scene|view))?(?:\s+(?:on|by|through|via))?\s*$/i.test(words)) return "in";
  if (/\b(?:exit(?:s|ing)?|leaves|leaving)(?:\s+(?:the\s+)?(?:shot|frame|scene|view))?(?:\s+(?:on|by|through|via|to))?\s*$/i.test(words)) return "out";
  if (TURNS_TO.test(words)) return "aim";
  if (!GOING.test(words)) return null;
  if (/\b(?:out|off|away)(?:\s+of\s+(?:the\s+)?(?:shot|frame|scene|view))?(?:\s+(?:on|by|to))?\s*$/i.test(words)) return "out";
  if (/\bin\s*$/i.test(words)) return "in";
  // "Mina rides frame-left" is where she is as she rides; "Grim steps frame-right" is where he goes.
  return /\b(?:to|into|over|across|back|through)(?:\s+the)?\s*$/i.test(words) || new RegExp(`\\b(?:${SHIFT})\\s*$`, "i").test(words) ? "to" : null;
}

/** A part of someone, which says little of where they stand: "drops onto the whale's back frame-left" is not the whale's place. */
const PART_OF = /^'s\s+(?:[\w-]+\s+){0,2}?(?:shoulders?|back|head|neck|brow|jaw|snout|side|flank|fins?|tail|wings?|arms?|hands?|palms?)\b/i;

/**
 * Where a shot's words put each of the plan's people and props ("Marco frame-left", "the red truck frame-right"), and apart
 * from those the sides people come in by, leave by or go to.
 */
function placements(shot: PlannedShot, names: readonly string[], props: readonly { name: string; side: Side }[], fields: readonly SpatialField[] = spatialPieces(shot)): { people: Placed[]; props: Placed[]; ways: Array<Placed & { way: Way }> } {
  const people: Placed[] = [];
  const things: Placed[] = [];
  const ways: Array<Placed & { way: Way }> = [];
  for (const field of fields) {
    const text = unquoted(pieceText(shot, field));
    if (!text.trim()) continue;
    let last = 0;
    for (const m of text.matchAll(FRAME_SIDE)) {
      // The words before the side, back to the last comma, stop or side: whoever is named nearest in them stands there.
      const start = Math.max(last, text.lastIndexOf(",", m.index!) + 1, text.lastIndexOf(";", m.index!) + 1, text.lastIndexOf(".", m.index!) + 1, text.lastIndexOf(":", m.index!) + 1);
      last = m.index! + m[0].length;
      const lead = text.slice(start, m.index!);
      let near: { name: string; at: number } | null = null;
      for (const name of names) {
        const found = [...withoutLonger(lead, name, names).matchAll(new RegExp(`(?<![\\p{L}])${escapeName(name)}(?![\\p{L}])`, "gu"))].pop();
        if (found && (!near || found.index! > near.at)) near = { name, at: found.index! };
      }
      // The prop named nearest the side, when several are named.
      const prop = props.map((row) => ({ row, at: [...lead.matchAll(new RegExp(propPattern(row.name).source, "gi"))].pop()?.index ?? -1 })).filter((found) => found.at >= 0).sort((a, b) => b.at - a.at)[0]?.row;
      const side = m[1]!.toLowerCase() as Side;
      const here = { side, field, at: m.index!, length: m[0].length };
      if (near) {
        const between = lead.slice(near.at + near.name.length);
        const propAfter = prop ? propPattern(prop.name).exec(between) : null;
        // A side said of two people is neither's place: "Yuki and Shadow enter from frame-left" put Shadow on the wrong side.
        const shared = names.some((name) => name !== near!.name && new RegExp(`(?<![\\p{L}])${escapeName(name)}\\s*(?:,\\s*)?and\\s+(?:the\\s+)?$`, "u").test(withoutLonger(lead.slice(0, near!.at), name, names)));
        // "Ada waits as the camera slides to frame-right" says nothing of where she is.
        if (/\bcamera\b(?![- ](?:left|right))/i.test(between)) continue;
        const way = wayOf(between);
        if (way) { if (way !== "aim" && !shared && !propAfter && between.length <= 70) ways.push({ name: near.name, ...here, way }); continue; }
        // "Marco points at the truck frame-right" places the truck; "Marco steps down from the truck frame-left" places both.
        if (!shared && !AIMED.test(propAfter ? between.slice(0, propAfter.index) : between) && between.length <= 70 && !/'s\s*$/.test(between) && !PART_OF.test(between)) people.push({ name: near.name, ...here });
        if (propAfter) things.push({ name: prop!.name, ...here });
      } else if (prop && !wayOf(lead.slice([...lead.matchAll(new RegExp(propPattern(prop.name).source, "gi"))].map((found) => found.index! + found[0].length).pop() ?? 0))) things.push({ name: prop.name, ...here });
    }
  }
  return { people, props: things, ways };
}

/** Everything a shot's words say about sides: who and what stands where, and which way people come in, leave or go. */
type Said = { name: string; how: "at" | Way; side: Side };
function sidesSaid(shot: PlannedShot, names: readonly string[], props: readonly { name: string; side: Side }[]): Said[] {
  const all = placements(shot, names, props);
  return [...[...all.people, ...all.props].map((row): Said => ({ name: row.name, how: "at", side: row.side })), ...all.ways.map((row): Said => ({ name: row.name, how: row.way, side: row.side }))];
}

/**
 * Where new words for a shot put someone or something on the other side of the frame from the shot itself, said in plain
 * words. The shot's own parts are right: its picture is drawn from them, and the shots around it join on them.
 */
export function sidesAgainst(shot: PlannedShot, words: string, names: readonly string[]): string[] {
  const props = propsInWords(spatialPieces(shot).map((field) => pieceText(shot, field)).join(" . "));
  const held = sidesSaid(shot, names, props);
  const HOW = { at: "is", in: "comes in from", out: "leaves by", to: "goes to" } as const;
  return sidesSaid({ prompt: words, durationSec: shot.durationSec, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [] }, names, props).flatMap((row) => {
    const own = held.filter((was) => was.name === row.name && was.how === row.how);
    // Someone the shot has on both sides changes side in it, and either is right.
    if (!own.length || own.some((was) => was.side === row.side)) return [];
    return [`${names.includes(row.name) ? row.name : `The ${row.name}`} ${HOW[row.how]} frame-${own[0]!.side} in this shot, not frame-${row.side}.`];
  });
}

const MOVES = "(?:walks?|walking|steps?|stepping|strides?|striding|runs?|running|moves?|moving|circles?|circling|crosses|crossing|slips?|slipping|darts?|darting|squeezes?|pushes)";
const SWAP = /\b(?:swap|swaps|swapping|switch|switches|switching|change|changes|changing|trade|trades|trading) (?:places|sides|positions)\b|\bcross(?:es|ing)? (?:to|over to) (?:the )?(?:other|opposite|far) side\b|\b(?:walks?|steps?|moves?|crosses|circles?) (?:\w+ ){0,3}?to the (?:other|opposite|far) side of\b/i;

/**
 * Whether a shot's words show someone change side: a walk past or round another of the plan's people, or a swap of places.
 * "Behind him" and "in front of her" are everywhere in a shot's words (a shadow, clasped hands), so only a named person, or
 * "past her", counts.
 */
export function showsCross(shot: PlannedShot, names: readonly string[]): boolean {
  const words = unquoted([shot.prompt, actionWords(shot), shot.blocking ?? ""].join(" . "));
  if (SWAP.test(words)) return true;
  if (new RegExp(`\\b${MOVES}\\b[^.,;]{0,40}?\\bpast (?:her|him|them|each other|one another)\\b`, "i").test(words)) return true;
  return names.some((name) => new RegExp(`\\b${MOVES}\\b[^.,;]{0,40}?\\b(?:past|around|round|behind|in front of) ${escapeName(name)}(?![\\p{L}])`, "iu").test(readForName(words, name, names)));
}

// ---------------------------------------------------------------- the plan

/** One spatial plan per place, in the order the short reaches them. */
export function spatialPlans(shots: readonly PlannedShot[], ctx: SpatialContext): Map<string, SpatialPlan> {
  const plans = new Map<string, SpatialPlan>();
  const places = [...new Set(shots.map(placeOfShot))];
  for (const place of places) {
    const here = shots.filter((shot) => placeOfShot(shot) === place);
    const written = (ctx.layout ?? []).find((row) => same(row.place, place)) ?? (places.length === 1 ? (ctx.layout ?? [])[0] : undefined);
    const props: Array<{ name: string; side: Side }> = [];
    const addProp = (row: { name: string; side: Side }) => { if (!props.some((p) => same(p.name, row.name) || propPattern(p.name).test(row.name.toLowerCase()) || propPattern(row.name).test(p.name))) props.push({ name: row.name.toLowerCase(), side: row.side }); };
    for (const row of written?.props ?? []) addProp(row);
    // The shared scene is this place's when the short has one place.
    if (places.length === 1 && ctx.scene) for (const row of propsInWords(`${ctx.scene.props ?? ""}. ${ctx.scene.setting ?? ""}`)) addProp(row);
    const lead = here.find(isWide) ?? here[0];
    if (lead) for (const row of propsInWords(lead.prompt)) if (!ctx.names.some((name) => new RegExp(`\\b${escapeName(name)}\\b`, "i").test(row.name))) addProp(row);

    const sides = new Map<string, Side>();
    const from = new Map<string, SpatialSource>();
    const set = (name: string, side: Side, source: SpatialSource) => { if (!sides.has(name)) { sides.set(name, side); from.set(name, source); } };
    for (const person of written?.people ?? []) {
      const name = ctx.names.find((row) => same(row, person.name));
      const by = person.by ? props.find((prop) => propPattern(prop.name).test(person.by!.toLowerCase()) || propPattern(person.by!).test(prop.name)) : undefined;
      if (name && (person.side ?? by?.side)) set(name, (person.side ?? by!.side)!, "planner");
    }
    for (const name of ctx.names) {
      for (const shot of here) {
        const prop = belongsTo([shot.prompt, shot.blocking ?? "", shot.openState ?? "", actionWords(shot)].join(" . "), name, ctx.names, props);
        if (prop) { set(name, prop.side, "prop"); break; }
      }
    }
    if (lead && isWide(lead) && !showsCross(lead, ctx.names)) for (const row of placements(lead, ctx.names, props, START).people) set(row.name, row.side, "wide");
    for (const shot of here) { if (showsCross(shot, ctx.names)) break; for (const row of placements(shot, ctx.names, props, START).people) set(row.name, row.side, "first"); }
    // Someone no words place anywhere stands on the side they first come in by.
    for (const shot of here) { if (showsCross(shot, ctx.names)) break; for (const row of placements(shot, ctx.names, props, START).ways) if (row.way === "in") set(row.name, row.side, "first"); }
    plans.set(place, { place, sides, from, props });
  }
  return plans;
}

/**
 * The sides in force at each shot. They start from the place's plan; a shot that shows a cross moves whoever its words then
 * place (or, with nothing said, swaps the people it names), and the new sides hold from the next shot on. A person the plan
 * could not place takes the side of the first shot that places them.
 */
export function sidesByShot(shots: readonly PlannedShot[], ctx: SpatialContext): Array<{ sides: Map<string, Side>; props: readonly { name: string; side: Side }[]; cross: boolean; anchors: number }> {
  const plans = spatialPlans(shots, ctx);
  const live = new Map<string, Map<string, Side>>();
  return shots.map((shot) => {
    const place = placeOfShot(shot);
    const plan = plans.get(place)!;
    if (!live.has(place)) live.set(place, new Map(plan.sides));
    const now = live.get(place)!;
    const before = new Map(now);
    const cross = showsCross(shot, ctx.names);
    if (cross) {
      const ends = placements(shot, ctx.names, plan.props, ["endState"]).people;
      const start = placements(shot, ctx.names, plan.props, START);
      const said = ends.length ? ends : [...start.people, ...start.ways.filter((row) => row.way === "to")].filter((row) => before.get(row.name) && before.get(row.name) !== row.side);
      if (said.length) for (const row of said) now.set(row.name, row.side);
      else {
        const words = unquoted([shot.prompt, actionWords(shot), shot.blocking ?? ""].join(" . "));
        for (const name of ctx.names) if (before.has(name) && new RegExp(`(?<![\\p{L}])${escapeName(name)}(?![\\p{L}])`, "u").test(withoutLonger(words, name, ctx.names))) now.set(name, other(before.get(name)!));
      }
    } else {
      const start = placements(shot, ctx.names, plan.props, START);
      for (const row of [...start.people, ...start.ways.filter((way) => way.way === "in")]) if (!now.has(row.name)) { now.set(row.name, row.side); before.set(row.name, row.side); }
      // Someone who goes over to the other side is wherever the next words put them, not back where they were.
      for (const row of placements(shot, ctx.names, plan.props).ways) if (row.way === "to" && now.get(row.name) && now.get(row.name) !== row.side) now.delete(row.name);
    }
    // A line needs two things to hold it: with one person and no fixed prop there is no side to keep.
    return { sides: before, props: plan.props, cross, anchors: new Set([...before.keys(), ...plan.props.map((row) => `prop:${row.name}`)]).size };
  });
}

/** A place's spatial plan in a sentence, for the review and the report. */
export function spatialLine(plan: SpatialPlan): string {
  const people = [...plan.sides].map(([name, side]) => `${name} stands frame-${side} and faces camera-${other(side)}`);
  const props = plan.props.map((row) => `${row.name} frame-${row.side}`);
  return [...people, ...props].join("; ");
}

// ---------------------------------------------------------------- facing

const TOWARD = /\b(?:fac(?:e|es|ing)|looks?|looking|gaz\w+|star\w+|glanc\w+|watch(?:es|ing)?|turn(?:s|ing|ed)?|eyes?|points?|pointing|aim\w*|leans?|leaning|steps?|stepping|walks?|walking|strides?|striding|advanc\w+|extends?|extending|reach\w*|gestur\w+|toward|towards)\b/i;
/** The part of it that is a look, a turn or a reach, not a way to go. */
const LOOKS = /\b(?:fac(?:e|es|ing)|looks?|looking|gaz\w+|star(?:es?|ing)|glanc\w+|watch(?:es|ing)?|turn(?:s|ing|ed)?|points?|pointing|aim\w*|leans?|leaning|steps?|stepping|extends?|extending|reach\w*|gestur\w+)\b/gi;
const AWAY = /\b(?:away|backs? to|back to (?:the )?camera|from behind|turns? (?:his|her|their) backs?|back(?:ward|wards)?|retreats?|recoils?|staggers?|stumbles?)\b/i;
const TARGET = /\b(?:at|toward|towards|to|facing|faces|face)\s+(?:the\s+|his\s+|her\s+|their\s+)?$/i;
const DIRECTION = /\b(camera|screen)[- ](left|right)\b|\b(?:fac(?:es|ing|e)|looks?|looking|gaz(?:es|ing)|star(?:es|ing)|turns?|turning)\s+(?:toward\s+|towards\s+)?(frame)[- ](left|right)\b/gi;

/** Where a subject stands in a sentence: at its start, or after a comma or a joining word. */
const OPENS = "(?:^\\s*|[,;.]\\s*|\\b(?:and|while|as|when|then|but|until|before|after)\\s+)";
/** What someone looks with is that person looking: "the whale's amber eye watches"; not where they are: "on the whale's head". */
const LOOKS_WITH = /^['’]s\s+(?:[\w-]+\s+){0,3}?(?:eyes?|gaze|stare|glance|face|head|body)\b/i;
/** Someone named only for being near: "hangs beside the Whale", "between herself and Marco". They are not the one looking. */
const NEAR = /\b(?:beside|behind|near|past|above|below|under|beneath|against|alongside|around|from|opposite|next to|in front of|across from)\s+(?:the\s+)?$|\bbetween\s+(?:[^,;.]*\band\s+)?(?:the\s+)?$/i;
const AT_START = new RegExp(`${OPENS}(?:the\\s+)?$`, "i");
/** The people a text names, in order, each as someone acting, someone aimed at ("at Mira") or only the owner of a thing ("Mira's shoulder"). */
type Mention = { name: string; at: number; end: number; aimed: boolean; owns: boolean; near: boolean };

/**
 * A person is named in full, or by the last word of a longer name after "the": "the whale" is the Sky Whale. Read by the full
 * name only, the whale's look was taken for that of whoever was named before it, and turned the wrong way.
 */
function mentions(text: string, names: readonly string[]): Mention[] {
  const out: Mention[] = [];
  const last = (name: string) => name.trim().split(/\s+/).at(-1)!.toLowerCase();
  for (const name of names) {
    const words = name.trim().split(/\s+/);
    const short = words.length > 1 && names.filter((row) => last(row) === last(name)).length === 1 ? `|(?<=\\b[Tt]he )${escapeName(last(name))}` : "";
    for (const m of withoutLonger(text, name, names).matchAll(new RegExp(`(?<![\\p{L}])(?:${escapeName(name)}${short})(?![\\p{L}])`, "gu"))) {
      const end = m.index! + m[0].length;
      if (!out.some((row) => row.at <= m.index! && row.end >= end)) out.push({ name, at: m.index!, end, aimed: TARGET.test(text.slice(0, m.index!)), near: NEAR.test(text.slice(0, m.index!)), owns: /^['’]s\b/.test(text.slice(end)) && !(LOOKS_WITH.test(text.slice(end)) && AT_START.test(text.slice(0, m.index!))) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * The verb's own subject, when it is a thing and not a name: "the whale's amber eye" and "the whale" are the whale's look, and
 * "while the crane turns camera-left" is nobody's in the plan.
 */
const SUBJECT = new RegExp(`${OPENS}(?:the|a|an)\\s+(?:[\\p{L}'’-]+\\s+){1,4}$`, "iu");

/** Someone on their way somewhere: which way they go is the film's, not a look at whoever else is in the frame. */
const TRAVELS = new RegExp(`\\b(?:${TRAVEL}|cruis(?:es?|ing)|coast(?:s|ing)?|launch(?:es|ing)?|starts?|sets? off)\\b`, "gi");
/** A look that says for itself where it goes: "looks ahead camera-right", "camera-left toward the harbour window". */
const LOOKS_ON = /\b(?:ahead|forward|onward|out|off|outward|skyward)\s*$/i;
const LOOKS_AT = /^\s*,?\s*(?:(?:out |up |down |back )?(?:at|toward|towards|into|through|over|across|past|along|beyond|onto)|to(?= (?:the|a|an|his|her|its|their)\b)|up|down|out)\s+(?!(?:her|him|them|each other|the others?)\b)/i;
/** Said of everyone at once: two people who both face one way do not face each other. */
const ALIKE = /\b(?:both|they|each|all (?:three|four|of them)|the (?:two|three|four|pair)|side by side|together)\b/i;

type Look = { field: SpatialField; at: number; length: number; said: Side; want: Side; who: string; toward: string };

/**
 * Every direction a shot's words give a person a look, a turn or a step in, with the way it should go: toward whoever or
 * whatever the words aim it at, else toward the one other person of the place. A turn away, a step back, a view from behind,
 * a look at something the plan does not place, a direction two people share or the way someone travels is the shot's own
 * choice and is left alone: read as Sable's look
 * at Mina, "Mina and Sable race toward camera-right" was turned round, and a race ran backwards in every other shot.
 */
function looks(shot: PlannedShot, names: readonly string[], sides: ReadonlyMap<string, Side>, props: readonly { name: string; side: Side }[]): Look[] {
  const out: Look[] = [];
  const placed = names.filter((name) => sides.has(name));
  const cast = shot.cast ?? [];
  for (const field of spatialPieces(shot)) {
    const text = unquoted(pieceText(shot, field));
    if (!text.trim()) continue;
    // A shot of one person starts on that person; otherwise whoever is named first.
    let subject: string | null = cast.length === 1 ? placed.find((name) => same(name, cast[0]!)) ?? null : null;
    // Whoever was named last, in any part: "toward the Heron, which looks down" is the Heron's look.
    let lastNamed: string | null = null;
    // Whether the last subject was two people at once ("Mina and Sable"), which holds until one of them is named alone.
    let joint = false;
    let from = 0;
    for (const sentence of text.split(/(?<=[.;])/)) {
      const base = from;
      from += sentence.length;
      const away = AWAY.exec(sentence);
      let offset = 0;
      for (const clause of sentence.split(/(?<=,)/)) {
        const start = base + offset;
        offset += clause.length;
        // People in the clause, in order. Whoever only owns something in it ("Mira's shoulder at the edge") or is only near is not who acts.
        const named = mentions(clause, placed);
        if (/^\s*(?:which|who|that)\b/i.test(clause) && lastNamed) subject = lastNamed;
        const acting = named.filter((row) => !row.aimed && !row.owns && !row.near);
        for (const m of clause.matchAll(DIRECTION)) {
          const at = m.index! + (m[3] ? m[0].length - `${m[3]}-${m[4]}`.length : 0);
          const said = (m[2] ?? m[4])!.toLowerCase() as Side;
          const lead = clause.slice(0, m.index!);
          const tail = clause.slice(m.index! + m[0].length);
          // Aimed at by this very look: "camera-left at Mira". A name further on belongs to someone else's.
          const aimedAt = named.find((row) => row.aimed && row.at >= m.index! + m[0].length && /^\s*(?:\w+\s+)?(?:at|toward|towards|to)\s+(?:the\s+)?$/i.test(clause.slice(m.index! + m[0].length, row.at)))?.name;
          // Whoever a look is aimed at is not the one looking: with only one other person here, it is theirs.
          const before = acting.filter((row) => row.at < m.index!).pop()?.name ?? subject;
          const rest = placed.filter((name) => aimedAt && !same(name, aimedAt));
          const verb = [...lead.matchAll(new RegExp(TOWARD.source, "gi"))].filter((row) => !/^eyes?$/i.test(row[0])).pop();
          const thing = verb ? SUBJECT.exec(clause.slice(0, verb.index!)) : null;
          const mine = acting.filter((row) => row.at < m.index!);
          const pair = mine.length > 1 && /^\s*(?:,\s*)?and\s+(?:the\s+)?$/i.test(clause.slice(mine.at(-2)!.end, mine.at(-1)!.at));
          const shared = !thing && (ALIKE.test(lead.slice(mine.at(-1)?.end ?? 0)) || (mine.length ? pair : joint && !/\b(?:she|he)\b/i.test(lead)));
          const actor = shared ? null : thing ? mentions(thing[0], placed).at(-1)?.name ?? null : before && !(aimedAt && same(before, aimedAt)) ? before : rest.length === 1 ? rest[0]! : null;
          if (!actor || !sides.has(actor)) continue;
          // A direction counts when a look, a turn or a step governs it, or when it is aimed: "camera-right toward Ben".
          if (!m[3] && !TOWARD.test(lead.slice(acting.filter((row) => row.at < m.index! && same(row.name, actor)).pop()?.at ?? 0)) && !/^\s*(?:toward|towards|at)\b/i.test(tail)) continue;
          if (away && base + away.index <= start + m.index!) continue;
          // Who or what it is aimed at: a person or a prop named after "toward" or "at" in the clause, else the one other person.
          const aimedPerson = named.find((row) => row.aimed && !same(row.name, actor));
          const aimedProp = props.find((prop) => { const found = propPattern(prop.name).exec(tail) ?? propPattern(prop.name).exec(lead); return found !== null && TARGET.test((propPattern(prop.name).exec(tail) ? tail : lead).slice(0, found.index)); });
          const others = placed.filter((name) => !same(name, actor) && sides.get(name) !== sides.get(actor));
          const goes = [...lead.matchAll(TRAVELS)].at(-1)?.index ?? -1;
          if (!aimedPerson && !aimedProp && (LOOKS_ON.test(lead) || LOOKS_AT.test(tail))) continue;
          if (!aimedPerson && !aimedProp && goes > ([...lead.matchAll(LOOKS)].at(-1)?.index ?? -1)) continue;
          const want = aimedPerson ? sides.get(aimedPerson.name)! : aimedProp ? aimedProp.side : placed.length === 2 && others.length === 1 ? sides.get(others[0]!)! : null;
          // Two on one side of the frame may look either way at each other, and so may someone at a thing beside them.
          if (!want || (aimedPerson && sides.get(aimedPerson.name) === sides.get(actor)) || (!aimedPerson && aimedProp && aimedProp.side === sides.get(actor))) continue;
          out.push({ field, at: start + at, length: `${m[1] ?? m[3]}-${said}`.length, said, want, who: actor, toward: aimedPerson?.name ?? aimedProp?.name ?? others[0] ?? "" });
        }
        const last = acting.at(-1);
        if (last) { subject = last.name; joint = acting.length > 1 && /^\s*(?:,\s*)?and\s+(?:the\s+)?$/i.test(clause.slice(acting.at(-2)!.end, last.at)); }
        lastNamed = named.at(-1)?.name ?? lastNamed;
      }
    }
  }
  return out;
}

const SHOULDER = /\bover (\p{Lu}[\p{L}'-]*?)'s (?:(left|right) )?shoulder\b[^.;]*?\bframe[- ](left|right)\b/gu;

/** A shoulder (or back) named by pronoun: "... with his shoulder visible in the frame-right foreground". */
const OWN_SHOULDER = /\b(?:his|her|their)\b[^.;,]{0,40}?\b(?:shoulders?|back)\b[^.;,]{0,40}?\bframe[- ](left|right)\b/giu;

/**
 * Shoulders named by pronoun, each with the person it belongs to: the person named last before it in the same
 * sentence. `at` and `length` are where the side word sits, so a repair can change only that.
 */
function ownShoulders(text: string, names: readonly string[]): Array<{ who: string; side: string; at: number; length: number }> {
  const out: Array<{ who: string; side: string; at: number; length: number }> = [];
  const plain = unquoted(text);
  for (const m of plain.matchAll(OWN_SHOULDER)) {
    const sentence = plain.slice(Math.max(plain.lastIndexOf(".", m.index!) + 1, plain.lastIndexOf(";", m.index!) + 1), m.index!);
    let who: string | null = null, last = -1;
    for (const name of names) { const hit = new RegExp(`(?<![\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "giu"); for (const n of readForName(sentence, name, names).matchAll(hit)) if (n.index! > last) { last = n.index!; who = name; } }
    if (who) out.push({ who, side: m[1]!.toLowerCase(), at: m.index! + m[0].length - m[1]!.length, length: m[1]!.length });
  }
  return out;
}

// ---------------------------------------------------------------- the check and the repair

/** Every side, facing and shoulder a plan gets wrong against its spatial plan, in shot order. */
export function spatialFaults(shots: readonly PlannedShot[], ctx: SpatialContext): SpatialFault[] {
  const out: SpatialFault[] = [];
  const walk = sidesByShot(shots, ctx);
  shots.forEach((shot, i) => {
    const { sides, props, cross, anchors } = walk[i]!;
    if (cross || anchors < 2) return;
    const said = placements(shot, ctx.names, props);
    for (const row of said.people) if (sides.get(row.name) && sides.get(row.name) !== row.side) out.push({ shot: i + 1, kind: "side", problem: `${row.name} is frame-${row.side} here but stands frame-${sides.get(row.name)} in this place, and no shot shows them cross.` });
    for (const row of said.props) { const fixed = props.find((prop) => prop.name === row.name)!; if (fixed.side !== row.side) out.push({ shot: i + 1, kind: "side", problem: `The ${row.name} is frame-${row.side} here but frame-${fixed.side} in this place.` }); }
    for (const m of unquoted(shot.blocking ?? "").matchAll(SHOULDER)) {
      const who = ctx.names.find((name) => same(name, m[1]!));
      if (who && sides.get(who) && sides.get(who) !== m[3]!.toLowerCase()) out.push({ shot: i + 1, kind: "shoulder", problem: `${who}'s shoulder is at frame-${m[3]!.toLowerCase()} but ${who} stands frame-${sides.get(who)}.` });
    }
    for (const field of spatialPieces(shot)) for (const row of ownShoulders(pieceText(shot, field), ctx.names)) if (sides.get(row.who) && sides.get(row.who) !== row.side) out.push({ shot: i + 1, kind: "shoulder", problem: `${row.who}'s shoulder is at frame-${row.side} but ${row.who} stands frame-${sides.get(row.who)}.` });
    // Facing is judged on the sides the shot should have, so a shot that is one mirror image wrong is reported once, as sides.
    if (said.people.some((row) => sides.get(row.name) && sides.get(row.name) !== row.side)) return;
    for (const look of looks(shot, ctx.names, sides, props)) if (look.said !== look.want) out.push({ shot: i + 1, kind: "facing", problem: `${look.who} is frame-${sides.get(look.who)} and turns camera-${look.said}, away from ${look.toward || "the other person"} frame-${look.want}.` });
  });
  return dedupe(out);
}

const dedupe = (rows: SpatialFault[]) => rows.filter((row, i) => rows.findIndex((r) => r.shot === row.shot && r.problem === row.problem) === i);

/** A way across the picture or a part of it, said without the word frame: "toward the left", "far off at right", "from the left edge". Never a hand, an arm or a side of a body. */
const WAY_ACROSS = /\b((?:towards?|to|from|at|into|on|off) (?:the )?(?:far )?)(left|right)(?=\s*(?:$|[.,;:)])|\s+(?:edge|half|side|third|corner|of (?:the )?(?:frame|picture|screen|shot)|to (?:the )?(?:left|right)|and|while|as|then|with|in|across|over|past|through|at|behind)\b)/gi;
/** A text with every screen direction turned round: left for right, clockwise for counterclockwise. */
export function mirrored(text: string): string {
  return text
    .replace(/\b(frame|camera|screen)([- \u2010\u2011\u00a0\u202f])(left|right)\b/gi, (_all, lead: string, join: string, side: string) => `${lead}${join}${swapWord(side)}`)
    .replace(/\b(over (?:his|her|their|\p{Lu}[\p{L}'-]*?'s) )(left|right)( shoulder)\b/gu, (_all, lead: string, side: string, tail: string) => `${lead}${swapWord(side)}${tail}`)
    .replace(WAY_ACROSS, (_all, lead: string, side: string) => `${lead}${swapWord(side)}`)
    .replace(/\b(counter-?clockwise|anti-?clockwise|clockwise)\b/gi, (word) => (/^clock/i.test(word) ? "counterclockwise" : "clockwise"));
}
const swapWord = (side: string) => { const flipped = side.toLowerCase() === "left" ? "right" : "left"; return side[0] === side[0]!.toUpperCase() ? flipped[0]!.toUpperCase() + flipped.slice(1) : flipped; };
const setSide = (text: string, at: number, length: number, side: Side) => `${text.slice(0, at)}${text.slice(at, at + length).replace(/left|right/i, side)}${text.slice(at + length)}`;

/**
 * The plan with every side and facing brought back to its spatial plan. A shot that is a mirror image of the plan (everyone
 * it places is on the wrong side) has all its screen directions turned round, so it still reads as one frame; a shot with
 * one person misplaced has that one side rewritten; a look or a step the wrong way is turned toward whoever it is aimed at.
 * A shot that shows a cross is left as written.
 */
export function spatialRepair<T extends PlannedShot>(shots: readonly T[], ctx: SpatialContext): { shots: T[]; repairs: SpatialFault[] } {
  const repairs: SpatialFault[] = [];
  const next = shots.map((shot) => ({ ...shot }));
  const walk = sidesByShot(shots, ctx);
  next.forEach((shot, i) => {
    const { sides, props, cross, anchors } = walk[i]!;
    if (cross || anchors < 2) return;
    const said = placements(shot, ctx.names, props);
    const all = [...said.people.map((row) => ({ ...row, want: sides.get(row.name) })), ...said.props.map((row) => ({ ...row, want: props.find((prop) => prop.name === row.name)!.side }))].filter((row) => row.want);
    const wrong = all.filter((row) => row.want !== row.side);
    if (wrong.length && wrong.length === all.length) {
      for (const field of spatialPieces(shot)) if (pieceText(shot, field)) setPiece(shot, field, mirrored(pieceText(shot, field)));
      repairs.push({ shot: i + 1, kind: "side", problem: `Turned the shot round: ${[...new Set(wrong.map((row) => row.name))].join(" and ")} ${wrong.length > 1 ? "were" : "was"} on the wrong side of the frame.` });
    } else if (wrong.length) {
      // Right to left within a field, so an earlier rewrite never moves a later one.
      for (const row of [...wrong].sort((a, b) => b.at - a.at)) setPiece(shot, row.field, setSide(pieceText(shot, row.field), row.at, row.length, row.want!));
      repairs.push({ shot: i + 1, kind: "side", problem: `Put ${[...new Set(wrong.map((row) => row.name))].join(" and ")} back on ${wrong.length > 1 ? "their sides" : "their side"} of the frame.` });
    }
    const turned = looks(shot, ctx.names, sides, props).filter((look) => look.said !== look.want);
    for (const look of [...turned].sort((a, b) => b.at - a.at)) setPiece(shot, look.field, setSide(pieceText(shot, look.field), look.at, look.length, look.want));
    if (turned.length) repairs.push({ shot: i + 1, kind: "facing", problem: `Turned ${[...new Set(turned.map((look) => look.who))].join(" and ")} to face camera-${turned[0]!.want}${turned[0]!.toward ? `, toward ${turned[0]!.toward}` : ""}.` });
    if (shot.blocking) {
      const fixed = shot.blocking.replace(SHOULDER, (line, name: string, _near: string | undefined, side: string) => { const who = ctx.names.find((row) => same(row, name)); const want = who ? sides.get(who) : undefined; return want && want !== side.toLowerCase() ? `${line.slice(0, line.length - side.length)}${want}` : line; });
      if (fixed !== shot.blocking) { shot.blocking = fixed; repairs.push({ shot: i + 1, kind: "shoulder", problem: "Put the near shoulder on that person's own side." }); }
    }
    // A shoulder named by pronoun belongs to the person named just before it, and sits on their side too.
    for (const field of spatialPieces(shot)) {
      const text = pieceText(shot, field);
      const off = ownShoulders(text, ctx.names).filter((row) => sides.get(row.who) && sides.get(row.who) !== row.side);
      if (!off.length || unquoted(text).length !== text.length) continue;
      setPiece(shot, field, [...off].sort((a, b) => b.at - a.at).reduce((said, row) => `${said.slice(0, row.at)}${sides.get(row.who)}${said.slice(row.at + row.length)}`, text));
      repairs.push({ shot: i + 1, kind: "shoulder", problem: "Put the near shoulder on that person's own side." });
    }
  });
  return { shots: next, repairs };
}
