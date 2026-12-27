import { KLING_NAME_GROWS } from "../shot-list.js";
import type { StandIn } from "../../blocking/pose.js";
/**
 * One profile per model family: data about how that family wants to be spoken to.
 * A profile change bumps its `version`; frozen takes keep the version they were made with.
 */
export interface ModelProfile {
  id: string;
  version: number;
  /** What this profile is known as in Sent. */
  label: string;
  /** The model makes sound and speech itself. */
  nativeAudio: boolean;
  /** The schema lists a negative field. Generic profiles read this from the schema. */
  negativeField: boolean;
  /** Short learned quirks, shown in Sent when they change a prompt. */
  rules: string[];
  /** Whether the planner may lean on strengths (replaces the old hand-written model hint). */
  planningHint: string;
  /** The same for a film that is told angle by angle (`GenreCraft`), where the hint above is about single views. Absent: the hint above. */
  craftHint?: string;
  /** Where its maker, or whoever runs it, says what its playbook holds: the page, or its title. */
  sources?: readonly string[];
  /** How the family takes a layout clip (a 3D blockout that sets camera, positions and timing). Absent when it takes none. */
  layout?: LayoutStyle;
  /** What has been learned about directing this family. Anything left out takes the default `playbookOf` gives. */
  playbook?: Partial<ModelPlaybook>;
}

/** The parts of a shot prompt, in the order a model reads best. */
export type PromptBlock = "subject" | "action" | "place" | "look" | "camera";

/**
 * How to direct one family of models, as data. Each value starts at today's behaviour and changes only by test, or where the
 * model's own published schema states it.
 */
export interface ModelPlaybook {
  /** How people are drawn in a layout clip: a jointed figure, a limbless pin, or pins that turn into figures at contacts. */
  standIn: StandIn;
  /** Where the acting comes from: the layout clip (words only explain it) or the words (the clip sets camera and places). */
  performance: "clip" | "words";
  /** A short intent that explains the clip, or a full description of the shot. */
  promptStyle: "intent" | "full";
  /** The order the planner writes a shot prompt in. */
  blockOrder: readonly PromptBlock[];
  /** Words that break this model, with what Riff writes instead. Applied to Riff's own additions; your words are only flagged. */
  avoid: ReadonlyArray<{ word: string; use: string }>;
  /**
   * How many shots, cut one to the next inside it, and how many seconds one clip may hold. Null when nothing is known. Few makers
   * state a most: where none does, it is the most a maker is seen to ask of one clip, and never a guess.
   */
  clipShotsMax: number | null;
  clipSecondsMax: number | null;
  /** How the shots of one clip are written for it. Riff keeps them as `times` and writes them out at the very end (`harness/shot-list.ts`). */
  shotList: ShotListStyle;
  /** The shortest shot it keeps to inside a clip, in seconds (null when nothing is known), and whether it counts them in whole seconds. */
  shotLeastSec: number | null;
  shotWholeSec: boolean;
  /** How many characters each shot may have where the shots go in a field, for a schema that does not say. */
  shotWordsMax: number | null;
  /**
   * How many characters longer each `@Element1`, `@Image1` or `@Video1` is where its limit is counted. Fal turns them into the
   * maker's own form, `<<<element_1>>>`, before the maker counts, so a shot filled to its limit was refused for its names.
   */
  nameGrows: number;
  /** Its maker asks for a chase or a fight as short clips cut together, whatever else one clip can hold. */
  fastApart: boolean;
  /** What keeps a clip to one view, for a model that is known to cut one by itself. Null for every other. */
  oneTake: string | null;
  /** Fast action and whole-body moves (a flip, a fall, a body thrown) come out as themselves, in footage too. */
  bigMoves: boolean;
  /** How speech is made: by the model in the clip, or on the voice track with lip sync. */
  speech: "native" | "voice-track";
  /**
   * How the family reads a reference picture: as a style (its look only) or as content (the people, place and things in it).
   * Read after the model's own schema and before the named fallback (`referencePictureUse`). Null when nothing is known.
   */
  referencePictures: "style" | "content" | null;
}

