/**
 * Variety for ideas the person left open. A model asked to "invent a name, a place or a story" gives its most likely answer
 * every time, so the app makes those choices itself with a seeded draw and tells the planner what it drew. The same seed
 * always draws the same things, so a retried job keeps its plan.
 */

import { planTemplate } from "./templates.js";

/** A small fast seeded generator (mulberry32) over a text seed. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = (h ^= h >>> 16) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rand: () => number, rows: readonly T[]): T {
  return rows[Math.floor(rand() * rows.length)]!;
}

const FIRST_NAMES = [
  "Amara", "Tomas", "Priya", "Jonah", "Keiko", "Dalia", "Emeka", "Sofia", "Rashid", "Ines", "Mateo", "Zainab", "Lars", "Noor", "Tariq", "Elena",
  "Kofi", "Hana", "Bruno", "Leila", "Callum", "Mei", "Diego", "Nia", "Anselm", "Farah", "Jules", "Oksana", "Idris", "Rosa", "Kwame", "Yuki",
];
/** Which of the invented people above are written as men; the rest are written as women. They are Riff's own characters, not anyone real. */
const DRAWN_MEN: ReadonlySet<string> = new Set(["Tomas", "Jonah", "Emeka", "Rashid", "Mateo", "Lars", "Tariq", "Kofi", "Bruno", "Callum", "Diego", "Anselm", "Jules", "Idris", "Kwame"]);
const AGES = ["early 20s", "mid 20s", "late 20s", "early 30s", "mid 30s", "40s", "50s"];
const HAIR = ["short curly black hair", "long straight dark hair", "a shaved head", "shoulder-length wavy brown hair", "braids", "short grey-streaked hair", "a loose bun of red hair", "cropped blond hair", "tight natural curls", "a neat side parting"];
const SKIN = ["deep brown skin", "light brown skin", "olive skin", "fair skin with freckles", "tan skin", "dark skin", "warm beige skin"];
const CLOTHES = [
  "a mustard knit sweater", "a faded denim jacket", "a plain white tee and an open flannel shirt", "a navy hoodie", "a linen shirt with rolled sleeves",
  "a black turtleneck", "a striped breton top", "a rust-coloured overshirt", "a grey crewneck and a thin gold chain", "a sage-green utility jacket",
];

/** One person to name and look: a first name and a look line a camera can match. */
export function drawPerson(rand: () => number): { name: string; look: string } {
  const name = pick(rand, FIRST_NAMES);
  // The look says whether this invented person is a woman or a man: a look with no such word is drawn as either.
  return { name, look: `${DRAWN_MEN.has(name) ? "man" : "woman"}, ${pick(rand, AGES)}, ${pick(rand, SKIN)}, ${pick(rand, HAIR)}, ${pick(rand, CLOTHES)}` };
}

const UGC_SETTINGS = ["a cramped home office", "a car parked outside a shop", "a bright bathroom", "a garden bench", "a living-room sofa", "a kitchen counter at night", "a bedroom with fairy lights", "a balcony in the evening", "a gym locker room bench", "a messy desk by a window"];
const UGC_HOOKS = ["a blunt complaint about the old way of doing it", "a surprised reaction on first use", "a question to the viewer", "a small confession", "a quick before-and-after", "a bold claim said flatly"];

const INFLUENCER_ROUTINES = ["a market morning, then a cooking session, then a late walk", "a studio session, a train ride and a rooftop sunset", "a bakery run, a bike ride and a desk setup", "a swim, a thrift shop and a night-time diner", "a gallery visit, a laundromat and a corner shop", "a pottery class, a park picnic and a bus home", "a barber visit, a basketball court and a street-food stall"];
const MUSIC_PLACES = ["a drained swimming pool, a car park roof, a fog-filled warehouse", "a salt flat, a motel corridor, a night bus", "a greenhouse, a tunnel, a flooded street", "a stairwell, a launderette, a hilltop with wind", "a ferry deck, an empty cinema, a field of tall grass", "a train platform, a mirrored room, a gravel yard", "a rooftop pool, a neon-lit arcade, a quiet bridge"];
const MUSIC_PERFORMERS = ["a solo singer", "a drummer who is also the singer", "a dancer who never sings", "a guitarist playing to nobody", "a rapper walking the whole way", "a pianist in unexpected places"];

