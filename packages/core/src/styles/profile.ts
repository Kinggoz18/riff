import { MOTION_LINE } from "../harness/profiles/index.js";
import { OTHERS_ALIVE } from "../planner/as-if-there.js";
import { BEAT_SEC } from "../planner/beats.js";
import type { GenreCraft } from "../planner/genres.js";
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
  /**
   * Told to the planner: how this kind of film moves, what it does well, what to plan around, and how to describe its shots.
   * Empty for live action.
   */
  staging: string;
  /** Seconds a viewer needs to read one action in this kind of film: how long a shot with several actions is planned. */
  beatSec: number;
  /**
   * New drawings, poses or paintings a second. At 24 every frame is new. Below it, a finished clip whose camera is still is held
   * at this pace (`heldDrawings`), unless the model already drew it that way: most draw a new picture for every frame.
   */
  drawings: number;
  /** The camera picks that suit this kind, which are the ones the planner is offered. Null offers every pick. */
  cameras: readonly string[] | null;
  /** A leap, a flip or a fall comes out as itself in this kind. In footage a video model warps it, so it is planned smaller. */
  bigMoves: boolean;
  /**
   * A face in close-up is drawn acting here (a clear change of expression, a tear, a wide eye), so close-ups may follow each
   * other and may be asked for. In footage small facial moves come out wrong and a row of faces reads as portraits.
   */
  drawnFaces: boolean;
  /** What fights this style, added to the avoid list. */
  avoid: readonly string[];
  /** Told to the check: what is the style here and so not a fault. Empty for live action. */
  checks: string;
  /**
   * How a shot cut between angles is seen in this style, in every kind of film but a fast one (`inAction`): what one angle is and
   * what the camera may do in it, about how long one lasts at the least, how they last beside each other where the kind would cut
   * faster than that, and that camera as an example of how to write it. `view` is the same for a kind that never cuts inside a clip.
   * Absent: as footage is.
   */
  inAngles?: { rule: string; view: string; leastSec: number; lengths: string; like: readonly string[] };
  /** How far a good clip moves beside footage, by the free measure: a held drawing that hardly stirs is not a stuck clip. */
  stirs: number;
  /**
   * How the same style moves in a fight, a chase or sport, where that is not how it moves in a talk: `film` says which of them it
   * is (`GenreCraft.fast`). A style that has none here moves the one way it knows.
   */
  inAction?: (film: FastFilm) => Partial<Pick<StyleProfile, "clipMotion" | "staging" | "flatCamera" | "cameras" | "drawings" | "avoid" | "checks">>;
}
type FastFilm = NonNullable<GenreCraft["fast"]>;
/** Said in two styles of a fight and a chase alike; any other kind is called what it is. */
const fightOrChase = (film: FastFilm) => (film.is === "a fight" ? "a fight or a chase" : film.is);

const LIVE: StyleProfile = { id: "live", medium: "live", photoreal: true, lensLooks: true, realFaces: true, layoutMotion: MOTION_LINE, clipMotion: "", flatCamera: false, staging: "", beatSec: BEAT_SEC, drawings: 24, cameras: null, bigMoves: false, drawnFaces: false, avoid: [], checks: "", stirs: 1 };

const FLAT_CAMERA = "the camera only holds, pans, tilts or pushes in on the flat artwork: no orbit, crane, fly-through, dolly zoom or handheld shake";
const NO_LENS = "describe staging, poses and camera moves in plain animation terms, with no lens sizes in mm, film stock, grain or camera brands";
/** A drawn fight's camera goes where the fight does: every angle is a drawing of its own, so nothing asks for a 3D scene. */
const FREE_CAMERA = { flatCamera: false, cameras: null, drawings: 24 } as const;
/** What a held drawing is to the check: the way the style moves, never a stuck clip. */
const HELD = "A pose that holds still while only hair, cloth or a mouth moves, and visible steps from one drawing to the next, are how it is animated, not a frozen or broken take.";

/** One angle of a film drawn on flat artwork: the cut does what the camera cannot. */
const DRAWN_ANGLES = {
  rule: "Each angle is a drawing of its own, from its own side. On it the camera holds, pans, tilts or pushes in, and nothing else: where footage would circle or travel through the place, cut to the next drawing. A pose may be held for a second or two while hair, cloth, water or a mouth goes on moving in it.",
  view: "It is one drawing from its start to its end: the camera holds, pans, tilts or pushes in on it, and nothing else. A pose may be held for a second or two while hair, cloth, water or a mouth goes on moving in it.",
  leastSec: 0, lengths: "", like: ["panning right along with them", "held still", "pushing in slowly", "held still, from the other side", "panning left to what comes next"],
} as const;