/**
 * How a family is told the shots of one clip.
 * - `times`: each after its seconds, "[0-1.3s] Wide shot ...".
 * - `numbers`: numbered, with no times, "Shot 1: Wide shot ...".
 * - `both`: "Shot 1 [0-1.3s] Wide shot ...".
 * - `clock`: "[00:00-00:02] Wide shot ...".
 * - `cuts`: numbered, each with the time it is cut to, "[Shot 2] At 00:01.300, the camera cuts to a medium shot ...".
 * - `told`: in sentences, "... Cut to a medium shot ...".
 * - `field`: a row to a shot in a field of its own, with its words and its seconds. Its prompt has them as `times` do.
 */
export type ShotListStyle = "times" | "numbers" | "both" | "clock" | "cuts" | "told" | "field";

/** Today's order: who or what, what it does, where, the mood and light, then the camera. */
export const DEFAULT_BLOCK_ORDER: readonly PromptBlock[] = ["subject", "action", "place", "look", "camera"];

/** A profile's playbook, with every value it does not set at today's behaviour. */
export function playbookOf(profile: ModelProfile): ModelPlaybook {
  const intent = profile.layout?.reference === "scene-intent";
  return {
    standIn: "figure",
    performance: intent ? "clip" : "words",
    promptStyle: intent ? "intent" : "full",
    blockOrder: DEFAULT_BLOCK_ORDER,
    avoid: [],
    clipShotsMax: null,
    clipSecondsMax: null,
    shotList: "times",
    shotLeastSec: null,
    shotWholeSec: false,
    shotWordsMax: null,
    nameGrows: 0,
    fastApart: false,
    oneTake: null,
    bigMoves: false,
    speech: profile.nativeAudio ? "native" : "voice-track",
    referencePictures: null,
    ...profile.playbook,
  };
}

/**
 * Whether a model makes speech itself: the one answer the Planner screen, the plan run, the route and the send share.
 * The routed model's live schema decides (`speaks`, saved on the shot by the route); only when no schema has been read
 * does the family's playbook answer.
 */
export function modelSpeech(route: { speaks?: boolean } | null | undefined, modelId: string | null | undefined): "native" | "voice-track" {
  if (typeof route?.speaks === "boolean") return route.speaks ? "native" : "voice-track";
  return playbookFor(modelId).speech;
}

/** Whether a model takes a layout clip (a 3D blockout as its guide), by what is known of its family. */
export function takesLayout(modelId: string | null | undefined): boolean {
  return Boolean(modelId) && Boolean(resolveProfile(modelId).layout);
}

/** The playbook for a model id. */
export function playbookFor(modelId: string | null | undefined, features: SchemaFeatures = {}): ModelPlaybook {
  return playbookOf(resolveProfile(modelId, features));
}

const BLOCK_WORDS: Record<PromptBlock, string> = { subject: "who or what (the subject)", action: "what it does", place: "where", look: "the mood and light", camera: "the camera" };

/** The planner's order sentence for a model. */
export function blockOrderLine(order: readonly PromptBlock[]): string {
  const words = order.map((b) => BLOCK_WORDS[b]);
  const list = words.length > 1 ? `${words.slice(0, -1).join(", ")}, then ${words[words.length - 1]}` : words.join("");
  return `Write each shot prompt in this order: ${list}.`;
}

/** `scene-intent`: the clip is the whole input and the prompt only explains it. `numbered`: "Video 1". `at`: "@Video1". */
export interface LayoutStyle {
  reference: "scene-intent" | "numbered" | "at";
  /** A tighter prompt limit than the schema's general one, when the layout route has its own. */
  promptMax?: number;
  /** The route takes no seed, so a take cannot be repeated by seed. */
  acceptsSeed: boolean;
}