const STORY_PREMISES = [
  "someone finds a key that fits nothing they own", "a repairman is called to a house that has no fault", "two strangers swap bags by mistake and keep the other's secret",
  "a night-shift baker waits for a customer who never came before", "a child's drawing turns up in a place it could not have reached", "a retired runner enters one last race by accident",
  "a ferry operator takes a passenger who has no destination", "a shopkeeper gets a letter addressed to the shop's former owner", "a lighthouse is replaced by a screen and one person still goes up",
  "someone returns a library book forty years late", "a street musician plays the same tune as a radio in a window above", "a gardener finds something that was buried on purpose",
];
const STORY_PLACES = ["a laundromat at night", "a seaside kiosk out of season", "a rooftop allotment", "a night ferry", "a small-town bus depot", "a market after closing", "a snowed-in cabin", "a quiet hospital corridor", "a corner shop", "an old cinema"];

export type VarietyFormat = "ugc-ad" | "influencer" | "music-video" | "short-story" | "explainer" | "product-demo";

export type VarietyInput = {
  format: string | null | undefined;
  seed: string;
  /** A presenter already exists (a picture, a Library item or a known person): do not draw another. */
  hasPresenter?: boolean;
  /** The person's own words. What they already say is not drawn. */
  brief?: string;
};

/** The words a brief needs before it holds a story of its own: under this it is a theme ("a sad robot"), and the rest is open. */
const THEME_WORDS = 8;
const same = (a: string, b: string) => a.replace(/\W+/g, " ").trim().toLowerCase() === b.replace(/\W+/g, " ").trim().toLowerCase();

/**
 * Whether the brief leaves the film itself open: it is only a theme, or the format's own example sent as it stands. A brief
 * that tells what happens gets nothing drawn for it but a name and a look for its main person: a heist planned beside "someone
 * returns a library book forty years late, in a laundromat" had two stories to follow.
 */
const leavesOpen = (format: string | null | undefined, brief: string | undefined) => brief === undefined || brief.trim().split(/\s+/).length < THEME_WORDS || same(brief, planTemplate(format)?.idea ?? "");

/** Formats whose people, places and stories are the person's to choose, so an open brief leaves them to be drawn. */
const DRAWS = new Set(["ugc-ad", "influencer", "music-video", "short-story"]);

/**
 * One instruction line for the planner with the choices drawn for this plan, or an empty string when the format has
 * nothing open to draw. The line tells the planner to keep anything the brief already states.
 */
export function varietyLine(input: VarietyInput): string {
  const rand = seededRandom(`${input.format ?? ""}:${input.seed}`);
  if (DRAWS.has(input.format ?? "") && !leavesOpen(input.format, input.brief)) {
    if (input.hasPresenter) return "";
    // The clothes are the story's to choose, so only who the person is is drawn.
    const drawn = drawPerson(rand);
    return `If the brief gives its main person no name or look, and they are a person, use this one: ${drawn.name}, ${drawn.look.split(", ").slice(0, 4).join(", ")}. Give them another age when the brief's own word for them suggests one (a daughter, a student). Otherwise leave this out.`;
  }
  const keep = " If the brief already states any of this, follow the brief instead.";
  const person = () => { const p = drawPerson(rand); return `${p.name}, ${p.look}`; };
  switch (input.format) {
    case "ugc-ad": {
      const parts = [`setting: ${pick(rand, UGC_SETTINGS)}`, `open with ${pick(rand, UGC_HOOKS)}`];
      if (!input.hasPresenter) parts.unshift(`the creator is ${person()}`);
      return `Drawn for this ad (use these, do not substitute your own): ${parts.join("; ")}.${keep}`;
    }
    case "influencer": {
      const parts = [`routine: ${pick(rand, INFLUENCER_ROUTINES)}`];
      if (!input.hasPresenter) parts.unshift(`the influencer is ${person()}`);
      return `Drawn for this clip (use these, do not substitute your own): ${parts.join("; ")}.${keep}`;
    }
    case "music-video": {
      const parts = [`performer: ${pick(rand, MUSIC_PERFORMERS)}`, `places: ${pick(rand, MUSIC_PLACES)}`];
      if (!input.hasPresenter) parts.push(`the performer looks like ${person()}`);
      return `Drawn for this video (use these, do not substitute your own): ${parts.join("; ")}.${keep}`;
    }
    case "short-story": {
      const parts = [`premise: ${pick(rand, STORY_PREMISES)}`, `place: ${pick(rand, STORY_PLACES)}`];
      if (!input.hasPresenter) parts.push(`the main character is ${person()}`);
      return `Drawn for this story (use these, do not substitute your own): ${parts.join("; ")}.${keep}`;
    }
    default:
      return "";
  }
}
