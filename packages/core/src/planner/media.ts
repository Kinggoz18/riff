import { STILL_DEFAULT_MS } from "../editor/sequence.js";
import type { AspectRatio } from "../types.js";

/**
 * What a person brings to start a film from, as a fact of the plan's source: nothing, one picture, several pictures, one clip,
 * several clips, or clips and pictures together. The kinds of film offered, and how they use what was brought, follow it.
 */
export type MediaMix = "none" | "picture" | "pictures" | "clip" | "clips" | "clips-and-pictures";
export const MEDIA_MIXES: readonly MediaMix[] = ["none", "picture", "pictures", "clip", "clips", "clips-and-pictures"];

/** How many pictures and clips were brought. */
export type BroughtMedia = { pictures: number; clips: number };

export function mediaMix(brought: BroughtMedia): MediaMix {
  const pictures = Math.max(0, Math.floor(brought.pictures)), clips = Math.max(0, Math.floor(brought.clips));
  if (clips && pictures) return "clips-and-pictures";
  if (clips) return clips === 1 ? "clip" : "clips";
  if (pictures) return pictures === 1 ? "picture" : "pictures";
  return "none";
}

/**
 * What a brought picture becomes in a film of this kind:
 * - `start`: the first picture is the first frame of the film's first shot, moved as it is, so no picture is made for that
 *   shot; every brought picture also goes into the plan, so the later shots keep its look
 * - `product`: the first picture is the product the film sells, kept as pictured; any others go into the plan with it
 * - `cast`: the pictures go into the plan, so who and what is in them keep their look in every shot that shows them
 * - `hold`: each picture holds on screen in the edit, between the clips, for the time a photo holds
 */
export type PictureUse = "start" | "product" | "cast" | "hold";
/** What a brought clip becomes: `cut-in`, one of the film's own shots, cut in the order it was brought. */
export type ClipUse = "cut-in";

/** A kind of film's own setting for what it is started from. */
export type FormatMedia = {
  /**
   * The combinations of brought media this kind suits, each with its place in the list it is offered in: 1 comes first. A
   * combination left out is one this kind cannot use, so it is not offered for it.
   */
  suits: Readonly<Partial<Record<MediaMix, number>>>;
  pictures: PictureUse | null;
  clips: ClipUse | null;
};

/** A plan started from a brief with no kind chosen: the pictures brought with it go into the plan. */
export const BRIEF_MEDIA: FormatMedia = { suits: { none: 1, picture: 1, pictures: 1 }, pictures: "cast", clips: null };

/**
 * The brought pictures the plan's shots start from as they are, in order: the first one, where the kind starts from a
 * picture, else none. The first shot that takes a picture starts from it, and no picture is made for that shot.
 */
export function startPictures<T>(media: FormatMedia, pictures: readonly T[]): T[] {
  return media.pictures === "start" ? pictures.slice(0, 1) : [];
}

/** The kinds that suit what was brought, best first; kinds that rank alike keep their own order. */
export function suitedTo<T extends { media: FormatMedia }>(kinds: readonly T[], mix: MediaMix): T[] {
  return kinds.filter(kind => kind.media.suits[mix] !== undefined).sort((a, b) => a.media.suits[mix]! - b.media.suits[mix]!);
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * One line, in the person's words, saying how a kind uses what was brought. Null when nothing was brought, or when the kind
 * does not suit it (it is then not offered).
 */
export function mediaUseLine(media: FormatMedia, brought: BroughtMedia): string | null {
  const mix = mediaMix(brought);
  if (mix === "none" || media.suits[mix] === undefined) return null;
  const { pictures, clips } = brought;
  const hold = `${Math.round(STILL_DEFAULT_MS / 1000)} seconds`;
  if (clips) {
    if (media.clips !== "cut-in") return null;
    if (pictures) return media.pictures === "hold" ? `Your clips and photos go on the Editor’s timeline in the order you added them, and each photo holds for ${hold}.` : null;
    return plural(clips, "Your clip goes on the Editor’s timeline, ready to cut.", "Your clips go on the Editor’s timeline in the order you added them, ready to cut.");
  }
  if (media.pictures === "start") return plural(pictures, "Your photo is the first frame: the first shot moves it just as it is, so no picture is made or paid for that shot.", "Your first photo is the first frame: the first shot moves it just as it is, so no picture is made or paid for that shot. The others go into the plan.");
  if (media.pictures === "product") return plural(pictures, "Your photo is the product, kept as pictured in every shot that shows it.", "Your first photo is the product, kept as pictured in every shot that shows it. The others go into the plan too.");
  if (media.pictures === "cast") return plural(pictures, "Your photo goes into the plan, so who and what is in it keep their look in every shot that shows them.", "Your photos go into the plan, so who and what is in them keep their look in every shot that shows them.");
  if (media.pictures === "hold") return plural(pictures, `Your photo goes on the Editor’s timeline and holds for ${hold}.`, `Your photos go on the Editor’s timeline in the order you added them, and each holds for ${hold}.`);
  return null;
}

/** The film shapes a brought picture or clip suggests: wide, tall or square. */
type FilmShape = Extract<AspectRatio, "16:9" | "9:16" | "1:1">;
/** How far from square a picture must be to read as wide or tall: a 5:4 or 4:5 picture is square enough, a 4:3 one is wide. */
const SQUARE_BAND = 1.25;

function shapeOf(width: number, height: number): FilmShape {
  const ratio = width / height;
  return ratio > SQUARE_BAND ? "16:9" : ratio < 1 / SQUARE_BAND ? "9:16" : "1:1";
}

/**
 * The film's shape from the brought media, where it is clear: every picture and clip is measured and all are wide, all tall
 * or all square. Null when nothing was brought, one could not be measured, or they differ.
 */
export function mediaAspect(shapes: ReadonlyArray<{ width: number | null; height: number | null }>): FilmShape | null {
  if (!shapes.length) return null;
  const found = new Set<FilmShape>();
  for (const { width, height } of shapes) {
    if (!width || !height || width < 0 || height < 0) return null;
    found.add(shapeOf(width, height));
  }
  return found.size === 1 ? [...found][0]! : null;
}