export const LAYOUT_REFERENCE: Record<LayoutStyle["reference"], string> = { "scene-intent": "The layout video", numbered: "Video 1", at: "@Video1" };

/** Who is in a layout: no people, people, or people who touch (a fight, a shove, a catch). */
export type LayoutCast = "none" | "people" | "contact";

/** The sentence that tells a model what the layout clip is for, and what it must not copy. */
export function layoutClause(style: LayoutStyle | undefined, styled = false): string {
  const ref = LAYOUT_REFERENCE[style?.reference ?? "scene-intent"];
  // A chosen style (cel, clay, painterly) is the look; "real materials and natural light" fought it.
  const look = styled ? "rendered in the chosen style" : "with real materials and natural light";
  return `${ref} supplies only the camera, blocking, relative positions, timing and occlusion. Each stand-in appears as its real subject, ${look}, as one continuous take unless the layout cuts.`;
}

/**
 * The motion line: how people move, for every layout with people in it, whatever happens in the scene. Video models copy the
 * layout figures' timing and also their stiffness, which reads as a game character; this names, in physical terms a model can
 * render, what real movement has that the figures lack: weight carried from the hips and feet, moves that ease in and out and
 * follow through, the loose parts (head, arms, hair, clothes) lagging and settling, feet that grip, a body that keeps moving
 * when it holds still, and contact felt through the whole body. Kept over everything else when the prompt is short of room.
 */
export const MOTION_LINE = "Performance: the figures mark only where and when people move, not how. Real weight and momentum: moves start in the hips and feet, ease in and out and follow through; head, arms, hair and clothes lag and settle; feet grip the ground; stillness keeps breathing; contact travels through the whole body.";

export function layoutPerformance(cast: LayoutCast = "none", motion: string = MOTION_LINE): string {
  // The line is the style's own (`StyleProfile.layoutMotion`); live action, and every caller that names none, keeps this one.
  return cast === "none" ? "" : motion;
}



const kling: ModelProfile = {
  id: "kling", version: 2, label: "Kling", nativeAudio: true, negativeField: true,
  rules: ["Duration is a string enum on Fal; integers on Replicate."],
  planningHint: "The video model is strongest at cinematic motion and character acting: give people clear, physical actions.",
  // Kling takes a reference picture's people and place into the shot: a style cover's scene came into a clip beside a start
  // frame, with "style only" in the legend.
  playbook: { referencePictures: "content" },
};
/**
 * Kling 4.5 reads one long prompt as a small storyboard: its page asks for a scene and not a caption, says long and complex
 * prompts are followed closely, that fast action and large movements stay smooth, and that a five-shot, 45-second prompt was
 * followed in order. A fight of ten angles in twelve seconds came back with every cut within a tenth of a second of its time.
 */
const kling45: ModelProfile = {
  ...kling, id: "kling-4.5", version: 2, label: "Kling 4.5", negativeField: false,
  rules: ["Takes a first and a last frame, or reference pictures where its provider offers them, and never both.", "Makes speech, effects and music with every clip; there is no switch for them.", "Several shots go in one prompt with their times: [0-8s] wide shot of ..., [8-17s] close-up as ..."],
  planningHint: "The video model is strongest at cinematic motion and character acting, and follows long, detailed prompts: write each shot as a scene, with what happens in order and what is heard, and give people clear, physical actions.",
  sources: ["https://replicate.com/kwaivgi/kling-v4.5-preview/readme"],
  playbook: { ...kling.playbook, clipShotsMax: 10, clipSecondsMax: 45, bigMoves: true },
};
/**
 * Kling 3.0, sold as O3 on Fal and as 3 Omni on Replicate. Its maker's API guide takes the shots of a clip as a list in a field of
 * its own: six at most, a whole second or longer each, 512 characters to a shot and fifteen seconds in all, and what they add up
 * to is the length of the clip. Fal's schema bars an end picture beside them. Both providers name hard physics as its weak point.
 */