/** How a scene is seen in paint, which holds together from any side: the camera may go through the place with whoever it is about. */
const PAINTED_ANGLES = {
  rule: "Each angle is a painting that moves, from its own side. The camera may travel in it: along with somebody, up over them, in towards them, or on with them into the next place. Cut on a move that goes on in the next.",
  view: "It is one moving painting from its start to its end. The camera may travel in it: along with somebody, up over them, in towards them, or on with them into the next place.",
  leastSec: 0, lengths: "", like: ["travelling right along with them", "held still", "coming in close", "held still, from the other side", "rising to see where they are going"],
} as const;

/** Picks that keep to the surface of flat artwork. */
const FLAT = ["static", "push-in", "pull-out", "pan-left", "pan-right", "tilt-up", "top-down"] as const;

/**
 * The record for each built-in drawn or rendered pack. Words follow what each style is made of, not a model's name. The
 * drawings a second are the practice of each craft: television anime holds a drawing for two or three frames of 24, clay is
 * posed about twelve times a second, and a sprite plays at eight to twelve.
 */
const STYLED: Record<string, Omit<StyleProfile, "id" | "photoreal" | "lensLooks" | "realFaces">> = {
  cel: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the drawn style: clear poses and silhouettes, moves that read at a glance, held poses between actions, steady framing; no live-action shake or lens blur.",
    clipMotion: "Hand-drawn 2D cel animation, about twelve drawings a second over a still painted background. Characters hold a clear key pose, then snap to the next with a smear frame; in a hold only hair, cloth or the mouth moves. Flat colour and ink line stay the same from frame to frame. No smooth 3D in-between motion, no parallax, depth blur or volumetric light. The camera only holds, pans, tilts or pushes in on the artwork.",
    flatCamera: true, cameras: FLAT, beatSec: 1.5, drawings: 12, bigMoves: true, drawnFaces: true,
    staging: `The film is drawn cel animation: about twelve drawings a second over still painted backgrounds. It moves in strong poses: a wind-up, a fast smear, the hit, then a held pose while only hair, cloth or a mouth moves. Give a shot one clear change of pose, cut on the hit, and make the first and last pose of each shot easy to read as a silhouette. It is good at leaps, clashes, impacts, speed lines, big reactions and a face in close-up. It is poor at slow turns of a head or body, long walks seen in full, and crowds that all move, so cut around those. In all of it, ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "plastic 3D render", "heavy gradients", "soft airbrushed shading", "3D camera moves", "motion blur"],
    inAction: (film) => ({
      ...FREE_CAMERA,
      staging: `The film is hand-drawn 2D anime, and it is ${film.is}: extreme poses hit at full speed, smears, speed lines, after-images, flying debris and dust, and a black-and-white impact frame on ${film.peak} of a shot. In all of it, ${NO_LENS}.`,
      clipMotion: `Hand-drawn 2D anime action: bodies snap from one extreme pose to the next through smears, speed lines, after-images and flying debris, and never stop to pose. Clean ink lines and flat cel colour stay the same in every angle. The camera whips, races, circles and shakes ${film.with}. No look of a 3D render.`,
      avoid: ["photographic skin", "plastic 3D render", "soft airbrushed shading", "slow motion", "standing still"],
      checks: "This take is drawn: thin even outlines, flat colour, a few clear shadow shapes, and visible steps from one drawing to the next are the style, not faults. Judge it against the style and the references, not against a photograph.",
    }),
    inAngles: DRAWN_ANGLES, stirs: 0.5,
    checks: `This take is drawn: thin even outlines, flat colour and a few clear shadow shapes are the style, not faults. ${HELD} Judge it against the style and the references, not against a photograph.`,
  },
  // Cel is anime as it was painted by hand on film. This is anime as it is made now: drawn the same way, then lit and put together
  // on a computer, so figures step while light, weather and the camera run smoothly, and no finished clip has its frames held.
  anime: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the anime style: clear poses and silhouettes, moves that read at a glance, held poses between actions, steady framing; no live-action shake or lens blur.",
    clipMotion: "Modern 2D anime: characters are drawn, about twelve drawings a second, over detailed painted backgrounds, while light, weather and the camera move smoothly. Characters hold a clear key pose, then snap to the next with a smear frame; in a hold hair, cloth, eyes and light keep moving. Crisp line art and two-tone shading stay the same from frame to frame. No smooth 3D in-between motion, no depth blur, no look of a 3D render. The camera only holds, pans, tilts or pushes in on the artwork, and in a pan the layers of the background slide gently past each other.",
    flatCamera: true, cameras: FLAT, beatSec: 1.5, drawings: 24, bigMoves: true, drawnFaces: true,
    staging: `The film is modern anime: crisp line art, two-tone shading and soft glowing light over detailed painted backgrounds. It moves in strong poses: a wind-up, a fast smear, the hit, then a held pose while hair, cloth, eyes and light keep moving. Give a shot one clear change of pose, and make the first and last pose of each shot easy to read as a silhouette. Let the light tell the time and the mood: a low sun through a window, a rim of light on hair, rain on glass, a wide sky. It is good at leaps, clashes, impacts, big reactions, a face in close-up, and a quiet picture of a place before or after them. It is poor at slow turns of a head or body, long walks seen in full, and crowds where everyone does something different. In all of it, ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "plastic 3D render", "film grain", "rough hand-painted texture", "3D camera moves"],
    inAction: (film) => ({
      ...FREE_CAMERA,
      staging: `The film is modern anime, and it is ${film.is}: extreme poses hit at full speed, smears, speed lines, after-images, trails and flares of light, flying debris and dust, and a black-and-white impact frame on ${film.peak} of a shot. In all of it, ${NO_LENS}.`,
      clipMotion: `Modern 2D anime action: bodies snap from one extreme pose to the next through smears, speed lines, after-images and flying debris, and never stop to pose. Crisp line art, two-tone shading and glowing light stay the same in every angle. The camera whips, races, circles and shakes ${film.with}. No look of a 3D render.`,
      avoid: ["photographic skin", "plastic 3D render", "film grain", "slow motion", "standing still"],
      checks: "This take is modern anime: crisp outlines, two-tone shading, glow and light trails, and visible steps from one drawing to the next are the style, not faults. Judge it against the style and the references, not against a photograph.",
    }),
    inAngles: { ...DRAWN_ANGLES, rule: "Each angle is a drawing of its own, from its own side. On it the camera holds, pans, tilts or pushes in, and nothing else: where footage would circle or travel through the place, cut to the next drawing. A pose may be held for a second or two while hair, cloth, eyes and light go on moving in it. A quiet picture of the place (a sky, a street lamp coming on, rain on glass) may stand for a breath in an angle of its own.", view: DRAWN_ANGLES.view.replace("hair, cloth, water or a mouth goes on moving", "hair, cloth, eyes and light go on moving") }, stirs: 0.5,
    checks: `This take is modern anime: crisp outlines, two-tone shading, soft gradients and glowing light are the style, not faults. ${HELD} Judge it against the style and the references, not against a photograph.`,
  },
  comic: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the comic style: bold poses and silhouettes, moves that read at a glance, held poses between actions; no live-action shake or lens blur.",
    clipMotion: "Hand-drawn 2D comic art in motion: bold poses held like printed panels, with a hard snap from one pose to the next and almost nothing in between. Ink shapes and flat colour stay the same from frame to frame. No smooth 3D in-between motion, no parallax or depth blur, no lettering or speech balloons. The camera only holds, pans, tilts or pushes in on the artwork.",
    flatCamera: true, cameras: FLAT, beatSec: 1.5, drawings: 12, bigMoves: true, drawnFaces: true,
    staging: `The film is a printed comic that moves: bold poses held like panels, with a hard snap from one to the next. Plan each shot as one panel, its action caught at the peak, and cut from panel to panel often. It is good at strong angles, big shapes, silhouettes, impact bursts and a face in close-up. It is poor at long flowing movement and small acting. No lettering, sound words or speech balloons in the picture. In all of it, ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "plastic 3D render", "3D camera moves", "motion blur", "speech balloons"],
    inAction: (film) => ({
      ...FREE_CAMERA,
      staging: `The film is a printed comic at full tilt, and it is ${film.is}: bold angles, silhouettes, bodies caught at the peak of a move and snapped to the next, speed lines and impact bursts. No lettering, sound words or speech balloons in the picture. In all of it, ${NO_LENS}.`,
      clipMotion: `Hand-drawn 2D comic art in ${film.is}: bold poses snapped from one to the next through speed lines and impact bursts, and nobody stops to pose. Ink shapes and flat colour stay the same in every angle. The camera whips, races and shakes ${film.with}. No lettering or speech balloons.`,
      avoid: ["photographic skin", "plastic 3D render", "slow motion", "standing still", "speech balloons"],
      checks: "This take is drawn as a comic: bold ink shapes, flat colour, and visible steps from one drawing to the next are the style, not faults. Judge it against the style and the references, not against a photograph.",
    }),
    inAngles: DRAWN_ANGLES, stirs: 0.5,
    checks: `This take is drawn as a comic: bold ink shapes and flat colour are the style, not faults. ${HELD} Judge it against the style and the references, not against a photograph.`,
  },
  caricature: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it in the caricature style: big clear poses, exaggerated but readable moves, held poses between actions; no live-action shake or lens blur.",
    clipMotion: "Hand-drawn 2D cartoon caricature, about twelve drawings a second: a big wind-up, a fast exaggerated move that overshoots, then a held pose. Shapes stretch and squash but keep each character's features. No smooth 3D in-between motion, no parallax or depth blur. The camera only holds, pans, tilts or pushes in on the artwork.",
    flatCamera: true, cameras: FLAT, beatSec: 1.5, drawings: 12, bigMoves: true, drawnFaces: true,
    staging: `The film is a broad cartoon caricature, and the joke is in the pose: a big wind-up, a fast move that overshoots, then a held take the audience can enjoy. Give a shot one gag, landing at its end, in a frame wide enough to see all of it. It is good at double takes, falls, squash and stretch, and a face that fills the frame. It is poor at subtle, natural behaviour. In all of it, ${NO_LENS}; ${FLAT_CAMERA}.`,
    avoid: ["photographic skin", "3D camera moves"],
    inAction: (film) => ({
      ...FREE_CAMERA,
      staging: `The film is a broad cartoon caricature, and it is ${fightOrChase(film)}: big wind-ups, moves that overshoot, bodies that stretch and squash, and every hit bigger than the last. In all of it, ${NO_LENS}.`,
      clipMotion: "Hand-drawn 2D cartoon action: a big wind-up, a fast move that overshoots, a hit that squashes, and straight into the next. Shapes stretch but keep each character's features. The camera whips and races with them. No look of a 3D render.",
      avoid: ["photographic skin", "slow motion", "standing still"],
      checks: "This take is a caricature: exaggerated features, clean shapes, stretch and squash, and visible steps from one drawing to the next are the style, not faults. Judge likeness by the features the references stress, not against a photograph.",
    }),
    inAngles: DRAWN_ANGLES, stirs: 0.5,
    checks: `This take is a caricature: exaggerated features and clean shapes are the style, not faults. ${HELD} Judge likeness by the features the references stress, not against a photograph.`,
  },
  // Paint is what these two are made of, not how they move: a film of either is as alive as any other, at every frame the model draws.
  watercolor: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as a watercolour that has come to life: full, natural movement with weight; washes stay soft; no photographic look or lens blur.",
    clipMotion: "A watercolour painting that has come to life: people, animals, water, dust and leaves move fully, with weight, at the speed of what happens, and never stop to pose. Wet washes and loose brush marks go with the movement, while faces, colours and the grain of the paper stay the same. The camera goes where the story goes. No look of a photograph or a 3D render.",
    ...FREE_CAMERA, beatSec: 1.5, bigMoves: true, drawnFaces: true,
    staging: `The film is painted in watercolour, and it is alive in every frame: people and animals run, turn, reach and react with weight, and water, dust, leaves and light answer them. It is good at leaps and runs, open air, weather, changing light, animals, big clear shapes against pale paper, and a camera that travels with somebody from one place into the next. It is poor at small print and at tiny faces far away, so a face that matters is near. In all of it, ${NO_LENS}.`,
    avoid: ["photographic skin", "hard digital edges", "plastic 3D render"],
    inAction: (film) => ({
      staging: `The film is painted in watercolour, and it is ${film.is}: big clear shapes, washes torn open by speed, and splashes of colour that fly the way everything is going. ${film.bodies.feature} Water, dust and torn cloth burst off ${film.peak} of a shot, and one frame of it may be nothing but colour on wet paper. Everybody is known by their shape and one strong colour. In all of it, ${NO_LENS}.`,
      clipMotion: `A watercolour film at full speed, every frame of it a painting: ${film.bodies.clip} Washes are dragged the way things go, and dust, light and debris are splashes that fly. Faces, clothes and colours stay the same in every angle. The camera whips, races, circles and shakes ${film.with}. No look of a photograph or a 3D render.`,
      avoid: ["photographic skin", "hard digital edges", "slow motion", "standing still"],
    }),
    inAngles: PAINTED_ANGLES, stirs: 0.6,
    checks: "This take is painted in watercolour: soft edges, bleeding washes, paper texture, and brush marks that shift and smear with the movement are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  painterly: {
    medium: "drawn",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as an oil painting that has come to life: full, natural movement with weight; brush strokes stay visible; no photographic look or lens blur.",
    clipMotion: "An oil painting that has come to life: people, animals, water, smoke and cloth move fully, with weight, at the speed of what happens, and never stop to pose. Brush strokes are dragged the way things move, while faces, colours and the painted light stay the same. The camera goes where the story goes. No look of a photograph or a 3D render.",
    ...FREE_CAMERA, beatSec: 1.5, bigMoves: true, drawnFaces: true,
    staging: `The film is painted in oils, and it is alive in every frame: strong light against deep shadow, large clear shapes, and brush strokes dragged the way everything is going. People and animals move fully, with weight, and the camera may travel with them from one place into the next. It is good at leaps and falls, light that changes, weather, a crowd seen as one mass, and a face near and lit from one side. It is poor at small print and at tiny faces far away. In all of it, ${NO_LENS}.`,
    avoid: ["photographic skin", "plastic 3D render"],
    inAction: (film) => ({
      staging: `The film is painted in thick oils, and it is ${film.is}: strong light against deep shadow, big clear shapes, and brush strokes dragged the way everything is going. ${film.bodies.feature} Broad strokes of dust, sparks and torn cloth fly off ${film.peak} of a shot, and one frame of it may be nothing but paint. Everybody is known by their shape and one strong colour. In all of it, ${NO_LENS}.`,
      clipMotion: `A painted film at full speed, every frame of it an oil painting: ${film.bodies.clip} Brush strokes are dragged the way things go, and dust, light and debris are thick strokes that fly. Faces, clothes and colours stay the same in every angle. The camera whips, races, circles and shakes ${film.with}. No look of a photograph or a 3D render.`,
      avoid: ["photographic skin", "plastic 3D render", "slow motion", "standing still"],
    }),
    inAngles: PAINTED_ANGLES, stirs: 0.6,
    checks: "This take is painted: visible brush strokes, strokes that shift, smear and drag with the movement, and painted light are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  pixel: {
    medium: "flat",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as pixel art: clear moves and silhouette changes, a fixed frame or a simple pan; no orbit, fly-through, depth blur or realistic weight.",
    clipMotion: "Pixel art animation on a fixed pixel grid, about ten frames a second: each action is a few clear frames, figures step from one silhouette to the next, and small idle loops keep a held shot alive. Every pixel stays the same size throughout. A fixed frame or a flat sideways scroll only: no zoom, push in, orbit, fly-through, rotation or depth blur.",
    // Moving closer makes the pixels themselves grow, and the picture stops being pixel art.
    flatCamera: true, cameras: ["static", "pan-left", "pan-right", "tilt-up", "top-down"], beatSec: 1.5, drawings: 10, bigMoves: true, drawnFaces: false,
    staging: `The film is pixel art, animated like a game sprite: a few frames for each action, about ten a second, on a fixed pixel grid. Plan side-on or slightly raised views with whole figures read by their outline. It is good at jumps and falls, simple cause and effect, weather, and small loops (a bob, a blink, a flickering lamp) that keep a held shot alive. People enter and leave from the sides, and depth comes from overlap and size. It is poor at faces in close-up, fine gestures and anything that turns in space. In all of it, ${NO_LENS}; the camera holds still or scrolls sideways, and never moves closer, because the pixels would change size: cut to a nearer view instead.`,
    avoid: ["depth of field blur", "smooth gradients", "photographic skin"],
    inAngles: { rule: "Each angle is a screen of its own, side-on or a little raised. The camera holds or scrolls sideways. To see something nearer, cut to a bigger drawing of it: never move closer in.", view: "It is one screen from its start to its end, side-on or a little raised. The camera holds or scrolls sideways, and never moves closer in.", leastSec: 1.8, lengths: "Most screens last about two seconds; a jump, a flash or a blink takes one. Count them: a shot of eight seconds holds about four.", like: ["scrolling right along with them", "held still, side-on", "held still, a bigger drawing of it", "held still, a little raised"] }, stirs: 0.3,
    checks: `This take is pixel art: chunky pixels, a limited palette and no real shading or depth blur are the style, not faults. ${HELD} Judge it against the style and the references.`,
  },
  "realistic-3d": {
    medium: "render",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as a 3D render: smooth moves with believable weight, clean silhouettes, a camera that follows a real path through the space.",
    clipMotion: "3D animated film motion: smooth, with believable weight. Bodies prepare, move and settle, feet hold the ground, and hair and cloth follow a moment later. The camera follows one clear path through the space. No floating, sliding or idle swaying.",
    flatCamera: false, cameras: null, beatSec: 1.5, drawings: 24, bigMoves: true, drawnFaces: true,
    staging: "The film is a 3D animated feature: full, smooth movement with weight. A body prepares, moves and settles, and hair and cloth follow a moment later. It is good at appealing characters, expressive faces, atmosphere and a camera that travels through the space for a reason. It looks wrong when people float, slide or stand idle, so give everyone in frame something to do. Describe staging and camera moves as moves through a real space, with no film stock, grain or camera brands.",
    avoid: ["photographic skin pores", "waxy shine"],
    inAction: (film) => ({
      staging: `The film is a 3D animated feature, and it is ${fightOrChase(film)}: full-speed movement with real weight. ${film.bodies.feature} The camera races through the space with them. No film stock, grain or camera brands.`,
      clipMotion: `3D animated action at full speed, with weight: ${film.bodies.clip} The camera races, swings and shakes with them. No floating, nobody standing idle.`,
      avoid: ["photographic skin pores", "waxy shine", "slow motion", "standing still"],
    }),
    stirs: 1,
    checks: "This take is a 3D render: clean modelled surfaces and studio light are the style, not faults. Judge it against the style and the references, not against a photograph.",
  },
  clay: {
    medium: "clay",
    layoutMotion: "Performance: the figures mark only where and when each character moves, not how. Animate it as stop motion: moves in small held steps with a slight stutter, tabletop scale; no smooth digital motion, whip pans or continuous spins.",
    clipMotion: "Clay stop motion on a tabletop set, about twelve poses a second: figures move in small steps with a slight stutter, hold completely still between actions, and have real weight. Thumb marks shift a little from pose to pose. The camera is locked or slides slowly. No smooth digital motion, motion blur, whip pans or continuous spins.",
    flatCamera: false, cameras: FLAT, beatSec: 2, drawings: 12, bigMoves: false, drawnFaces: true,
    staging: `The film is clay stop motion on a tabletop set: about twelve poses a second, so moves go in small steps with a slight stutter and a hold is completely still. Everything is hand-sized and built. Plan simple, deliberate actions with real weight (pick up, turn, push, squash, look) and let a figure stop before it does the next thing. It is good at faces that change expression in one step, props, and jokes told by a pause. It is poor at fast flowing movement, flips, splashing water, smoke, loose hair and big crowds. In all of it, ${NO_LENS}; the camera is locked, or slides or pushes in slowly.`,
    avoid: ["smooth digital motion", "photographic skin"],
    // Clay takes its time until something is at stake: then every pose is thrown further than the last, and the camera is moved with it.
    inAction: (film) => ({
      ...FREE_CAMERA,
      staging: `The film is clay stop motion made for the cinema, and it is ${film.is}: built sets, hard light and real weight, about twelve poses a second, each thrown further than the last. ${film.bodies.feature} Clay shows what is done to it: it dents, squashes, stretches and comes off in lumps. Dust is cotton wool and sparks are scraps of foil, and ${film.peak} of a shot may be one smear of stretched clay. Everybody is known by their shape and one strong colour. In all of it, ${NO_LENS}.`,
      clipMotion: `Cinema clay stop motion at full speed, about twelve poses a second, each thrown further than the last: ${film.bodies.clip} Clay dents, squashes and stretches where it is hit, lumps and dust fly in steps, and thumb marks shift from pose to pose. Faces, clothes and colours stay the same in every angle. The camera whips, races, circles and shakes ${film.with}. No smooth digital motion, no look of a photograph.`,
      avoid: ["smooth digital motion", "photographic skin", "slow motion", "standing still"],
      checks: "This take is clay stop motion: finger and tool marks, sculpted hair, movement in steps, and clay that dents, stretches, smears or comes off in lumps are the style, not faults. Judge it against the style and the references.",
    }),
    inAngles: { rule: "Each angle is a set-up of its own on the table top, with the camera locked, or sliding or pushing in slowly. One thing is done in it, in small steps, and the cut comes once it is done.", view: "It is one set-up on the table top from its start to its end, with the camera locked, or sliding or pushing in slowly. One thing is done in it, in small steps.", leastSec: 2.2, lengths: "One thing done, in its small steps, takes two or three seconds; a click, a look or a drop takes one. Count them: a shot of eight seconds holds three or four.", like: ["locked, level with their hands", "sliding left slowly", "locked, from the other side", "pushing in slowly"] }, stirs: 0.4,
    checks: "This take is clay stop motion: finger and tool marks, sculpted hair, a slight stutter in the motion and figures that hold completely still between moves are the style, not faults. Judge it against the style and the references.",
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

/** A writer who wants a moment slowed says so, and is given it. */
/** The words send the camera somewhere. Coming a step nearer, or in on something, is what a quiet one does. */
const CAMERA_TRAVELS = /\bthe camera (?:(?:then|now|slowly|quickly) )?(?:goes|slides|circles|orbits|travels|tracks|follows|backs|sinks|rises|drops|turns|swings|pulls|draws|runs|flies|glides|sweeps|moves)\b/i;
const ASKS_SLOW = /\bslow(?:ed)?[- ]?mo(?:tion)?\b/i;
/**
 * The same record for a kind of film with a way of its own (`GenreCraft`), null being any other. Footage has no motion of its own
 * and is told how that kind moves. A drawn or modelled style says itself how it moves in a fight, a chase or sport, and is told
 * the rest beside its own words, less what only a frame held in a hand can do. Nothing is slowed in a kind that is made at full speed unless the shot's own `words` ask for it.
 *
 * `others` is whether anybody is in it besides the cast. Footage, and a render that moves as smoothly, is told that they are alive
 * too, or a video model paints them on to the windows of the bus. A drawn style that keeps its backgrounds still says so itself.
 */
export function styleInAction(stylePackId: string | null | undefined, craft: Pick<GenreCraft, "fast" | "motion" | "motionAlone" | "motionTravelling" | "avoid" | "fullSpeed" | "styled"> | null, words = "", nobody = false, others = false): StyleProfile {
  const style = styleProfile(stylePackId);
  if (!craft) return style;
  const alone = nobody ? craft.motionAlone : undefined;
  // A camera told to hold in a shot whose own words send it round somebody was told two things at once.
  const motion = craft.motionTravelling && CAMERA_TRAVELS.test(words) ? craft.motionTravelling : craft.motion;
  const its: StyleProfile = style.medium === "live" ? { ...style, clipMotion: alone ?? motion, avoid: [...style.avoid, ...craft.avoid] }
    : craft.fast ? { ...style, ...style.inAction?.(craft.fast) } : { ...style, clipMotion: `${style.clipMotion} ${alone ?? (style.inAngles && craft.styled ? craft.styled.motion : motion)}`.trim() };
  const moved = others && !alone && (style.medium === "live" || style.medium === "render") ? { ...its, clipMotion: `${its.clipMotion} ${OTHERS_ALIVE}`.trim() } : its;
  if (!craft.fullSpeed) return moved;
  return ASKS_SLOW.test(words) ? { ...moved, avoid: moved.avoid.filter((term) => term !== "slow motion") } : { ...moved, clipMotion: moved.clipMotion && `${moved.clipMotion} No slow motion.` };
}

/**
 * Whether a style can carry a fight, a chase or sport at its own pace: live action, and a style that has a way of its own for one.
 * One that is good only at slow, small movement, or that is seen from one fixed side, stages it as it stages everything.
 */
export function takesFastAction(stylePackId: string | null | undefined): boolean {
  const { medium, inAction } = styleProfile(stylePackId);
  return medium === "live" || inAction !== undefined;
}

/**
 * How many new pictures a second a finished clip is held at, or null when it stays as the model made it: live action, a render,
 * and any shot whose camera moves or may move. In drawn and clay film the figures step while the camera glides, and holding
 * the frames of a pan would make the whole picture stutter.
 */
export function heldDrawings(stylePackId: string | null | undefined, cameraPresetId: string | null | undefined): number | null {
  const { drawings } = styleProfile(stylePackId);
  return drawings < LIVE.drawings && cameraPresetId === "static" ? drawings : null;
}

const STANDS_STILL = /\b(?:still|locked|static|fixed|holds?|held|holding)\b/i;
/** Anything a camera is said to be doing, or to do next. What it looks at while it stands there is not that. */
const MOVES = /\b(?:pan|tilt|push|pull|drift|slid|scroll|track|follow|whip|rac|circl|swing|swung|glid|eas|creep|ris|sink|fall|mov|zoom|travel|rid|tip|com|go|back|run|round|nearer|shak|bounc|sway)(?:s|es|ed|ing|e|ning|ping)?\b|\b(?:then|until|into)\b|\b(?!(?:look|stand|hold|fac|hang|sitt|ly|fram|ceil|rail|open|build|paint|draw|morn|even|land|dur|str|(?:some|any|every|no)th)ing\b)\p{L}{3,}ing\b/iu;
/** Whether words for a camera leave it standing where it is. */
export const standsStill = (camera: string): boolean => STANDS_STILL.test(camera) && !MOVES.test(camera);
/** How near a cut a held stretch may come: a model cuts within a tenth of a second of the time it is given. */
const CUT_ROOM_SEC = 0.1;

/**
 * The same for a clip told angle by angle: how many new pictures a second, and the stretches of it, in seconds, whose camera is said
 * to stand still. An angle whose camera moves, or whose camera nobody describes, is left as the model made it, as a whole clip
 * is; and so is a kind that a style has a way of its own to be fast in. Null where nothing is held.
 */
export function heldAngles(stylePackId: string | null | undefined, angles: ReadonlyArray<{ sec: number; camera?: string }>, madeSec: number, fast = false): { perSecond: number; spans: Array<[from: number, to: number]> } | null {
  const { drawings } = styleProfile(stylePackId), told = angles.reduce((sum, angle) => sum + angle.sec, 0);
  if (fast || drawings >= LIVE.drawings || told <= 0) return null;
  let at = 0;
  const spans = angles.flatMap(({ sec, camera = "" }, i): Array<[number, number]> => {
    const from = (at * madeSec) / told, to = ((at += sec) * madeSec) / told;
    // Nothing is cut before the first of them or after the last.
    return standsStill(camera) && to - from > CUT_ROOM_SEC * 4 ? [[i ? from + CUT_ROOM_SEC : 0, i < angles.length - 1 ? to - CUT_ROOM_SEC : madeSec]] : [];
  });
  return spans.length ? { perSecond: drawings, spans } : null;
}

/** What stands in for a camera pick a style cannot take: the nearest move that stays on the picture's surface. */
const NEAREST_MOVE: Record<string, string> = { "orbit-left": "pan-left", "orbit-right": "pan-right", "crane-up": "tilt-up", "crane-down": "static", "dolly-zoom": "push-in", handheld: "static", "handheld-subtle": "static", "phone-vertical": "static" };

/**
 * The camera pick a film in this style is made with. On flat artwork a pick the artwork cannot take becomes the nearest one it
 * can (an orbit a pan, a crane up a tilt up, a dolly zoom a push in, handheld a held frame; in pixel art a push in is a held
 * frame too), so its words never reach the video model. Everywhere else a person's pick stands.
 */
export function styleCamera(stylePackId: string | null | undefined, presetId: string | null | undefined): string | null {
  const id = presetId ?? null;
  const { cameras, flatCamera } = styleProfile(stylePackId);
  if (!id || !flatCamera || !cameras || cameras.includes(id)) return id;
  const near = NEAREST_MOVE[id];
  return near && cameras.includes(near) ? near : "static";
}

/** The camera picks the planner is offered for a film in this style, from the ones the app has. */
export function styleCameras(stylePackId: string | null | undefined, ids: readonly string[]): string[] {
  const { cameras } = styleProfile(stylePackId);
  return cameras ? ids.filter((id) => cameras.includes(id)) : [...ids];
}
