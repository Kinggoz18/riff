import type { AspectRatio } from "../types.js";
import { spokenWords } from "../harness/spoken.js";
import type { GenreCraft } from "./genres.js";
import { suitedTo, type FormatMedia, type MediaMix } from "./media.js";
import { BETWEEN_CLIPS_CRAFT, EXPLAINER_CRAFT, MUSIC_CRAFT, PHOTO_CRAFT, PHOTO_STORY_CRAFT } from "./format-crafts.js";
import { DEMO_CRAFT, INFLUENCER_CRAFT, UGC_CRAFT } from "./selling-crafts.js";

export * from "./media.js";

/** What a format needs on the brief. `product` and `track` are required; `presenter` is a person, with a picture optional. */
export type FormatNeed = "product" | "track" | "presenter";
/** Who speaks: people in the shots, a narrator who is heard and not seen, or nobody. */
export type FormatTalking = "lines" | "narration" | "none";
/** The track is the soundtrack as it is; a bed sits under the voices and is ducked; none has no music. */
export type FormatMusic = "track" | "bed" | "none";

/**
 * A format profile: a starting point offered on Home and in Planner, plus what the format asks for and how its shots,
 * voice and music are shaped. Every format runs on the same Planner engine; a profile only tunes it.
 */
export type PlanTemplate = {
  id: string;
  label: string;
  aspect: AspectRatio;
  idea: string;
  shots: number;
  /** How long a film in this format usually runs, in seconds, when the brief states no length. A track sets its own. */
  seconds?: [number, number];
  /** Older Home code reads this: the format cuts to a track. */
  music?: boolean;
  needs: readonly FormatNeed[];
  /**
   * Whether a film of this format moves between places. In one that does, a shot nobody placed is its own place and keeps no
   * other shot's place picture; in one that stays put, shots nobody placed are one room. Each format says which: one rule
   * for every kind of film told a heist's vault to look like the storm outside it.
   */
  moves: boolean;
  /**
   * Whether a film of this format tells a story, so the planner decides what kind (a drama, a comedy). An ad, a vlog or an
   * explainer is its own kind of film, and one asked to be a thriller as well is pulled two ways.
   */
  story: boolean;
  /**
   * How a film of this format is shot, cut, spoken and checked, where it has a way of its own (`GenreCraft`). It is the format's
   * and not the genre's: a creator's ad for boxing gloves is a creator's ad. Absent: its genre says, or each step does what it does for all.
   */
  craft?: GenreCraft;
  /** Its words may also say what kind of footage it is, sport or a chase (`filmKind`). A story may be either; a film cut to a track or made of brought photos is shot as its own rules say. */
  anyKind?: true;
  /** It is shot as a fight where it is one: a music video, an explainer or a film of photos may be. An ad, a vlog and a demo stay what they are. */
  mayFight?: true;
  /** Whoever is in it is somebody's own, from their photos or their clips: the film is of their faces, whatever happens in it. */
  ownPeople?: true;
  talking: FormatTalking;
  sound: FormatMusic;
  /** Planner instructions for this format, sent with the brief. Written for live action. */
  rules: string;
  /**
   * The live-action words in `rules` and what a drawn, painted, rendered or clay film says in their place: the same framing,
   * distance and pace, without footage, hand-held kit or a camera that films. Each first string is found in `rules` exactly.
   */
  styledWords?: ReadonlyArray<readonly [string, string]>;
  /**
   * What `rules` says about who talks, and what it says in its place for a pasted script or story. The writer has already
   * decided who says each line; told that nobody on screen speaks, a planner keeps the line and shuts the speaker's mouth.
   * Each first string is found in `rules` exactly.
   */
  scriptWords?: ReadonlyArray<readonly [string, string]>;
  /** The same for a film whose shots are whole scenes, cut inside their clips: the parts of `rules` that say how one single view is cut to the next. */
  sceneWords?: ReadonlyArray<readonly [string, string]>;
  /** How the second of three alternative plans opens instead: a way in that suits this kind of film and is not its usual one. */
  otherOpening?: string;
  /** Spoken lines appear on screen by default. Social formats are watched with the sound off. */
  captions: boolean;
  /** The format ends on a written line, such as a call to action. */
  endCard: boolean;
  /**
   * What this kind is started from, and what it makes of it: the combinations of brought pictures and clips it suits (and its
   * place in the list for each), and what a picture or a clip becomes. With nothing brought, only kinds that suit `none` show.
   */
  media: FormatMedia;
};

