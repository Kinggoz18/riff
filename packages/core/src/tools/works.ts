/**
 * Works made in Riff that Explore shows. Each catalog entry lists the works that show it off (`examples`, hero first).
 *
 * A work's poster is a 640 px WebP kept in the repository, so Explore always has a picture, offline too. Its clip, when it
 * has one, is a short muted loop: the free app ships it beside the poster and plays it from there, and the online service
 * streams it from the media host (`Deployment.workMedia`). When a clip cannot be loaded the poster stays. The prompt, model, settings and cost are the ones the work was made with.
 */

import type { WorkMedia } from "../deployment.js";
import type { ProviderKind } from "../provider/models.js";

export const WORK_MEDIA_BASE = "https://media.riffstudioai.com/explore/";

/** Where the free app keeps the same clips: its own public folder, beside the posters. */
export const WORK_BUNDLED_BASE = "/explore/";

/** What a work may weigh. Clips are 720p H.264 loops; the test fails on any work outside these. */
export const WORK_BUDGET = { posterBytes: 120_000, posterWidth: 640, clipBytes: 2_000_000, clipSeconds: { min: 3, max: 6 } } as const;

/**
 * How "Try this" opens the tool: its page, and for Create the prompt with the output and the shape, size, length and style
 * pack the work used. Create checks them against the person's model, as it does any form, and nothing runs until they press
 * Let it rip.
 */
export type WorkTry = {
  href: string;
  create?: { output: "video" | "still"; aspectRatio?: string; resolution?: string; durationSec?: number; stylePresetId?: string };
};

export type Work = {
  id: string;
  /** A few words under the picture. */
  title: string;
  /** The catalog entry the work was made with; it is shown only where that entry is. */
  entry: string;
  aspect: `${number}:${number}`;
  /** A path under the web app's public folder. */
  poster: string;
  /** The loop on the media host, with its size and length. A work without one is a still. */
  clip?: { file: string; bytes: number; seconds: number };
  prompt: string;
  /**
   * The model that made it, as the provider and the model id it ran. Screens name it with `modelLabel`, so a deployment that
   * hides provider names shows the model alone. A stand-in has none.
   */
  model?: { provider: ProviderKind; id: string };
  /** Shape, length, size and any look, in the order Create shows them. */
  settings: readonly string[];
  /** What the provider charged, in US dollars. */
  costUsd?: number;
  /** The day it was made, as YYYY-MM-DD. */
  made?: string;
  try: WorkTry;
  /** A stand-in until the real work is made. It has no model, cost or date, and its Model line reads "Test data". */
  test?: true;
};

const still = { output: "still" } as const;
const video = { output: "video" } as const;

/**
 * The works Explore shows, each made in Riff with the model, settings and cost given. A tool without a work of its own yet
 * lists the works that show it best; its own takes its place when it is made.
 */