const kling3: ModelProfile = {
  ...kling, id: "kling-3", version: 1,
  rules: [...kling.rules, "Several shots go in a field of their own (multi_prompt), each with its words and its whole seconds."],
  sources: ["https://kling.ai/document-api/api/video/3-0-omni/video-omni", "https://fal.ai/models/fal-ai/kling-video/o3/standard/reference-to-video"],
  playbook: { ...kling.playbook, clipShotsMax: 6, clipSecondsMax: 15, shotList: "field", shotLeastSec: 1, shotWholeSec: true, shotWordsMax: 512, nameGrows: KLING_NAME_GROWS },
};
/**
 * Kling 4.0 reads the shots of a clip from its prompt, each with its time, and has no field for them. Its maker's guide says that
 * it cuts a clip into shots by itself unless it is asked for one continuous shot, that times share a clip out and are not exact
 * cut points, and that fights, sport, dance and vehicles need no holding back. It gives no most: nine shots in fifteen seconds is
 * the most it asks of a clip itself.
 */
const kling4: ModelProfile = {
  ...kling, id: "kling-4", version: 1,
  rules: ["Takes a first and a last frame together with reference pictures.", "Cuts a clip into shots by itself unless the prompt asks for one continuous shot.", "Several shots go in the prompt with their times: 0-3s: ..., 3-5s: ..."],
  sources: ["https://kling.ai/document-api/api/usage-guide/kling-4-0-prompt-guide", "https://kling.ai/document-api/api/video/4-0/video-omni"],
  playbook: { ...kling.playbook, clipShotsMax: 9, clipSecondsMax: 30, bigMoves: true, oneTake: "One continuous shot from start to end, with no cuts." },
};
/**
 * The cheaper Kling 4.0. Its maker lists several shots in a clip among what it does and gives it no number and no word on fast
 * action, so it is held to the six in fifteen seconds that the guide it shares with 4.0 asks for most.
 */
const kling4Flash: ModelProfile = {
  ...kling4, id: "kling-4-flash",
  rules: ["Takes a first frame and no last one.", ...kling4.rules.slice(1)],
  sources: ["https://kling.ai/document-api/api/video/4-0-flash/video-omni", "https://kling.ai/document-api/api/usage-guide/kling-4-0-prompt-guide"],
  playbook: { ...kling4.playbook, clipShotsMax: 6, clipSecondsMax: 20, bigMoves: false },
};
const seedance: ModelProfile = {
  id: "seedance", version: 2, label: "Seedance", nativeAudio: true, negativeField: false,
  layout: { reference: "at", acceptsSeed: true },
  rules: ["Rejects photoreal likeness without an identity asset.", "Duration is a string enum on Fal."],
  planningHint: "The video model is strongest at product shots, environments and stylised scenes: favour those.",
};
/**
 * Seedance 2.0 and its Fast version. Its maker's guide numbers the shots of a clip and gives them no times, which it calls
 * unstable here, asks for one camera move in each, and says to make a chase, a fight or a montage as clips of their own and cut
 * them together. Its own film has six shots in fifteen seconds. Fal's guide finds four in five seconds squeezed or skipped, so a
 * shot is given two seconds at least.
 */
const seedance2: ModelProfile = {
  ...seedance, id: "seedance-2", version: 1,
  rules: [...seedance.rules, "Several shots go in the prompt by number, without times: Shot 1: ..., Shot 2: ..."],
  craftHint: "The video model takes one camera move to an angle, and moves best when each action is named with the part of the body that does it, how fast and how hard.",
  sources: ["https://docs.byteplus.com/docs/en/modelark/seedance-2-0-prompt-guide.md", "https://fal.ai/learn/tools/seedance-2-0-prompting-guide"],
  playbook: { clipShotsMax: 6, clipSecondsMax: 15, shotList: "numbers", shotLeastSec: 2, fastApart: true },
};
/**
 * Seedance 2.5 takes a number, a time in whole seconds, or both. Its maker's guide shows eight shots in thirteen seconds and nine
 * in thirty, one second and longer. A test of it on sport by others found cuts and zooms nobody had asked for.
 */
