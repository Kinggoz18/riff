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
  /** How many shots, cut one to the next inside it, and how many seconds one clip may hold. Null when nothing is known. */
  clipShotsMax: number | null;
  clipSecondsMax: number | null;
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
  rules: ["Takes a first and a last frame, and no reference pictures.", "Makes speech, effects and music with every clip; there is no switch for them.", "Several shots go in one prompt with their times: [0-8s] wide shot of ..., [8-17s] close-up as ..."],
  planningHint: "The video model is strongest at cinematic motion and character acting, and follows long, detailed prompts: write each shot as a scene, with what happens in order and what is heard, and give people clear, physical actions.",
  playbook: { ...kling.playbook, clipShotsMax: 10, clipSecondsMax: 45, bigMoves: true },
};
const seedance: ModelProfile = {
  id: "seedance", version: 2, label: "Seedance", nativeAudio: true, negativeField: false,
  layout: { reference: "at", acceptsSeed: true },
  rules: ["Rejects photoreal likeness without an identity asset.", "Duration is a string enum on Fal."],
  planningHint: "The video model is strongest at product shots, environments and stylised scenes: favour those.",
};
const veo: ModelProfile = {
  id: "veo", version: 1, label: "Veo", nativeAudio: true, negativeField: true,
  rules: ["Only 4, 6 or 8 seconds.", "Resolution is 720p or 1080p."],
  planningHint: "The video model is strongest at speech and lip-sync: for a line of dialogue say who speaks, their expression and delivery, and keep the camera move simple.",
};
const wan: ModelProfile = {
  id: "wan", version: 2, label: "Wan", nativeAudio: true, negativeField: true,
  layout: { reference: "numbered", acceptsSeed: true },
  rules: [],
  planningHint: "The video model follows plain, concrete motion best: one clear action per shot.",
};
const minimax: ModelProfile = {
  id: "minimax", version: 1, label: "MiniMax", nativeAudio: false, negativeField: false,
  layout: { reference: "numbered", acceptsSeed: true },
  rules: [],
  planningHint: "",
};
/** The purpose-built route: the layout clip is the input, and the prompt is only a "scene intent" that explains it. */
const minimax3d: ModelProfile = {
  id: "minimax-3d", version: 1, label: "MiniMax 3D to Video", nativeAudio: false, negativeField: false,
  layout: { reference: "scene-intent", promptMax: 2000, acceptsSeed: false },
  rules: ["The clip sets length and framing; there is no seed, duration or aspect ratio to send.", "The scene intent is at most 2000 characters and should explain what the shapes stand for, not repeat what is visible."],
  planningHint: "",
};
const ltx: ModelProfile = {
  id: "ltx", version: 1, label: "LTX", nativeAudio: true, negativeField: true,
  rules: [],
  planningHint: "",
};

const FAMILIES: Array<{ match: RegExp; profile: ModelProfile }> = [
  { match: /kling[/-]v4\.5/i, profile: kling45 },
  { match: /kling/i, profile: kling },
  { match: /seedance/i, profile: seedance },
  { match: /veo/i, profile: veo },
  { match: /wan/i, profile: wan },
  { match: /3d-to-video/i, profile: minimax3d },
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

/** The planner's model hint, now owned by the profile. Empty for a model with no known strengths. */
export function planningHint(modelId: string | null | undefined): string {
  const h = resolveProfile(modelId).planningHint;
  return h ? ` ${h}` : "";
}