/** Who talks in a pasted script or story: whoever its writer says. */
const SCRIPT_SPEAKERS = "A line the script gives to a narrator is heard and not seen; one it gives to someone in the scene is said by them, on screen.";

export const PLAN_TEMPLATES: readonly PlanTemplate[] = [
  {
    id: "ugc-ad", label: "UGC ad", aspect: "9:16", shots: 5, seconds: [15, 35], needs: ["product", "presenter"], moves: false, story: false, craft: UGC_CRAFT, talking: "lines", sound: "bed", captions: false, endCard: true,
    media: { suits: { none: 1, picture: 3, pictures: 5 }, pictures: "product", clips: null },
    idea: "A short phone-shot ad: a creator shows the product in real life, says what they like about it, and ends on a clear line.",
    otherOpening: "Open on the product already at work, with the first words over it, before the presenter's face is seen.",
    styledWords: [["Vertical handheld footage, self-filmed at arm's length, natural light.", "Vertical frame, staged as if the presenter holds the camera at arm's length."]],
    rules: "Format: UGC ad. Vertical handheld footage, self-filmed at arm's length, natural light. The first shot is the hook and lands within 2 seconds. One presenter talks straight to camera holding or using the product in most shots, and is heard in most of them. Keep the product exactly as pictured, never redesign it. End on one clear line with the product in frame. Describe the camera only by its framing, distance and movement: whatever films the short is never in the picture.",
  },
  {
    id: "influencer", label: "Influencer", aspect: "9:16", shots: 6, seconds: [20, 45], needs: ["presenter"], moves: true, story: false, craft: INFLUENCER_CRAFT, talking: "lines", sound: "bed", captions: false, endCard: false,
    media: { suits: { none: 2, picture: 5, pictures: 6 }, pictures: "cast", clips: null },
    idea: "A day-in-the-life clip: the influencer walks and talks through their routine, with quick cuts between places.",
    otherOpening: "Open in the middle of the day's best moment, mid-sentence, then go back to how it began.",
    styledWords: [["Vertical, walk and talk, handheld.", "Vertical, walk and talk, framed as if held at arm's length."]],
    rules: "Format: Influencer. Vertical, walk and talk, handheld. Quick hard cuts between two to four places. The same presenter in the same outfit in every shot unless the brief says otherwise or the shot calls for other clothes (a swim, a bed, a gym). They talk as they go.",
  },
  {
    id: "explainer", label: "Explainer", aspect: "16:9", shots: 6, seconds: [30, 60], needs: [], moves: true, story: false, craft: EXPLAINER_CRAFT, mayFight: true, talking: "narration", sound: "bed", captions: false, endCard: true,
    media: { suits: { none: 3, pictures: 3 }, pictures: "cast", clips: null },
    idea: "A calm explainer: state the problem, show the idea step by step with simple visuals, and finish on the result.",
    otherOpening: "Open on the result, then go back to the problem it solves.",
    styledWords: [["simple visuals a camera can show", "simple visuals the style can show"]],
    scriptWords: [["A narrator is heard and not seen: put the narration for each shot in dialogue with who set to Narrator. Nobody on screen speaks.", SCRIPT_SPEAKERS]],
    rules: "Format: Explainer. Calm and clear, one idea per shot, simple visuals a camera can show. A narrator is heard and not seen: put the narration for each shot in dialogue with who set to Narrator. Nobody on screen speaks.",
  },
  {
    id: "music-video", label: "Music video", aspect: "16:9", shots: 8, music: true, needs: ["track", "presenter"], moves: true, story: true, craft: MUSIC_CRAFT, mayFight: true, talking: "none", sound: "track", captions: false, endCard: false,
    media: { suits: { none: 4, picture: 6 }, pictures: "cast", clips: null },
    idea: "A music video: a performer in a few striking places, cutting on the beat, ending on a held final image.",
    otherOpening: "Open on a story moment with the performer nowhere in it, and keep them for the first strong beat.",
    scriptWords: [["No spoken lines: the track is the only sound.", `The track is the sound. ${SCRIPT_SPEAKERS}`]],
    rules: "Format: Music video. A performer in a few striking places, performance shots between story moments. No spoken lines: the track is the only sound. Plan shots that fill the track's length, cutting on the beat, and end on a held final image.",
  },
  {
    id: "product-demo", label: "Product demo", aspect: "16:9", shots: 5, seconds: [20, 45], needs: ["product"], moves: false, story: false, craft: DEMO_CRAFT, talking: "narration", sound: "bed", captions: false, endCard: true,
    media: { suits: { none: 5, picture: 2, pictures: 4 }, pictures: "product", clips: null },
    idea: "A product demo: show the item, then each feature in use, then the item again with its name.",
    otherOpening: "Open close on the most surprising feature in use, then show the whole product.",
    scriptWords: [["A narrator is heard and not seen: put each shot's narration in dialogue with who set to Narrator.", SCRIPT_SPEAKERS]],
    rules: "Format: Product demo. Open on the product as the hero, then one shot per feature in use, then the product again. Keep the product exactly as pictured in every shot, never redesign it. A narrator is heard and not seen: put each shot's narration in dialogue with who set to Narrator.",
  },
  {
    id: "short-story", label: "Short story", aspect: "16:9", shots: 6, seconds: [30, 75], needs: [], moves: true, story: true, anyKind: true, talking: "lines", sound: "bed", captions: false, endCard: false,
    media: { suits: { none: 6, picture: 4, pictures: 2 }, pictures: "cast", clips: null },
    idea: "A short story with a beginning, a turning point and an end, told through one character in one place.",
    otherOpening: "Open in the middle of what goes wrong, with nothing explained yet, then let the story catch up.",
    rules: "Format: Short story. A beginning, a turning point and an end. Inside one scene, cut between angles with hard cuts that keep the same place, light and clothes; use continue only when a shot carries straight on from the last frame with the same camera. Hard cut between scenes. Characters may speak short lines when it helps the story; a conversation cuts between the speakers, one speaker per shot.",
    sceneWords: [
      ["Inside one scene, cut between angles with hard cuts that keep the same place, light and clothes; use continue only when a shot carries straight on from the last frame with the same camera. Hard cut between scenes.", "The place, the light and the clothes stay the same through a scene."],
      ["; a conversation cuts between the speakers, one speaker per shot", ""],
    ],
  },
  // Started from what the person brings: offered only once something is brought, so a start from words lists the six above.
  {
    id: "photo-to-life", label: "Bring a photo to life", aspect: "16:9", shots: 3, seconds: [8, 20], needs: [], moves: false, story: false, craft: PHOTO_CRAFT, mayFight: true, ownPeople: true, talking: "none", sound: "bed", captions: false, endCard: false,
    // The photo itself moves: the first shot starts from it as it is. Photo story keeps its photos as cast instead: the planner
    // writes each shot without seeing them, so a photo set as some later shot's first frame could fight that shot's words.
    media: { suits: { picture: 1 }, pictures: "start", clips: null },
    idea: "Bring my photo to life: what is in it starts to move, a little more in each shot, and the last shot holds on the moment.",
    otherOpening: "Open on the photo held quite still, and let the smallest thing in it move first.",
    rules: "Format: Photo to life. The film starts from the attached photo itself: the first shot opens on it exactly as it is and lets what is in it begin to move. Every later shot keeps its people, things, place and light exactly as pictured, never redesigned, and moves a little more, with gentle and believable motion. Nobody speaks. End on a held moment.",
  },
  {
    id: "photo-story", label: "Turn photos into a film", aspect: "16:9", shots: 6, seconds: [20, 45], needs: [], moves: true, story: true, craft: PHOTO_STORY_CRAFT, mayFight: true, ownPeople: true, talking: "none", sound: "bed", captions: false, endCard: false,
    media: { suits: { pictures: 1 }, pictures: "cast", clips: null },
    idea: "A short film made from my photos: the people, things and places in them become one small story, told with gentle movement and a calm pace.",
    otherOpening: "Open close on one detail of a photo, before the place it belongs to is seen.",
    rules: "Format: Photo story. The attached photos are the film's people, things and places: keep each exactly as pictured, never redesign it. Tell one small story through them, one moment per shot, and show every photo's place or subject at least once. Gentle movement and a calm pace. Nobody speaks.",
  },
  {
    id: "clip-cut", label: "Cut my clips into a film", aspect: "16:9", shots: 6, seconds: [15, 60], needs: [], moves: true, story: true, craft: BETWEEN_CLIPS_CRAFT, mayFight: true, ownPeople: true, talking: "none", sound: "bed", captions: false, endCard: false,
    media: { suits: { clip: 1, clips: 1 }, pictures: "hold", clips: "cut-in" },
    idea: "My clips cut into one film, in the order I added them, ready to trim, add text and music, and export.",
    rules: "Format: Cut my clips. The person's own clips are the film's shots, in the order they were added. Plan a new shot only where the brief asks for one, and match it to the clips around it: the same place, light and people.",
  },
  {
    id: "clips-and-photos", label: "Mix my clips and photos", aspect: "16:9", shots: 6, seconds: [15, 60], needs: [], moves: true, story: true, craft: BETWEEN_CLIPS_CRAFT, mayFight: true, ownPeople: true, talking: "none", sound: "bed", captions: false, endCard: false,
    media: { suits: { "clips-and-pictures": 1 }, pictures: "hold", clips: "cut-in" },
    idea: "My clips and photos in one film, in the order I added them: each photo holds for a moment between the clips.",
    rules: "Format: Clips and photos. The person's own clips and photos are the film, in the order they were added, and each photo holds on screen for a moment. Plan a new shot only where the brief asks for one, and match it to the clips and photos around it: the same place, light and people.",
  },
];