const seedance25: ModelProfile = {
  ...seedance, id: "seedance-2.5", version: 1,
  rules: [...seedance.rules, "Several shots go in the prompt with their whole seconds: Shot 1 [0-3s] ..., Shot 2 [3-5s] ..."],
  craftHint: "The video model follows an action best when it is told how it starts, where it lands and what the hit does next. Give each angle one event.",
  sources: ["https://docs.byteplus.com/docs/en/modelark/seedance-2-5-prompt-guide.md", "https://arxiv.org/abs/2612.27842"],
  playbook: { clipShotsMax: 9, clipSecondsMax: 30, shotList: "both", shotLeastSec: 1, shotWholeSec: true, oneTake: "One continuous take, with no cuts." },
};
/** Seedance 2.6 has no guide of its own yet: its maker's guide to 2.5, and the four to thirty seconds they share, stand for it. */
const seedance26: ModelProfile = { ...seedance25, id: "seedance-2.6" };
const veo: ModelProfile = {
  id: "veo", version: 1, label: "Veo", nativeAudio: true, negativeField: true,
  rules: ["Only 4, 6 or 8 seconds.", "Resolution is 720p or 1080p."],
  planningHint: "The video model is strongest at speech and lip-sync: for a line of dialogue say who speaks, their expression and delivery, and keep the camera move simple.",
};
/**
 * Veo 3.1. Its maker's prompting guide puts several shots in one clip by the clock, "[00:00-00:02] Medium shot of ...", and shows
 * four of two seconds in eight, all in one place. Its model card says that complicated movement is still hard for it.
 */
const veo31: ModelProfile = {
  ...veo, id: "veo-3.1", version: 1,
  rules: [...veo.rules, "Several shots go in the prompt by the clock: [00:00-00:02] ..., [00:02-00:04] ..."],
  craftHint: "The video model needs every beat of an action spelled out, keeps to one place through a clip, and speaks well: say who speaks and how.",
  sources: ["Ultimate prompting guide for Veo 3.1, on Google's own blog", "https://storage.googleapis.com/deepmind-media/Model-Cards/Veo-3-Model-Card.pdf"],
  playbook: { clipShotsMax: 4, clipSecondsMax: 8, shotList: "clock", shotLeastSec: 2, shotWholeSec: true },
};
const wan: ModelProfile = {
  id: "wan", version: 2, label: "Wan", nativeAudio: true, negativeField: true,
  layout: { reference: "numbered", acceptsSeed: true },
  rules: [],
  planningHint: "The video model follows plain, concrete motion best: one clear action per shot.",
};
/**
 * Wan 3.0. Its maker's guide writes the shots of a clip as "Shot 1 [0-3s] ...", with no gap between them, shows eight in fifteen
 * seconds, and films a fight in shots of 1.4 to 2.3. It holds a clip to one take by saying so on the first line. Fal gives
 * whole-body movement at speed as what it is good at, and its guide asks for the movement by name, with a speed.
 */
const wan3: ModelProfile = {
  ...wan, id: "wan-3", version: 1,
  rules: ["Several shots go in the prompt with their times: Shot 1 [0-3s] ..., Shot 2 [3-5s] ...", "Cuts a clip by itself now and then unless the prompt asks for one continuous shot."],
  planningHint: "The video model follows plain, concrete motion best: one clear action at a time, named with its speed.",
  sources: ["https://help.aliyun.com/en/model-studio/wan3-video-generation-prompt-guide", "https://fal.ai/learn/tools/how-to-use-wan-3"],
  playbook: { clipShotsMax: 8, clipSecondsMax: 30, shotList: "both", shotLeastSec: 1.4, bigMoves: true, oneTake: "One continuous shot." },
};
/**
 * HappyWan, which follows Wan 3.0. Its guide gives each shot of a clip a line with its seconds ("0-7s: ..."), up to the full
 * length, and shows six in forty-five seconds; the rules, such as hard cuts only, go at the end. It takes no seed.
 */
