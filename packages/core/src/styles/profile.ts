import { MOTION_LINE } from "../harness/profiles/index.js";
import { STYLE_PACKS } from "./packs.js";

/**
 * What a style asks of each step Riff already has. One pipeline serves every kind of film; a style changes only the
 * settings and words those steps use, never which steps run or their order. Every step reads
 * the record for the film's style pack here, and none decides on its own whether the film is drawn or filmed.
 *
 * Live action is the record for no pack, the Realistic pack and a person's own pack: it carries today's words exactly, so
 * the flows already tested (UGC ad, Influencer, the Planner on real people) send what they sent before.
 */
export type Medium = "live" | "drawn" | "flat" | "render" | "clay";

export interface StyleProfile {
  /** The pack it is for, or "live". */
  id: string;
  medium: Medium;
  /** The photoreal words ("shot like real footage", "no CGI") may go with a take. */
  photoreal: boolean;
  /** A look preset's lens and film words ("35mm lens, film grain") may go with a take. */
  lensLooks: boolean;
  /**
   * A face in a cast picture or a start picture counts as a real person's for routing. In a drawn, painted, rendered or clay
   * film Riff draws the cast sheets and pictures in that style, so they are not real faces, and a model that takes no real
   * faces may make the take. A model that refuses one anyway is not asked again (the refused-model route is unchanged).
   */
  realFaces: boolean;
  /** The layout line on how figures move: they mark where and when, the style says how. Never longer than the live line,
   *  so the room a planned shot keeps for it holds for every style. */
  layoutMotion: string;
  /** How things move in this style, for a take without a layout. Empty for live action. */
  clipMotion: string;
  /**
   * The film is flat artwork (drawn, painted, pixel): the camera can hold, pan, tilt or push on it, and nothing else. A move
   * through depth (an orbit, a crane, a dolly zoom) or a handheld shake makes a video model build a 3D scene and lay the
   * style over it like a filter: a cel film then reads as 3D motion with a cel surface.
   */
  flatCamera: boolean;
  /** Told to the planner: how to stage and describe shots in this medium. Empty for live action. */
  staging: string;
  /** What fights this style, added to the avoid list. */
  avoid: readonly string[];
  /** Told to the check: what is the style here and so not a fault. Empty for live action. */
  checks: string;
}

const LIVE: StyleProfile = { id: "live", medium: "live", photoreal: true, lensLooks: true, realFaces: true, layoutMotion: MOTION_LINE, clipMotion: "", flatCamera: false, staging: "", avoid: [], checks: "" };

const FLAT_CAMERA = "the camera only holds, pans, tilts or pushes in on the flat artwork: no orbit, crane, fly-through, dolly zoom or handheld shake";
const NO_LENS = "describe staging, poses and camera moves in plain animation terms, with no lens sizes in mm, film stock, grain or camera brands";