/** The kinds of film to start from with what was brought, best first. With nothing brought, the six that start from words. */
export function templatesForMedia(mix: MediaMix): PlanTemplate[] {
  return suitedTo(PLAN_TEMPLATES, mix);
}

export function planTemplate(id: string | null | undefined): PlanTemplate | null {
  return PLAN_TEMPLATES.find((t) => t.id === id) ?? null;
}

/** The person's choice of how people talk. Voice track and lip sync is the default. */
export type TalkingMode = "voice" | "native";

/** What a plan needs before it can be planned, in the person's words. Null when nothing is missing. */
export function formatBlocker(format: PlanTemplate | null, have: { product: boolean; track: boolean }): string | null {
  if (!format) return null;
  if (format.needs.includes("product") && !have.product) return "Add a product picture first.";
  if (format.needs.includes("track") && !have.track) return "Add the track first.";
  return null;
}

/** The pace assumed before any voice of the short has been made, in words a second. */
export const SPEECH_PACE_FALLBACK = 2.6;

/**
 * About how long a line takes to say: its words at the voice's pace plus a short breath. Whole seconds, at least 2. The
 * pace is the chosen voice's own once one of its lines has been made (`pace`), else the named fallback.
 */
export function speechSeconds(lines: ReadonlyArray<{ line: string }>, pace?: number | null): number {
  const words = lines.reduce((n, row) => n + spokenWords(row.line), 0);
  if (!words) return 0;
  return Math.max(2, Math.ceil(words / (pace && pace > 0 ? pace : SPEECH_PACE_FALLBACK) + 0.6));
}