const happyWan: ModelProfile = {
  ...wan, id: "happy-wan", version: 1, negativeField: false, layout: { reference: "numbered", acceptsSeed: false },
  rules: ["Several shots go in the prompt with their times, a line to each: 0-7s: ..., 7-13s: ..."],
  planningHint: "The video model follows plain, concrete motion best: one clear action at a time, named with its speed.",
  sources: ["https://fal.ai/learn/devs/happywan", "https://fal.ai/learn/tools/how-to-use-happy-wan"],
  playbook: { clipShotsMax: 6, clipSecondsMax: 45, bigMoves: true, oneTake: "One continuous shot with no cuts." },
};
/**
 * PixVerse V7. Its maker's guide gives each shot its seconds, walks through eight in a minute, and asks that a fast move is told
 * with its preparation, its force and its landing. Pictures are called by the names they are sent with.
 */
const pixverse7: ModelProfile = {
  id: "pixverse-7", version: 1, label: "PixVerse", nativeAudio: true, negativeField: false,
  rules: ["Several shots go in the prompt with their times: 0-4s: ..., 4-8s: ...", "Makes sound only when it is asked to."],
  planningHint: "The video model follows timed directions closely: say what happens and when, and give every fast move its preparation and its landing.",
  sources: ["https://pixverse.ai/en/blog/pixverse-v7-prompt-guide", "https://runware.ai/docs/models/pixverse-v7/guides/long-takes-and-multi-shot"],
  playbook: { clipShotsMax: 8, clipSecondsMax: 60, bigMoves: true, oneTake: "One continuous take, with no cuts." },
};
const minimax: ModelProfile = {
  id: "minimax", version: 1, label: "MiniMax", nativeAudio: false, negativeField: false,
  layout: { reference: "numbered", acceptsSeed: true },
  rules: [],
  planningHint: "",
};
/**
 * MiniMax H3. Its maker's prompt guide numbers the shots and gives each after the first the time it is cut to, and its guide to
 * product films has up to four in five seconds, seven in ten and nine in fifteen. For chases and the peak of an action scene the
 * maker's own workflow turns to another model.
 */
const minimaxH3: ModelProfile = {
  ...minimax, id: "minimax-h3", version: 1, nativeAudio: true,
  rules: ["Several shots go in the prompt, each after the first with the time it is cut to: [Shot 1] ... [Shot 2] At 00:03.500, the camera cuts to ..."],
  sources: ["https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md", "https://github.com/MiniMax-AI/MiniMax-H3/blob/main/skills/minimalist-product-ad-generator/SKILL.md"],
  playbook: { clipShotsMax: 9, clipSecondsMax: 15, shotList: "cuts", shotLeastSec: 1.25 },
};
/** H3 Max, which Fal trained further, is shown by Fal with times: three shots in five seconds, six in fifteen, the shortest 1.6 seconds. */
const minimaxH3Max: ModelProfile = {
  ...minimax, id: "minimax-h3-max", version: 1, nativeAudio: true,
  rules: ["Several shots go in the prompt with their times, which add up to the length of the clip."],
  sources: ["https://fal.ai/learn/tools/how-to-use-minimax-h3-max", "https://fal.ai/learn/devs/minimax-h3-vs-minimax-h3-max"],
  playbook: { clipShotsMax: 6, clipSecondsMax: 15, shotLeastSec: 1.6 },
};
/** The purpose-built route: the layout clip is the input, cuts and all, and the prompt is only a "scene intent" that explains it. */
const minimax3d: ModelProfile = {
  id: "minimax-3d", version: 1, label: "MiniMax 3D to Video", nativeAudio: false, negativeField: false,
  layout: { reference: "scene-intent", promptMax: 2000, acceptsSeed: false },
  rules: ["The clip sets length and framing; there is no seed, duration or aspect ratio to send.", "The scene intent is at most 2000 characters and should explain what the shapes stand for, not repeat what is visible."],
  planningHint: "",
};
/** LTX. Its maker's guide advises two to four shots, told in one paragraph that names each cut, and says that lists do worse. */
const ltx: ModelProfile = {
  id: "ltx", version: 2, label: "LTX", nativeAudio: true, negativeField: true,
  rules: ["Several shots are told in one paragraph that names each cut."],
  planningHint: "",
  sources: ["https://docs.ltx.io/api-documentation/implementation-guides/prompting-guide", "https://ltx.io/blog/multi-shot-prompting"],
  playbook: { clipShotsMax: 4, clipSecondsMax: 20, shotList: "told" },
};