export const WORKS: readonly Work[] = [
  { id: "the-leap", title: "The leap", entry: "video", aspect: "16:9", poster: "/explore/the-leap.webp", clip: { file: "the-leap.mp4", bytes: 869653, seconds: 5 }, prompt: "Wren sprints along the roof edge and leaps across the gap to the next building. The camera follows from behind as, far below, the whale's tail rises out of the flooded street and slaps the water. Spray, wind, dawn light, one continuous shot.", model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "1080p", "5 s"], costUsd: 1.12, made: "2026-12-07", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "1080p", durationSec: 5 } } },
  { id: "off-the-lighthouse", title: "Off the lighthouse", entry: "style", aspect: "16:9", poster: "/explore/off-the-lighthouse.webp", clip: { file: "off-the-lighthouse.mp4", bytes: 894519, seconds: 5 }, prompt: "Elena launches camera-right from the lighthouse gallery beneath her rust-red sail-wing, leaving the dark tower behind. She looks camera-right toward the distant golden glow while her scarf streams left; moonlit ocean clouds roll below. The camera pans right with her leap.", model: { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" }, settings: ["16:9", "1080p", "5 s", "Cel"], costUsd: 0.99, made: "2026-12-22", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "1080p", durationSec: 5, stylePresetId: "cel" } } },
  { id: "the-landing", title: "The landing", entry: "editor", aspect: "16:9", poster: "/explore/the-landing.webp", clip: { file: "the-landing.mp4", bytes: 859083, seconds: 5 }, prompt: "She lands on the whale's back as it surfaces, rolls, and stands up soaked and laughing as the whale carries her down the flooded street.", model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "1080p", "+5 s"], costUsd: 1.12, made: "2026-12-07", try: { href: "/editor" } },
  { id: "the-empty-jar", title: "The empty jar", entry: "style", aspect: "16:9", poster: "/explore/the-empty-jar.webp", clip: { file: "the-empty-jar.mp4", bytes: 336341, seconds: 4 }, prompt: "Interior, kitchen, day. A clay baker, JUNO, looks into an empty jar.", model: { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" }, settings: ["16:9", "1080p", "4 s", "Clay"], costUsd: 0.8, made: "2026-12-22", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "1080p", durationSec: 4, stylePresetId: "clay" } } },
  { id: "the-leap-recast", title: "The leap, recast", entry: "recast", aspect: "16:9", poster: "/explore/the-leap-recast.webp", clip: { file: "the-leap-recast.mp4", bytes: 634276, seconds: 5 }, prompt: "Augustin makes the same run and leap, his braids and velvet coat flying.", model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "720p", "5 s", "Motion transfer"], costUsd: 1.07, made: "2026-12-07", try: { href: "/recast" } },
  { id: "the-patient-heron", title: "The patient heron", entry: "style", aspect: "16:9", poster: "/explore/the-patient-heron.webp", clip: { file: "the-patient-heron.mp4", bytes: 451277, seconds: 6 }, prompt: "Ivo sits frame-left, looking camera-right at the Heron; the Heron waits frame-right, looking down camera-left at the float between them. In the soft dawn light the float dips, and the Heron lowers its beak into the water and raises a small silver fish while the wide camera remains still.", model: { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" }, settings: ["16:9", "1080p", "8 s", "Watercolor"], costUsd: 1.58, made: "2026-12-22", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "1080p", durationSec: 8, stylePresetId: "watercolor" } } },
  { id: "unburning", title: "Unburning", entry: "video", aspect: "16:9", poster: "/explore/unburning.webp", clip: { file: "unburning.mp4", bytes: 947856, seconds: 5 }, prompt: "A tall wooden library on fire, running backwards: the flames shrink, ash lifts off the floor and turns back into pages that fly up and fold into books on the shelves. Augustin stands in the middle, calmly reading, as the room heals around him. Slow push in; firelight fades to warm lamplight.", model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "1080p", "5 s"], costUsd: 1.12, made: "2026-12-07", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "1080p", durationSec: 5 } } },
  { id: "the-last-strand", title: "The last strand", entry: "style", aspect: "16:9", poster: "/explore/the-last-strand.webp", clip: { file: "the-last-strand.mp4", bytes: 598740, seconds: 5 }, prompt: "Elena looks camera-right at the last blazing strand between the Sky Whale's crown and her brass lantern. She snaps the lantern shut; the strand breaks in a star-shaped flash, leaving the lantern blazing in her hands and the whale's crown dark. The camera holds close on the impact.", model: { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" }, settings: ["16:9", "1080p", "5 s", "Cel"], costUsd: 0.99, made: "2026-12-22", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "1080p", durationSec: 5, stylePresetId: "cel" } } },
  { id: "the-storm-wakes", title: "The storm wakes", entry: "video", aspect: "16:9", poster: "/explore/the-storm-wakes.webp", clip: { file: "the-storm-wakes.mp4", bytes: 397173, seconds: 5 }, prompt: "Inside the jar the storm wakes: rain hammers the glass from inside, lightning strikes twice and lights the room, and the cork lid rattles and lifts a few millimetres. Static camera, macro, studio light.", model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "720p", "5 s"], costUsd: 0.84, made: "2026-12-07", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "720p", durationSec: 5 } } },
  { id: "clockwork-gallop", title: "Clockwork gallop", entry: "video", aspect: "16:9", poster: "/explore/clockwork-gallop.webp", clip: { file: "clockwork-gallop.mp4", bytes: 903866, seconds: 5 }, prompt: "The clockwork horse gallops across the salt flat, gears turning in its legs, Augustin's velvet coat flying. Salt sprays up in slow motion. The camera tracks alongside at hoof height.", model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "720p", "5 s"], costUsd: 0.84, made: "2026-12-07", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "720p", durationSec: 5 } } },
  { id: "water-train", title: "Water train", entry: "video", aspect: "16:9", poster: "/explore/water-train.webp", clip: { file: "water-train.mp4", bytes: 978304, seconds: 5 }, prompt: "The water train roars through the station. Augustin sweeps his arms and the train bends and loops through the air after his hands, spray catching the lights. The camera slowly circles him.", model: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, settings: ["16:9", "720p", "5 s"], costUsd: 0.84, made: "2026-12-07", try: { href: "/generate", create: { ...video, aspectRatio: "16:9", resolution: "720p", durationSec: 5 } } },
  { id: "rooftops-above-the-flood", title: "Rooftops above the flood", entry: "image", aspect: "16:9", poster: "/explore/rooftops-above-the-flood.webp", prompt: "Wren crouches on the edge of a rooftop at dawn. The city below is flooded to the second floor, its streets turned into canals of still green water. Between two apartment blocks, the tail of a humpback whale breaks the surface. Wind pulls at her orange jacket. Wide shot, low sun, mist, 35 mm film.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["16:9", "2K"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still", create: { ...still, aspectRatio: "16:9", resolution: "2K" } } },
  { id: "one-match", title: "One match", entry: "image", aspect: "3:4", poster: "/explore/one-match.webp", prompt: "Augustin in complete darkness, lit only by a match he holds up beside his face. The flame catches his braided beard, his round glasses and a cloud of moths circling the light. Everything else is black. Close portrait, film grain.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["3:4", "2K"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still", create: { ...still, aspectRatio: "3:4", resolution: "2K" } } },
  { id: "bottled-storm", title: "Bottled storm", entry: "image", aspect: "16:9", poster: "/explore/bottled-storm.webp", prompt: "A heavy glass jar with a cork lid on wet black slate. Inside, a tiny thunderstorm: a dark cloud, falling rain and a fork of lightning lighting the glass from within. Droplets on the outside of the jar. Studio product shot, deep shadows, no label, no text.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["16:9", "2K"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still", create: { ...still, aspectRatio: "16:9", resolution: "2K" } } },
  { id: "salt-rider", title: "The salt rider", entry: "image", aspect: "16:9", poster: "/explore/salt-rider.webp", prompt: "Augustin rides a horse built of brass gears and clockwork across a blinding white salt flat at noon. Salt dust rises behind the hooves, one long shadow, heat haze on the horizon. Wide shot, cinematic.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["16:9", "2K"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still", create: { ...still, aspectRatio: "16:9", resolution: "2K" } } },
  { id: "platform-of-water", title: "Platform of water", entry: "image", aspect: "16:9", poster: "/explore/platform-of-water.webp", prompt: "Augustin conducts with both arms raised on an empty subway platform as a train made entirely of water roars past, spray hanging in the air and the station lights bending through it. Wide shot.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["16:9", "2K"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still", create: { ...still, aspectRatio: "16:9", resolution: "2K" } } },
  { id: "storm-on-the-beach", title: "Storm on the beach", entry: "image", aspect: "16:9", poster: "/explore/storm-on-the-beach.webp", prompt: "Put the jar on a beach of black volcanic sand at dusk with waves behind it. Keep the jar and the storm inside exactly as they are.", model: { provider: "replicate", id: "bytedance/seedream-4.5" }, settings: ["16:9", "2K", "Edit with references"], costUsd: 0.04, made: "2026-12-06", try: { href: "/generate?output=still&use=edit", create: still } },
  { id: "over-the-shoulder", title: "Over the shoulder", entry: "view", aspect: "16:9", poster: "/explore/over-the-shoulder.webp", prompt: "The same moment from behind Wren, over her right shoulder, looking down at the whale's tail in the flooded street.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["16:9", "2K", "Back view"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still&use=edit", create: still } },
  { id: "ink-and-gold", title: "Ink and gold", entry: "style", aspect: "9:16", poster: "/explore/ink-and-gold.webp", prompt: "Wren as a hand-inked poster: bold black brushstrokes and flecks of gold leaf, her orange jacket the only colour, a giant moth spreading its wings behind her.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["9:16", "2K", "Comic"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still", create: { ...still, aspectRatio: "9:16", resolution: "2K", stylePresetId: "comic" } } },
  { id: "unboxing-a-storm", title: "Unboxing a storm", entry: "references", aspect: "16:9", poster: "/explore/unboxing-a-storm.webp", prompt: "Wren sits at a kitchen table and holds the storm jar up to the camera as if showing it to a friend; the lightning inside lights her face. Phone-camera look, morning window light, handheld.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["16:9", "2K"], costUsd: 0.09, made: "2026-12-06", try: { href: "/generate?output=still", create: { ...still, aspectRatio: "16:9", resolution: "2K" } } },
  { id: "wren", title: "Wren", entry: "avatars", aspect: "4:3", poster: "/explore/wren.webp", prompt: "A woman in her early thirties with a shaved head, a thin silver scar through her left eyebrow, dark brown skin and a calm, watchful look. An oversized burnt-orange flight jacket over a black turtleneck.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["Sheet", "4:3", "Realistic"], costUsd: 0.09, made: "2026-12-06", try: { href: "/library/avatars" } },
  { id: "elena", title: "Elena", entry: "avatars", aspect: "4:3", poster: "/explore/elena.webp", prompt: "Woman, 50s, dark skin, short curly black hair, sturdy build, navy keeper's coat, rust-red scarf, brown trousers and heavy boots.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["Sheet", "4:3", "Cel"], costUsd: 0.09, made: "2026-12-22", try: { href: "/library/avatars" } },
  { id: "augustin", title: "Augustin", entry: "avatars", aspect: "4:3", poster: "/explore/augustin.webp", prompt: "A man in his late sixties with a long white beard woven into two braids, round tortoiseshell glasses, weathered pale skin and a mischievous half smile. A moth-eaten bottle-green velvet coat with brass buttons.", model: { provider: "replicate", id: "bytedance/seedream-5-pro" }, settings: ["Sheet", "4:3", "Realistic"], costUsd: 0.09, made: "2026-12-06", try: { href: "/library/avatars" } },
];

export function workById(id: string): Work | null {
  return WORKS.find((work) => work.id === id) ?? null;
}

/** The clip's address for this deployment (`Deployment.workMedia`): the app's own copy or the media host's. Null for a still. */
export function workClipUrl(work: Work, media: WorkMedia): string | null {
  return work.clip ? `${media === "bundled" ? WORK_BUNDLED_BASE : WORK_MEDIA_BASE}${work.clip.file}` : null;
}

/** The work's shape as a number (width over height), for laying works out in level rows. */
export function workRatio(work: Work): number {
  const [w, h] = work.aspect.split(":").map(Number);
  return w && h ? w / h : 16 / 9;
}

/** "16:9" for CSS `aspect-ratio`. */
export function workCssAspect(work: Work): string {
  return work.aspect.replace(":", " / ");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-04" as "4 Dec 2026", the same on the server and in the browser. */
export function madeLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : iso;
}