/** Formats where one person speaks to the viewer through the lens. */
const PRESENTER_FORMATS = new Set(["ugc-ad", "influencer", "talking-head", "podcast-16-9", "creator-9-16", "lifestyle", "greenscreen"]);
export function presenterFormat(id: string | null | undefined): boolean {
  return PRESENTER_FORMATS.has(id ?? "");
}

/** Whether this format is always in one place, whatever its shots call the parts of it. */
export const staysInOnePlace = (id: string | null | undefined): boolean => PLAN_TEMPLATES.find((row) => row.id === id)?.moves === false;

/** Whether a film of this format moves between places. A film with no format is read as staying in one. */
export function formatMoves(id: string | null | undefined): boolean {
  return PLAN_TEMPLATES.find((row) => row.id === id)?.moves === true;
}

/** Formats filmed by the person in them, at arm's length. */
const SELF_FILMED = new Set(["ugc-ad", "influencer", "creator-9-16", "talking-head"]);
export function selfFilmedFormat(id: string | null | undefined): boolean {
  return SELF_FILMED.has(id ?? "");
}

/** How a self-filmed shot is framed. It leads the words of each shot, and says how the camera frames, never what films it. */
export const SELF_FILMED_FRAMING = "Handheld at arm's length, slightly off level, the holding arm at the frame's edge.";
/** The same for a shot whose camera is picked to hold still: told both, a clip was asked to sway and to stand still in one breath. */
export const SELF_FILMED_FRAMING_STILL = SELF_FILMED_FRAMING.replace("Handheld at", "Framed at");