/**
 * The picture models that make a new picture out of the ones they are given: whoever and whatever is in those can come into it.
 * GPT Image drew the person of a style's sample picture into a shot he is not in, with "style only" in the legend.
 */
const pictureEditor: ModelProfile = { ...genericProfile(), playbook: { referencePictures: "content" } };

const FAMILIES: Array<{ match: RegExp; profile: ModelProfile }> = [
  { match: /gpt-image|nano-banana|seedream|qwen-image/i, profile: pictureEditor },
  { match: /kling[/-]v4\.5/i, profile: kling45 },
  { match: /kling[/-]v4\S*flash/i, profile: kling4Flash },
  { match: /kling[/-]v4/i, profile: kling4 },
  { match: /kling\S*(?:[/-]o3\b|[/-]v3\b)/i, profile: kling3 },
  { match: /kling/i, profile: kling },
  { match: /seedance-2\.6/i, profile: seedance26 },
  { match: /seedance-2\.5/i, profile: seedance25 },
  { match: /seedance-2/i, profile: seedance2 },
  { match: /seedance/i, profile: seedance },
  { match: /veo-?3\.1/i, profile: veo31 },
  { match: /veo/i, profile: veo },
  { match: /happy-?wan/i, profile: happyWan },
  { match: /pixverse\S*v7/i, profile: pixverse7 },
  { match: /wan-?3\b/i, profile: wan3 },
  { match: /wan/i, profile: wan },
  { match: /3d-to-video/i, profile: minimax3d },
  { match: /minimax\S*h3-max/i, profile: minimaxH3Max },
  { match: /minimax\S*h3\b/i, profile: minimaxH3 },
  { match: /minimax|hailuo/i, profile: minimax },
  { match: /ltx/i, profile: ltx },
];

export type SchemaFeatures = { negativeField?: boolean; audioField?: boolean };

/** Anything not named above gets a generic profile built from what its schema lists, with no model-specific hint. */
export function genericProfile(features: SchemaFeatures = {}): ModelProfile {
  return {
    id: "generic", version: 1, label: "This model", nativeAudio: features.audioField === true,
    negativeField: features.negativeField === true, rules: [], planningHint: "",
  };
}

/** The profile for a model id such as `kwaivgi/kling-v4.0`. The schema features refine a family or build a generic one. */
export function resolveProfile(modelId: string | null | undefined, features: SchemaFeatures = {}): ModelProfile {
  const hit = modelId ? FAMILIES.find((f) => f.match.test(modelId))?.profile : undefined;
  if (!hit) return genericProfile(features);
  return {
    ...hit,
    negativeField: features.negativeField ?? hit.negativeField,
    nativeAudio: features.audioField ?? hit.nativeAudio,
  };
}

/** The planner's model hint, now owned by the profile. Empty for a model with no known strengths. `inAngles` is a film told angle by angle. */
export function planningHint(modelId: string | null | undefined, inAngles = false): string {
  const { planningHint: hint, craftHint } = resolveProfile(modelId), h = inAngles ? craftHint ?? hint : hint;
  return h ? ` ${h}` : "";
}
