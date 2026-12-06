import type { AspectRatio } from "../types.js";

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
  talking: FormatTalking;
  sound: FormatMusic;
  /** Planner instructions for this format, sent with the brief. Written for live action. */
  rules: string;
  /**
   * The live-action words in `rules` and what a drawn, painted, rendered or clay film says in their place: the same framing,
   * distance and pace, without footage, hand-held kit or a camera that films. Each first string is found in `rules` exactly.
   */
  styledWords?: ReadonlyArray<readonly [string, string]>;
  /** Spoken lines appear on screen by default. Social formats are watched with the sound off. */
  captions: boolean;
  /** The format ends on a written line, such as a call to action. */
  endCard: boolean;
};

export const PLAN_TEMPLATES: readonly PlanTemplate[] = [
  {
    id: "ugc-ad", label: "UGC ad", aspect: "9:16", shots: 5, seconds: [15, 35], needs: ["product", "presenter"], moves: false, talking: "lines", sound: "bed", captions: false, endCard: true,
    idea: "A short phone-shot ad: a creator shows the product in real life, says what they like about it, and ends on a clear line.",
    styledWords: [["Vertical handheld footage, self-filmed at arm's length, natural light.", "Vertical frame, staged as if the presenter holds the camera at arm's length."]],
    rules: "Format: UGC ad. Vertical handheld footage, self-filmed at arm's length, natural light. The first shot is the hook and lands within 2 seconds. One presenter talks straight to camera holding or using the product in most shots, and is heard in most of them. Keep the product exactly as pictured, never redesign it. End on one clear line with the product in frame. Describe the camera only by its framing, distance and movement: whatever films the short is never in the picture.",
  },
  {
    id: "influencer", label: "Influencer", aspect: "9:16", shots: 6, seconds: [20, 45], needs: ["presenter"], moves: true, talking: "lines", sound: "bed", captions: false, endCard: false,
    idea: "A day-in-the-life clip: the influencer walks and talks through their routine, with quick cuts between places.",
    styledWords: [["Vertical, walk and talk, handheld.", "Vertical, walk and talk, framed as if held at arm's length."]],
    rules: "Format: Influencer. Vertical, walk and talk, handheld. Quick hard cuts between two to four places. The same presenter in the same outfit in every shot unless the brief says otherwise or the shot calls for other clothes (a swim, a bed, a gym). They talk as they go.",
  },
  {
    id: "explainer", label: "Explainer", aspect: "16:9", shots: 6, seconds: [30, 60], needs: [], moves: true, talking: "narration", sound: "bed", captions: false, endCard: true,
    idea: "A calm explainer: state the problem, show the idea step by step with simple visuals, and finish on the result.",
    styledWords: [["simple visuals a camera can show", "simple visuals the style can show"]],
    rules: "Format: Explainer. Calm and clear, one idea per shot, simple visuals a camera can show. A narrator is heard and not seen: put the narration for each shot in dialogue with who set to Narrator. Nobody on screen speaks.",
  },
  {
    id: "music-video", label: "Music video", aspect: "16:9", shots: 8, music: true, needs: ["track", "presenter"], moves: true, talking: "none", sound: "track", captions: false, endCard: false,
    idea: "A music video: a performer in a few striking places, cutting on the beat, ending on a held final image.",
    rules: "Format: Music video. A performer in a few striking places, performance shots between story moments. No spoken lines: the track is the only sound. Plan shots that fill the track's length, cutting on the beat, and end on a held final image.",
  },
  {
    id: "product-demo", label: "Product demo", aspect: "16:9", shots: 5, seconds: [20, 45], needs: ["product"], moves: false, talking: "narration", sound: "bed", captions: false, endCard: true,
    idea: "A product demo: show the item, then each feature in use, then the item again with its name.",
    rules: "Format: Product demo. Open on the product as the hero, then one shot per feature in use, then the product again. Keep the product exactly as pictured in every shot, never redesign it. A narrator is heard and not seen: put each shot's narration in dialogue with who set to Narrator.",
  },
  {
    id: "short-story", label: "Short story", aspect: "16:9", shots: 6, seconds: [30, 75], needs: [], moves: true, talking: "lines", sound: "bed", captions: false, endCard: false,
    idea: "A short story with a beginning, a turning point and an end, told through one character in one place.",
    rules: "Format: Short story. A beginning, a turning point and an end. Inside one scene, cut between angles with hard cuts that keep the same place, light and clothes; use continue only when a shot carries straight on from the last frame with the same camera. Hard cut between scenes. Characters may speak short lines when it helps the story; a conversation cuts between the speakers, one speaker per shot.",
  },
];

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
  const words = lines.reduce((n, row) => n + row.line.trim().split(/\s+/).filter(Boolean).length, 0);
  if (!words) return 0;
  return Math.max(2, Math.ceil(words / (pace && pace > 0 ? pace : SPEECH_PACE_FALLBACK) + 0.6));
}

/** Formats where one person speaks to the viewer through the lens. */
const PRESENTER_FORMATS = new Set(["ugc-ad", "influencer", "talking-head", "podcast-16-9", "creator-9-16", "lifestyle", "greenscreen"]);
export function presenterFormat(id: string | null | undefined): boolean {
  return PRESENTER_FORMATS.has(id ?? "");
}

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

/** The planner's line about the product: what it is, how it is used, and how shots name it. */
export function productLine(name: string, description: string, libraryName = ""): string {
  const shown = ` Name it as "${name}" in the words of every shot that shows it and list "${name}" in cast for that shot; a shot about something else does not show it and does not list it. Do not list it in characters.`;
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
 */
export function formatRulesFor(template: Pick<PlanTemplate, "rules" | "styledWords">, live: boolean): string {
  if (live || !template.styledWords?.length) return template.rules;
  return template.styledWords.reduce((rules, [from, to]) => rules.replace(from, to), template.rules);
}