/** The record for each built-in drawn or rendered pack. Words follow what each style is made of, not a model's name. */
const STYLED: Record<string, Omit<StyleProfile, "id" | "photoreal" | "lensLooks" | "realFaces">> = {
  cel: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the drawn style: clear poses and silhouettes, moves that read at a glance, held poses between actions, steady framing; no live-action shake or lens blur.",
    clipMotion: "Hand-drawn 2D cel animation on flat artwork: characters move in held drawings, snapping between clear key poses, with smear frames on fast moves; flat colour and line stay the same from frame to frame. No smooth 3D in-between motion, no parallax, depth blur or volumetric light. The camera only holds, pans, tilts or pushes in on the artwork.",
    flatCamera: true,
    staging: `The film is drawn in a cel style: ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "plastic 3D render", "heavy gradients", "soft airbrushed shading", "3D camera moves", "motion blur"],
    checks: "This take is drawn: thin even outlines, flat colour and a few clear shadow shapes are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  comic: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the comic style: bold poses and silhouettes, moves that read at a glance, held poses between actions; no live-action shake or lens blur.",
    clipMotion: "Hand-drawn 2D comic animation on flat artwork: characters move in held drawings, snapping between bold key poses; ink and flat colour stay the same from frame to frame. No smooth 3D in-between motion, no parallax or depth blur. The camera only holds, pans, tilts or pushes in on the artwork.",
    flatCamera: true,
    staging: `The film is drawn in a printed comic style: ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "plastic 3D render", "3D camera moves", "motion blur"],
    checks: "This take is drawn as a comic: bold ink shapes and flat colour are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  caricature: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the caricature style: big clear poses, exaggerated but readable moves, held poses between actions; no live-action shake or lens blur.",
    clipMotion: "Hand-drawn 2D caricature animation on flat artwork: big clear poses, exaggerated but readable moves in held drawings. No smooth 3D in-between motion, no parallax or depth blur. The camera only holds, pans, tilts or pushes in on the artwork.",
    flatCamera: true,
    staging: `The film is drawn as caricature: ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "3D camera moves"],
    checks: "This take is a caricature: exaggerated features and clean shapes are the style, not faults. Judge likeness by the features the references stress, not against a photograph.",
  },
  watercolor: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the watercolour style: gentle, readable moves and soft held poses; washes stay soft; no live-action shake or lens blur.",
    clipMotion: "Motion in the watercolour style, on flat painted artwork: gentle, readable moves; the washes stay soft and the paper shows. No parallax or depth blur. The camera only holds, pans, tilts or pushes in on the painting.",
    flatCamera: true,
    staging: `The film is painted in watercolour: ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "hard digital edges"],
    checks: "This take is painted in watercolour: soft edges, bleeding washes and paper texture are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  painterly: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the painted style: readable moves and held poses; brush strokes stay visible and steady; no live-action shake or lens blur.",
    clipMotion: "Motion in the painted style, on flat painted artwork: readable moves; brush strokes stay visible and steady between frames. No parallax or depth blur. The camera only holds, pans, tilts or pushes in on the painting.",
    flatCamera: true,
    staging: `The film is painted: ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "plastic 3D render"],
    checks: "This take is painted: visible brush strokes and painted light are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  pixel: {
    medium: "flat",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as pixel art: clear moves and silhouette changes, a fixed frame or a simple pan; no orbit, fly-through, depth blur or realistic weight.",
    clipMotion: "Motion as pixel art: clear moves and silhouette changes, a fixed frame or a simple pan; no orbit, fly-through or depth blur.",
    flatCamera: true,
    staging: `The film is pixel art: ${NO_LENS}; depth comes from overlap and size, and the camera holds still or pans.`,
    avoid: ["depth of field blur", "smooth gradients", "photographic skin"],
    checks: "This take is pixel art: chunky pixels, a limited palette and no real shading or depth blur are the style, not faults. Judge it against the style and the references.",
  },
  "realistic-3d": {
    medium: "render",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as a 3D render: smooth moves with believable weight, clean silhouettes, a camera that follows a real path through the space.",
    clipMotion: "Motion as a 3D render: smooth moves with believable weight, and a camera that follows a real path through the space.",
    flatCamera: false,
    staging: "The film is a 3D render: describe staging and camera moves as moves through a real space, with no film stock, grain or camera brands.",
    avoid: ["photographic skin pores", "waxy shine"],
    checks: "This take is a 3D render: clean modelled surfaces and studio light are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  clay: {
    medium: "clay",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as stop motion: moves in small held steps with a slight stutter, tabletop scale; no smooth digital motion, whip pans or continuous spins.",
    clipMotion: "Motion as stop motion: small held steps with a slight stutter, tabletop scale; no smooth digital motion, whip pans or continuous spins.",
    flatCamera: false,
    staging: `The film is clay stop motion on a tabletop set: ${NO_LENS}; keep camera moves slow and simple.`,
    avoid: ["smooth digital motion", "photographic skin"],
    checks: "This take is clay stop motion: finger and tool marks, sculpted hair and a slight stutter in the motion are the style, not faults. Judge it against the style and the references.",
  },
};

for (const id of Object.keys(STYLED)) if (!STYLE_PACKS.some((pack) => pack.id === id)) throw new Error(`Style profile for an unknown pack: ${id}`);

/** Whether the photoreal words go with a take: the switch is on and the style allows them (a drawn style never does). */
export function photorealWithStyle(photoreal: boolean | null | undefined, stylePackId: string | null | undefined): boolean {
  return photoreal === true && styleProfile(stylePackId).photoreal;
}

/** The record a film's style pack calls for. No pack, Realistic and a person's own pack are live action, as before. */
export function styleProfile(stylePackId: string | null | undefined): StyleProfile {
  const row = stylePackId ? STYLED[stylePackId] : undefined;
  return row ? { id: stylePackId!, photoreal: false, lensLooks: false, realFaces: false, ...row } : LIVE;
}

/** The flat move that stands in for a move through depth, by camera pick. A pick not listed is already flat. */
const FLAT_MOVE: Record<string, string> = { "orbit-left": "pan-left", "orbit-right": "pan-right", "crane-up": "tilt-up", "crane-down": "static", "dolly-zoom": "push-in", handheld: "static", "handheld-subtle": "static", "phone-vertical": "static" };

/**
 * The camera pick a film in this style is made with: in a flat style a move through depth becomes the nearest flat one
 * (an orbit a pan, a crane up a tilt up, a dolly zoom a push in, handheld a held frame), so its words never reach the
 * video model. Every other style, and every pick that is already flat, is unchanged.
 */
export function styleCamera(stylePackId: string | null | undefined, presetId: string | null | undefined): string | null {
  const id = presetId ?? null;
  return id && styleProfile(stylePackId).flatCamera ? FLAT_MOVE[id] ?? id : id;
}