/** What a self-filmed still looks like, so it reads as footage and not as an advert. */
export const SELF_FILMED_STILL_LINES = [
  "The background is in focus and plainly visible.",
  "The light comes from one everyday source in the place, such as a window or a ceiling lamp, with no added glow.",
  "The place looks lived in: ordinary things where people leave them.",
  "The person is caught mid-sentence, not posed.",
] as const;

export type BriefTone = "fast" | "calm" | null;
const TONE_FAST = /\b(?:breathless\w*|fast[- ]paced|fast[- ]talking|rapid[- ]fire|rapid|high[- ]energy|energetic|hype\w*|excited\w*|urgent\w*|non-?stop|infomercial|frantic\w*|punchy|quick[- ]fire|relentless)\b/i;
const TONE_CALM = /\b(?:calm\w*|quiet\w*|gentle|gently|slow\w*|meditat\w*|serene|peaceful|tranquil|hushed|contemplative|unhurried)\b/i;

/** The pace of speech the brief asks for by its own words, or null when it leaves it open. */
export function briefTone(brief: string | null | undefined): BriefTone {
  const text = brief ?? "";
  return TONE_FAST.test(text) ? "fast" : TONE_CALM.test(text) ? "calm" : null;
}

/**
 * How much is said, and how it sounds: from the format and the brief's tone, never one fixed sentence a shot. A format
 * with no speech gets nothing.
 */
export function speechRules(format: string | null | undefined, tone: BriefTone = null): string {
  const profile = planTemplate(format);
  if (profile?.talking === "none") return "";
  const density = tone === "fast"
    ? " The brief asks for pace: someone speaks in nearly every shot, each line fills most of its shot, and no two shots in a row are silent."
    : tone === "calm"
      ? " The brief is calm: leave room around the lines, and let a shot pass in silence when the picture says enough."
      : "";
  if (presenterFormat(format)) return ` The voice carries this format: the presenter speaks in most shots, and a line is as long as the thought, not one short sentence a shot. The hook is the first line: it is in the first shot, starts mid-thought and is heard within the first second. Lines sound said, not written: contractions, a filler once or twice (okay, so, honestly), never a line that sums up what was just shown, and the closing line said in passing.${density}`;
  if (profile?.talking === "narration") return ` The narration runs through the cut: every shot carries a sentence unless a pause is the point, and a sentence may run on into the next shot.${density}`;
  return density;
}

/** Asks the vision model what the product in a photo is, so the planner (which reads only words) knows what it sells. */
export const PRODUCT_DESCRIBE_PROMPT =
  'Look at the product in the picture. Reply with JSON only: {"product":"what it is in two to four plain words, such as light blue smartphone","look":"one sentence a camera can match: colour, shape, materials, distinctive parts","use":"how a person normally uses it, in a few words","size":"its real size compared with a hand or a body, such as fits in one hand"}. ' +
  "Describe only what is visible. Do not name the brand. Ignore the background.";

export type ProductNote = { product: string; look: string; use: string; size: string };

/** Null when the reply has no product name. */
export function parseProductNote(text: string): ProductNote | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const rec = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const get = (key: string, max: number) => (typeof rec[key] === "string" ? (rec[key] as string).trim().replace(/\s+/g, " ").slice(0, max) : "");
    const product = get("product", 60);
    return product ? { product, look: get("look", 200), use: get("use", 120), size: get("size", 80) } : null;
  } catch {
    return null;
  }
}

/** How shots name a thing that has a picture of its own. */
const shownAs = (name: string) => ` Name it as "${name}" in the words of every shot that shows it and list "${name}" in cast for that shot; a shot about something else does not show it and does not list it. Do not list it in characters.`;

/**
 * Whether a film sells the thing whose picture it was given. An ad, a demo and a film nobody gave a kind may. A story has props,
 * and told that one of them was being sold, the planner made it the hero of every shot.
 */
export function sellsThing(format: string | null | undefined, genre: string | null | undefined): boolean {
  const template = planTemplate(format);
  return genre === "commercial" || (template ? !template.story : !genre);
}

/** Asked once of all the props of a story, side by side. */
export const PROPS_DESCRIBE_PROMPT =
  'Each picture shows one object from the same story. Reply with JSON only: {"things":[{"name":"what it is in two to four plain words, such as old brass key","look":"one sentence a camera can match: its colour, shape, materials and what sets it apart"}]}, one for each picture, in the order given. Describe only what is visible. Never name a brand, and ignore the background.';
/** What the reply says of each, in their order; null for one it says nothing of. */
export function parseThings(text: string, count: number): Array<{ name: string; look: string } | null> {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  let rows: unknown[] = [];
  try { const rec = JSON.parse(text.slice(start, end + 1)) as { things?: unknown }; rows = Array.isArray(rec.things) ? rec.things : []; } catch { /* nothing to read */ }
  const said = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
  return Array.from({ length: count }, (_row, i) => { const row = rows[i] as { name?: unknown; look?: unknown } | null | undefined, look = said(row?.look, 200); return look ? { name: said(row?.name, 60), look } : null; });
}

/** The planner's line about a prop: what it is, that it stays so, and how shots name it. */
export function propLine(name: string, description: string): string {
  const look = description.trim().replace(/[.\s]+$/, "");
  return `Prop: ${name}${look ? ` (${look})` : ". Its picture is attached but could not be described: never invent what kind of thing it is beyond its name"}. It has a picture of its own and looks exactly as in it in every shot that shows it, at its real size and used the way such a thing really is. It is there only where the story has it. Anything else in a shot is a second, separate object.${shownAs(name)}`;
}

/** The planner's line about the product: what it is, how it is used, and how shots name it. */
export function productLine(name: string, description: string, libraryName = ""): string {
  const shown = shownAs(name);
  if (!description.trim()) {
    // Nothing says what it is: the planner must not guess, or it invents a product and every picture blends the two.
    const hint = libraryName.trim() ? ` Its Library name is "${libraryName.trim().slice(0, 60)}".` : "";
    return `Product: ${name}. Its picture is attached but could not be described.${hint} This is the exact product being sold. Never invent what kind of thing it is or give it parts, contents or features nobody named: show it held, used or placed simply, and let its picture decide its look.${shown}`;
  }
  return `Product: ${name} (${description.replace(/[.\s]+$/, "")}). This is the exact product being sold. Show it as this object at its real size, used the way it is really used, never as a prop for something else and never as a different product. Other objects may appear, but the product is always the hero. Never describe it and another object as one thing: anything else in a shot is a second, separate object, and no object carries another's parts.${shown}`;
}

/** Words a name never ends on: they leave a phrase hanging. */
const HANGING = /^(?:a|an|the|and|or|but|of|for|to|in|on|at|by|with|from|that|which|who|whose|as|is|are|was|into|about|its|their|his|her|this|these|those|than|then|when|while)$/i;

/**
 * A project's name from its brief: the first sentence when it is short enough, else as many whole words as fit, ending
 * on a whole phrase and never on a joining word or an open quote.
 */
export function briefTitle(brief: string, max = 60): string {
  const text = brief.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
  const first = (/^[^.!?\n]+/.exec(text)?.[0] ?? text).trim();
  if (first.length <= max) return first || text.slice(0, max).trim();
  // A clause that ends inside the limit is a whole phrase.
  const clause = first.slice(0, max + 1).search(/[,;:(—–](?=[^,;:(—–]*$)/);
  let words = (clause >= 24 ? first.slice(0, clause) : first.slice(0, max + 1).replace(/\s+\S*$/, "")).trim().split(" ");
  while (words.length > 2 && (HANGING.test(words[words.length - 1]!.replace(/[^\p{L}]/gu, "")) || /^["“']/.test(words[words.length - 1]!))) words = words.slice(0, -1);
  const out = words.join(" ").replace(/[,;:(—–"“']+$/, "").trim();
  return (out.match(/["“]/g)?.length ?? 0) % 2 ? out.replace(/\s*["“][^"”]*$/, "").trim() || out : out;
}

/**
 * The format's planner instructions for a film in this style: live action gets `rules` exactly; a drawn, painted, rendered or
 * clay style gets the same rules with its live-action words in their styled form (a drawn UGC ad is not "handheld footage").
 * A pasted script gets the same rules with who talks left to its writer, and a film whose shots are whole scenes (`scenes`) gets
 * them without the ones for cutting from one single view to the next.
 */
export function formatRulesFor(template: Pick<PlanTemplate, "rules" | "styledWords" | "scriptWords" | "sceneWords">, live: boolean, { script = false, scenes = false }: { script?: boolean; scenes?: boolean } = {}): string {
  const swaps = [...(live ? [] : template.styledWords ?? []), ...(script ? template.scriptWords ?? [] : []), ...(scenes ? template.sceneWords ?? [] : [])];
  return swaps.reduce((rules, [from, to]) => rules.replace(from, to), template.rules);
}
